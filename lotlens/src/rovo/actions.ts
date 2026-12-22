import { analyzeInvestigation } from '../engine/analyzer';
import { simulateSingleResolution } from '../engine/voiRanker';
import {
  IncidentTopology,
  InvestigationResult,
  OwnerInfo,
  ParsedConfluenceRecord,
  SimulationResult,
  VerificationTaskRef,
} from '../types/graph';
import { fetchAllProductionRecords } from '../services/confluenceService';
import {
  createVerificationTaskIssue,
  getCurrentJiraUser,
} from '../services/jiraService';
import {
  getActiveIncidentTopology,
  getIncidentTopology,
  recordVerificationTask,
  updateIncidentMetricsSnapshot,
} from '../services/storageService';
import {
  resolveOwnersForEvidenceList,
  resolveProofOwner,
} from '../services/teamworkGraphService';

interface RovoActionContext {
  cloudId?: string;
  jira?: {
    issueKey?: string;
  };
  extension?: {
    issue?: {
      key?: string;
    };
  };
}

interface RovoRawEvent {
  payload?: Record<string, unknown>;
  context?: RovoActionContext;
  [key: string]: unknown;
}

function readInputString(event: RovoRawEvent | undefined, key: string): string | undefined {
  const fromPayload = event?.payload?.[key];
  if (typeof fromPayload === 'string' && fromPayload.trim()) {
    return fromPayload.trim();
  }
  const topLevel = event?.[key];
  if (typeof topLevel === 'string' && topLevel.trim()) {
    return topLevel.trim();
  }
  return undefined;
}

function extractCloudId(event?: RovoRawEvent, context?: RovoActionContext): string | undefined {
  return context?.cloudId ?? event?.context?.cloudId;
}

function extractContextIssueKey(
  event?: RovoRawEvent,
  context?: RovoActionContext
): string | undefined {
  return (
    readInputString(event, 'issueKey') ??
    context?.jira?.issueKey ??
    context?.extension?.issue?.key ??
    event?.context?.jira?.issueKey ??
    event?.context?.extension?.issue?.key
  );
}

/**
 * Loads an incident topology from Forge Storage by issueKey or falls back to the active incident.
 */
async function resolveTargetTopology(issueKey?: string): Promise<IncidentTopology> {
  if (issueKey) {
    const specific = await getIncidentTopology(issueKey);
    if (specific) {
      return specific;
    }
  }
  const active = await getActiveIncidentTopology();
  if (active) {
    return active;
  }
  throw new Error(
    issueKey
      ? `Aucune topologie LotLens trouvée pour le ticket ${issueKey}. Initialisez le scénario démo depuis le panneau Jira ou la page globale LotLens.`
      : 'Aucun incident LotLens configuré sur cette instance. Initialisez le scénario démo (Bobo-Dioulasso — Lot B17) depuis Jira.'
  );
}

/**
 * Shared live investigation pipeline used by both the UI Kit resolvers and Rovo Agent actions.
 * Reads real Confluence pages, propagates tri-state statuses, ranks missing evidence by VOI,
 * resolves owners via Teamwork Graph (with documented fallbacks), and updates KVS snapshots.
 */
export async function executeLiveInvestigation(params: {
  issueKey?: string;
  cloudId?: string;
  strictIssueMatch?: boolean;
}): Promise<{
  topology: IncidentTopology;
  investigation: InvestigationResult;
  recordsByNodeId: Record<string, ParsedConfluenceRecord>;
  siteBaseUrl?: string;
}> {
  let topology: IncidentTopology | null = null;
  if (params.strictIssueMatch && params.issueKey) {
    topology = await getIncidentTopology(params.issueKey);
    if (!topology) {
      throw new Error(`NOT_CONFIGURED:${params.issueKey}`);
    }
  } else {
    topology = await resolveTargetTopology(params.issueKey);
  }

  const currentUser = await getCurrentJiraUser().catch(() => undefined);
  const siteBaseUrl = currentUser?.siteBaseUrl;

  const { records, errors } = await fetchAllProductionRecords(topology, siteBaseUrl);
  const recordsByNodeId: Record<string, ParsedConfluenceRecord> = {};
  for (const r of records) {
    recordsByNodeId[r.nodeId] = r;
  }

  const preliminary = analyzeInvestigation({
    topology,
    parsedRecords: records,
    recordReadErrors: errors,
  });

  const ownersByEvidenceId = await resolveOwnersForEvidenceList({
    topology,
    rankedEvidence: preliminary.rankedEvidence,
    recordsByNodeId,
    cloudId: params.cloudId,
  });

  const investigation = analyzeInvestigation({
    topology,
    parsedRecords: records,
    ownersByEvidenceId,
    recordReadErrors: errors,
  });

  await updateIncidentMetricsSnapshot(topology.incidentIssueKey, investigation.metrics).catch(
    () => undefined
  );

  return { topology, investigation, recordsByNodeId, siteBaseUrl };
}

/**
 * Shared counterfactual simulation pipeline for UI Kit What-If Simulator and Rovo `simulate-resolution`.
 */
export async function executeCounterfactualSimulation(params: {
  issueKey?: string;
  evidenceId: string;
  candidateLot: string;
}): Promise<SimulationResult> {
  const topology = await resolveTargetTopology(params.issueKey);
  const currentUser = await getCurrentJiraUser().catch(() => undefined);
  const { records } = await fetchAllProductionRecords(topology, currentUser?.siteBaseUrl);

  const recordsByNodeId: Record<string, ParsedConfluenceRecord> = {};
  for (const r of records) {
    recordsByNodeId[r.nodeId] = r;
  }

  return simulateSingleResolution(
    topology,
    recordsByNodeId,
    params.evidenceId,
    params.candidateLot
  );
}

/**
 * Shared verification task creation pipeline for UI Kit 1-click button and Rovo `create-verification-task`.
 */
export async function executeCreateVerificationTask(params: {
  issueKey?: string;
  evidenceId?: string;
  assigneeAccountId?: string;
  cloudId?: string;
}): Promise<{
  alreadyExists: boolean;
  task: VerificationTaskRef;
  owner: OwnerInfo;
}> {
  const { topology, investigation, siteBaseUrl } = await executeLiveInvestigation({
    issueKey: params.issueKey,
    cloudId: params.cloudId,
  });

  const targetEvidence = params.evidenceId
    ? investigation.rankedEvidence.find(
        (ev) =>
          ev.evidenceId.toUpperCase() === params.evidenceId!.toUpperCase() ||
          ev.nodeId.toUpperCase() === params.evidenceId!.toUpperCase()
      )
    : investigation.rankedEvidence[0];

  if (!targetEvidence) {
    throw new Error(
      params.evidenceId
        ? `La preuve "${params.evidenceId}" n'est plus manquante ou est introuvable sur l'incident ${topology.incidentIssueKey}.`
        : `Aucune preuve manquante restante sur l'incident ${topology.incidentIssueKey}.`
    );
  }

  const owner: OwnerInfo = targetEvidence.owner ?? {
    displayName: 'Responsable Qualité',
    source: 'RECORD_HINT',
    confidence: 'LOW',
    rationale: 'Détenteur par défaut faute de signal graphique.',
    signals: [],
    twgQueryExecuted: false,
  };

  const existingTask = topology.verificationTasks[targetEvidence.evidenceId];
  if (existingTask) {
    return { alreadyExists: true, task: existingTask, owner };
  }

  const task = await createVerificationTaskIssue({
    parentIssueKey: topology.incidentIssueKey,
    evidence: targetEvidence,
    owner,
    overrideAssigneeAccountId: params.assigneeAccountId,
    siteBaseUrl,
  });

  await recordVerificationTask(topology.incidentIssueKey, task);

  return { alreadyExists: false, task, owner };
}

/**
 * Rovo Action #1: analyze-lot-graph (GET)
 * Reads live Confluence logs, runs tri-state propagation & VOI ranking, returns structured verdict.
 */
export async function analyzeGraphAction(
  event: RovoRawEvent,
  context?: RovoActionContext
): Promise<Record<string, unknown>> {
  try {
    const issueKey = extractContextIssueKey(event, context);
    const cloudId = extractCloudId(event, context);
    const { investigation } = await executeLiveInvestigation({ issueKey, cloudId });

    return {
      success: true,
      incidentIssueKey: investigation.incidentIssueKey,
      factoryName: investigation.factoryName,
      productName: investigation.productName,
      defectiveLotCode: investigation.defectiveLotCode,
      analyzedAt: investigation.analyzedAt,
      metrics: investigation.metrics,
      pallets: investigation.palletEvaluations.map((p) => ({
        code: p.node.code,
        quantityBottles: p.node.quantity,
        status: p.status,
        isMixedPallet: Boolean(p.node.isMixedPallet),
        urgency: p.node.urgency ?? 'LOW',
        destination: p.node.destination,
        reasons: p.reasons,
      })),
      rankedMissingEvidence: investigation.rankedEvidence.map((ev) => ({
        rank: ev.rank,
        evidenceId: ev.evidenceId,
        productionRun: ev.nodeCode,
        fieldKey: ev.fieldKey,
        voiScore: ev.voiScore,
        expectedResolvedBottles: ev.expectedResolvedBottles,
        maxResolvedBottles: ev.maxResolvedBottles,
        maxAvoidableRecallCostEur: ev.maxAvoidableRecallCostEur,
        maxUrgency: ev.maxUrgency,
        affectedPallets: ev.affectedPalletCodes,
        touchesMixedPallet: ev.touchesMixedPallet,
        confluencePageUrl: ev.confluencePageUrl,
        recommendationReason: ev.recommendationReason,
        owner: ev.owner
          ? {
              displayName: ev.owner.displayName,
              accountId: ev.owner.accountId,
              source: ev.owner.source,
              confidence: ev.owner.confidence,
              rationale: ev.owner.rationale,
            }
          : null,
        existingVerificationTaskKey: ev.verificationTask?.issueKey ?? null,
      })),
      humanDecisionNote: investigation.humanDecisionNote,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Rovo Action #2: find-proof-owner (GET)
 * Queries Atlassian Teamwork Graph (+ documented Confluence/Jira fallbacks) for a missing proof.
 */
export async function findProofOwnerAction(
  event: RovoRawEvent,
  context?: RovoActionContext
): Promise<Record<string, unknown>> {
  try {
    const issueKey = extractContextIssueKey(event, context);
    const requestedEvidenceId = readInputString(event, 'evidenceId');
    const cloudId = extractCloudId(event, context);

    const topology = await resolveTargetTopology(issueKey);
    const currentUser = await getCurrentJiraUser().catch(() => undefined);
    const { records } = await fetchAllProductionRecords(topology, currentUser?.siteBaseUrl);
    const recordsByNodeId: Record<string, ParsedConfluenceRecord> = {};
    for (const r of records) {
      recordsByNodeId[r.nodeId] = r;
    }

    const analysis = analyzeInvestigation({ topology, parsedRecords: records });
    const targetEvidence = requestedEvidenceId
      ? analysis.rankedEvidence.find(
          (ev) =>
            ev.evidenceId.toUpperCase() === requestedEvidenceId.toUpperCase() ||
            ev.nodeId.toUpperCase() === requestedEvidenceId.toUpperCase()
        )
      : analysis.rankedEvidence[0];

    if (!targetEvidence) {
      return {
        success: false,
        error: requestedEvidenceId
          ? `Preuve "${requestedEvidenceId}" non trouvée parmi les preuves manquantes de ${topology.incidentIssueKey}.`
          : `Aucune preuve manquante sur l'incident ${topology.incidentIssueKey}.`,
      };
    }

    const node = topology.nodes.find((n) => n.id === targetEvidence.nodeId);
    if (!node) {
      return { success: false, error: `Nœud ${targetEvidence.nodeId} introuvable dans le graphe.` };
    }

    const owner = await resolveProofOwner({
      topology,
      node,
      record: recordsByNodeId[node.id],
      cloudId,
    });

    return {
      success: true,
      incidentIssueKey: topology.incidentIssueKey,
      evidenceId: targetEvidence.evidenceId,
      rank: targetEvidence.rank,
      productionRun: targetEvidence.nodeCode,
      confluencePageTitle: targetEvidence.confluencePageTitle,
      confluencePageUrl: targetEvidence.confluencePageUrl,
      owner,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Rovo Action #3: simulate-resolution (GET)
 * Runs counterfactual What-If simulation (e.g., B16 vs B17) without mutating Confluence or Jira.
 */
export async function simulateResolutionAction(
  event: RovoRawEvent,
  context?: RovoActionContext
): Promise<Record<string, unknown>> {
  try {
    const issueKey = extractContextIssueKey(event, context);
    const evidenceId = readInputString(event, 'evidenceId');
    const candidateLot = readInputString(event, 'candidateLot');

    if (!evidenceId || !candidateLot) {
      return {
        success: false,
        error:
          'Les paramètres `evidenceId` (ex. EV-L1-PM) et `candidateLot` (ex. B16 ou B17) sont requis pour la simulation.',
      };
    }

    const sim = await executeCounterfactualSimulation({
      issueKey,
      evidenceId,
      candidateLot,
    });

    return {
      success: true,
      incidentIssueKey: sim.incidentIssueKey,
      evidenceId: sim.evidenceId,
      productionRun: sim.nodeCode,
      candidateLotCode: sim.candidateLotCode,
      outcomeKind: sim.outcomeKind,
      summary: sim.summaryText,
      deltaConfirmedBottles: sim.deltaConfirmedBottles,
      deltaUncertainBottles: sim.deltaUncertainBottles,
      deltaClearedBottles: sim.deltaClearedBottles,
      avoidedRecallCostDeltaEur: sim.avoidedRecallCostDeltaEur,
      simulatedMetrics: sim.simulatedMetrics,
      palletTransitions: sim.palletTransitions,
      nextPriorityEvidence: sim.nextRankedEvidence[0]
        ? {
            evidenceId: sim.nextRankedEvidence[0].evidenceId,
            productionRun: sim.nextRankedEvidence[0].nodeCode,
            voiScore: sim.nextRankedEvidence[0].voiScore,
            expectedResolvedBottles: sim.nextRankedEvidence[0].expectedResolvedBottles,
          }
        : null,
      note: 'Simulation pure : aucune page Confluence ni ticket Jira n’a été modifié.',
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Rovo Action #4: create-verification-task (CREATE)
 * Creates a real linked Jira verification ticket assigned to the Teamwork Graph owner.
 */
export async function createVerificationTaskAction(
  event: RovoRawEvent,
  context?: RovoActionContext
): Promise<Record<string, unknown>> {
  try {
    const issueKey = extractContextIssueKey(event, context);
    const evidenceId = readInputString(event, 'evidenceId');
    const assigneeAccountId = readInputString(event, 'assigneeAccountId');
    const cloudId = extractCloudId(event, context);

    const result = await executeCreateVerificationTask({
      issueKey,
      evidenceId,
      assigneeAccountId,
      cloudId,
    });

    return {
      success: true,
      alreadyExists: result.alreadyExists,
      verificationTask: result.task,
      owner: {
        displayName: result.owner.displayName,
        source: result.owner.source,
        rationale: result.owner.rationale,
      },
      message: result.alreadyExists
        ? `Un ticket de vérification (${result.task.issueKey}) existe déjà pour ${result.task.evidenceId}.`
        : `Ticket Jira de vérification ${result.task.issueKey} créé et assigné à ${result.task.assigneeName}.`,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

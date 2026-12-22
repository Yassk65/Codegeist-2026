import { analyzeInvestigation } from '../engine/analyzer';
import { readLotText } from '../engine/lotEvidence';
import { deriveEvidenceId } from '../engine/propagator';
import { simulateSingleResolution } from '../engine/voiRanker';
import {
  IncidentSummaryItem,
  IncidentTopology,
  InvestigationResult,
  OwnerInfo,
  ParsedConfluenceRecord,
  PublishedAuditReportRef,
  QualityDecisionRecord,
  QualityDecisionType,
  SimulationResult,
  VerificationTaskRef,
} from '../types/graph';
import {
  buildOfficialAuditReportHtml,
  createConfluencePage,
  fetchAllProductionRecords,
  updateConfluenceProductionLot,
} from '../services/confluenceService';
import {
  createVerificationTaskIssue,
  fetchLiveVerificationTasks,
  getCurrentJiraUser,
  getDecisionLabel,
  postAuditReportLinkComment,
  postQualityDecisionAuditComment,
  resolveSiteBaseUrl,
} from '../services/jiraService';
import { filterVisibleIncidents, loadIncident } from '../services/incidentAccess';
import {
  recordAuditReport,
  recordQualityDecision,
  recordVerificationTask,
  updateIncidentMetricsSnapshot,
  updateTopologyEconomics,
} from '../services/storageService';
import {
  resolveOwnersAndTeamworkGraphContext,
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

/** The Jira issue open next to the chat. It is a hint, not something the user asked for. */
function extractContextIssueKey(
  event?: RovoRawEvent,
  context?: RovoActionContext
): string | undefined {
  return (
    context?.jira?.issueKey ??
    context?.extension?.issue?.key ??
    event?.context?.jira?.issueKey ??
    event?.context?.extension?.issue?.key
  );
}

/**
 * Shared live investigation pipeline used by UI Kit resolvers, Rovo Agent, and Atlassian MCP.
 * Reads live Confluence logs, propagates tri-state statuses, ranks missing proofs by VOI,
 * queries Atlassian Teamwork Graph across Confluence + Teams + Jira, and updates KVS snapshots.
 */
export async function executeLiveInvestigation(params: {
  issueKey?: string;
  contextIssueKey?: string;
  cloudId?: string;
  siteUrl?: string;
}): Promise<{
  topology: IncidentTopology;
  investigation: InvestigationResult;
  recordsByNodeId: Record<string, ParsedConfluenceRecord>;
  incidents: IncidentSummaryItem[];
  siteBaseUrl?: string;
}> {
  const { topology, issue: incidentIssue } = await loadIncident(params);

  const siteBaseUrl = await resolveSiteBaseUrl(params.siteUrl);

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

  const [{ ownersByEvidenceId, teamworkGraphContext }, liveVerificationTasks] = await Promise.all([
    resolveOwnersAndTeamworkGraphContext({
      topology,
      rankedEvidence: preliminary.rankedEvidence,
      recordsByNodeId,
      cloudId: params.cloudId,
      incidentIssue,
    }),
    fetchLiveVerificationTasks(topology.verificationTasks, siteBaseUrl),
  ]);

  const investigation = analyzeInvestigation({
    topology,
    parsedRecords: records,
    ownersByEvidenceId,
    verificationTasksOverride: liveVerificationTasks,
    teamworkGraphContext,
    recordReadErrors: errors,
  });

  const visibleIndex = await updateIncidentMetricsSnapshot(
    topology.incidentIssueKey,
    investigation.metrics
  )
    .then(filterVisibleIncidents)
    .catch(() => ({ incidents: [] as IncidentSummaryItem[] }));

  return {
    topology,
    investigation,
    recordsByNodeId,
    incidents: visibleIndex.incidents,
    siteBaseUrl,
  };
}

/**
 * Shared counterfactual simulation pipeline for UI Kit What-If Simulator and Rovo `simulate-resolution`.
 */
export async function executeCounterfactualSimulation(params: {
  issueKey?: string;
  contextIssueKey?: string;
  evidenceId: string;
  candidateLot: string;
  siteUrl?: string;
}): Promise<SimulationResult> {
  const { topology } = await loadIncident(params);
  const siteBaseUrl = await resolveSiteBaseUrl(params.siteUrl);
  const { records } = await fetchAllProductionRecords(topology, siteBaseUrl);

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
  siteUrl?: string;
}): Promise<{
  alreadyExists: boolean;
  task: VerificationTaskRef;
  owner: OwnerInfo;
}> {
  const { topology, investigation, siteBaseUrl } = await executeLiveInvestigation({
    issueKey: params.issueKey,
    cloudId: params.cloudId,
    siteUrl: params.siteUrl,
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
        ? `Proof "${params.evidenceId}" is already resolved or not found on incident ${topology.incidentIssueKey}.`
        : `No missing proofs remain on incident ${topology.incidentIssueKey}.`
    );
  }

  const owner: OwnerInfo = targetEvidence.owner ?? {
    displayName: 'Quality Lead',
    source: 'RECORD_HINT',
    confidence: 'LOW',
    rationale: 'Default owner because no graph signal was available.',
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
 * Records an explicit human Quality Manager sign-off decision in Forge KVS and posts
 * a permanent structured ADF Audit Report comment onto the parent Jira incident.
 */
export async function executeRecordQualityDecision(params: {
  issueKey: string;
  decision: QualityDecisionType;
  rationale: string;
  postJiraComment: boolean;
  cloudId?: string;
  siteUrl?: string;
}): Promise<{
  decisionRecord: QualityDecisionRecord;
  investigation: InvestigationResult;
  incidents: IncidentSummaryItem[];
}> {
  const [{ investigation }, currentUser] = await Promise.all([
    executeLiveInvestigation({
      issueKey: params.issueKey,
      cloudId: params.cloudId,
      siteUrl: params.siteUrl,
    }),
    getCurrentJiraUser().catch(() => undefined),
  ]);

  const decisionRecord: QualityDecisionRecord = {
    id: `DEC-${Date.now()}`,
    decision: params.decision,
    label: getDecisionLabel(params.decision),
    rationale: params.rationale.trim(),
    decidedByName: currentUser?.displayName ?? 'Quality Manager',
    decidedByAccountId: currentUser?.accountId,
    decidedAt: new Date().toISOString(),
    metricsSnapshot: {
      confirmedBottles: investigation.metrics.confirmedBottles,
      uncertainBottles: investigation.metrics.uncertainBottles,
      clearedBottles: investigation.metrics.clearedBottles,
      confirmedRecallCostUsd: investigation.metrics.confirmedRecallCostUsd,
      alreadySavedCostUsd: investigation.metrics.alreadySavedCostUsd,
    },
  };

  if (params.postJiraComment) {
    const commentId = await postQualityDecisionAuditComment({
      issueKey: investigation.incidentIssueKey,
      investigation,
      decisionRecord,
    });
    decisionRecord.jiraCommentId = commentId;
  }

  await recordQualityDecision(investigation.incidentIssueKey, decisionRecord);

  const refreshed = await executeLiveInvestigation({
    issueKey: investigation.incidentIssueKey,
    cloudId: params.cloudId,
    siteUrl: params.siteUrl,
  });

  return {
    decisionRecord,
    investigation: refreshed.investigation,
    incidents: refreshed.incidents,
  };
}

/**
 * Updates recall economics (unit cost USD and/or prior defect probability) and re-analyzes live.
 */
export async function executeUpdateEconomics(params: {
  issueKey: string;
  unitRecallCostUsd?: number;
  priorDefectProbability?: number;
  cloudId?: string;
  siteUrl?: string;
}): Promise<{
  investigation: InvestigationResult;
  incidents: IncidentSummaryItem[];
}> {
  // Checks the user's Jira access before anything is written
  const { topology } = await loadIncident({ issueKey: params.issueKey });
  await updateTopologyEconomics(topology.incidentIssueKey, {
    unitRecallCostUsd: params.unitRecallCostUsd,
    priorDefectProbability: params.priorDefectProbability,
  });
  const refreshed = await executeLiveInvestigation({
    issueKey: params.issueKey,
    cloudId: params.cloudId,
    siteUrl: params.siteUrl,
  });
  return {
    investigation: refreshed.investigation,
    incidents: refreshed.incidents,
  };
}

/**
 * Writes a verified supplier lot code directly back to the real Confluence shift log page
 * via Confluence REST API v2 (incrementing page version + adding an audit macro), then
 * immediately re-analyzes the production DAG live.
 */
export async function executeRecordVerifiedProof(params: {
  issueKey: string;
  nodeId: string;
  verifiedLotCode: string;
  verificationNote?: string;
  cloudId?: string;
  siteUrl?: string;
}): Promise<{
  updatedPage: { pageId: string; title: string; url: string; versionNumber: number };
  verifiedLotCode: string;
  investigation: InvestigationResult;
  incidents: IncidentSummaryItem[];
}> {
  const lotReading = readLotText(params.verifiedLotCode);
  if (lotReading.kind !== 'CODE') {
    throw new Error(
      'Please enter one single verified lot code (e.g., B16, B17, S41) rather than a placeholder or several lots.'
    );
  }
  const normalizedLot = lotReading.code;

  const { topology } = await loadIncident({ issueKey: params.issueKey });
  const targetNode = topology.nodes.find(
    (n) =>
      n.kind === 'PRODUCTION_RUN' &&
      (n.id.toUpperCase() === params.nodeId.toUpperCase() ||
        deriveEvidenceId(n.id).toUpperCase() === params.nodeId.toUpperCase())
  );

  if (!targetNode) {
    throw new Error(`Production run "${params.nodeId}" was not found on ${topology.incidentIssueKey}.`);
  }
  if (!targetNode.confluencePageId) {
    throw new Error(
      `Production run "${targetNode.code}" has no linked Confluence page to update.`
    );
  }

  const [currentUser, siteBaseUrl] = await Promise.all([
    getCurrentJiraUser().catch(() => undefined),
    resolveSiteBaseUrl(params.siteUrl),
  ]);
  const updatedPage = await updateConfluenceProductionLot({
    pageId: targetNode.confluencePageId,
    fieldKey: targetNode.expectedFieldKey ?? 'Cap Lot',
    verifiedLotCode: normalizedLot,
    verifiedByName: currentUser?.displayName ?? 'Quality Manager',
    verificationNote: params.verificationNote?.trim() || undefined,
    siteBaseUrl,
  });

  const refreshed = await executeLiveInvestigation({
    issueKey: topology.incidentIssueKey,
    cloudId: params.cloudId,
    siteUrl: siteBaseUrl,
  });

  return {
    updatedPage,
    verifiedLotCode: normalizedLot,
    investigation: refreshed.investigation,
    incidents: refreshed.incidents,
  };
}

/**
 * Publishes an official, compliance-ready Recall & Warehouse Quarantine Audit Report page
 * to Confluence via REST API v2, links it in a Jira comment, and stores the reference in KVS.
 */
export async function executePublishAuditReport(params: {
  issueKey: string;
  cloudId?: string;
  siteUrl?: string;
}): Promise<{
  auditReport: PublishedAuditReportRef;
  investigation: InvestigationResult;
  incidents: IncidentSummaryItem[];
}> {
  const [{ topology, investigation, siteBaseUrl }, currentUser] = await Promise.all([
    executeLiveInvestigation({
      issueKey: params.issueKey,
      cloudId: params.cloudId,
      siteUrl: params.siteUrl,
    }),
    getCurrentJiraUser().catch(() => undefined),
  ]);

  const publishedByName = currentUser?.displayName ?? 'Quality Manager';
  const publishedAt = new Date().toISOString();
  const reportTitle = `[LotLens Audit Report — ${investigation.incidentIssueKey}] ${investigation.factoryName} — Lot ${investigation.defectiveLotCode}`;

  const storageHtml = buildOfficialAuditReportHtml({
    investigation,
    publishedByName,
    publishedAtIso: publishedAt,
  });

  const createdPage = await createConfluencePage({
    spaceId: topology.confluenceSpaceId,
    title: reportTitle,
    storageHtml,
    siteBaseUrl,
  });

  const jiraCommentId = await postAuditReportLinkComment({
    issueKey: investigation.incidentIssueKey,
    reportTitle: createdPage.title,
    reportUrl: createdPage.url,
    publishedByName,
    investigation,
  });

  const auditReport: PublishedAuditReportRef = {
    pageId: createdPage.pageId,
    title: createdPage.title,
    url: createdPage.url,
    publishedAt,
    publishedByName,
    jiraCommentId,
  };

  await recordAuditReport(investigation.incidentIssueKey, auditReport);

  const refreshed = await executeLiveInvestigation({
    issueKey: investigation.incidentIssueKey,
    cloudId: params.cloudId,
    siteUrl: params.siteUrl,
  });

  return {
    auditReport,
    investigation: refreshed.investigation,
    incidents: refreshed.incidents,
  };
}

/**
 * Rovo / MCP Action #1: analyze-lot-graph (GET)
 */
export async function analyzeGraphAction(
  event: RovoRawEvent,
  context?: RovoActionContext
): Promise<Record<string, unknown>> {
  try {
    const { investigation } = await executeLiveInvestigation({
      issueKey: readInputString(event, 'issueKey'),
      contextIssueKey: extractContextIssueKey(event, context),
      cloudId: extractCloudId(event, context),
    });

    return {
      success: true,
      incidentIssueKey: investigation.incidentIssueKey,
      factoryName: investigation.factoryName,
      productName: investigation.productName,
      defectiveLotCode: investigation.defectiveLotCode,
      analyzedAt: investigation.analyzedAt,
      metrics: investigation.metrics,
      teamworkGraphContext: investigation.teamworkGraphContext,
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
        maxAvoidableRecallCostUsd: ev.maxAvoidableRecallCostUsd,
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
      decisionsCount: investigation.decisions.length,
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
 * Rovo / MCP Action #2: find-proof-owner (GET)
 */
export async function findProofOwnerAction(
  event: RovoRawEvent,
  context?: RovoActionContext
): Promise<Record<string, unknown>> {
  try {
    const requestedEvidenceId = readInputString(event, 'evidenceId');
    const cloudId = extractCloudId(event, context);

    const { topology, issue } = await loadIncident({
      issueKey: readInputString(event, 'issueKey'),
      contextIssueKey: extractContextIssueKey(event, context),
    });
    const { records } = await fetchAllProductionRecords(topology, await resolveSiteBaseUrl());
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
          ? `Proof "${requestedEvidenceId}" was not found among open missing proofs on ${topology.incidentIssueKey}.`
          : `No missing proofs remain on incident ${topology.incidentIssueKey}.`,
      };
    }

    const node = topology.nodes.find((n) => n.id === targetEvidence.nodeId);
    if (!node) {
      return { success: false, error: `Node ${targetEvidence.nodeId} not found in DAG topology.` };
    }

    const owner = await resolveProofOwner({
      topology,
      node,
      record: recordsByNodeId[node.id],
      cloudId,
      cachedIssue: issue,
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
 * Rovo / MCP Action #3: simulate-resolution (GET)
 */
export async function simulateResolutionAction(
  event: RovoRawEvent,
  context?: RovoActionContext
): Promise<Record<string, unknown>> {
  try {
    const evidenceId = readInputString(event, 'evidenceId');
    const candidateLot = readInputString(event, 'candidateLot');

    if (!evidenceId || !candidateLot) {
      return {
        success: false,
        error:
          'Both `evidenceId` (e.g., EV-L1-PM) and `candidateLot` (e.g., B16 or B17) are required to run a simulation.',
      };
    }

    const sim = await executeCounterfactualSimulation({
      issueKey: readInputString(event, 'issueKey'),
      contextIssueKey: extractContextIssueKey(event, context),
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
      avoidedRecallCostDeltaUsd: sim.avoidedRecallCostDeltaUsd,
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
      note: 'Read-only counterfactual simulation: no Confluence page or Jira issue was modified.',
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Rovo / MCP Action #4: create-verification-task (CREATE)
 */
export async function createVerificationTaskAction(
  event: RovoRawEvent,
  context?: RovoActionContext
): Promise<Record<string, unknown>> {
  try {
    // This action writes to Jira, so the open issue counts as an explicit target: creating the
    // ticket on some other incident would be worse than asking the user which one they mean.
    const issueKey =
      readInputString(event, 'issueKey') ?? extractContextIssueKey(event, context);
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
        ? `Verification ticket ${result.task.issueKey} already exists for ${result.task.evidenceId}.`
        : `Created Jira verification ticket ${result.task.issueKey} assigned to ${result.task.assigneeName}.`,
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

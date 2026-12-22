import {
  IncidentTopology,
  InvestigationResult,
  OwnerInfo,
  ParsedConfluenceRecord,
  RecordReadError,
  TeamworkGraphContext,
  VerificationTaskRef,
} from '../types/graph';
import { propagateGraph } from './propagator';
import { rankMissingEvidence } from './voiRanker';

export interface AnalyzeInvestigationInput {
  topology: IncidentTopology;
  parsedRecords: ParsedConfluenceRecord[];
  ownersByEvidenceId?: Record<string, OwnerInfo>;
  verificationTasksOverride?: Record<string, VerificationTaskRef>;
  teamworkGraphContext?: TeamworkGraphContext;
  recordReadErrors?: RecordReadError[];
  analyzedAt?: string;
}

/**
 * Pure investigation orchestrator:
 * Combines stored DAG topology + live parsed Confluence production logs + Teamwork Graph context
 * into a deterministic InvestigationResult ready for Jira UI Kit, Rovo Agent, and Atlassian MCP.
 */
export function analyzeInvestigation(input: AnalyzeInvestigationInput): InvestigationResult {
  const {
    topology,
    parsedRecords,
    ownersByEvidenceId = {},
    verificationTasksOverride,
    teamworkGraphContext,
    recordReadErrors = [],
    analyzedAt = new Date().toISOString(),
  } = input;

  const recordsByNodeId: Record<string, ParsedConfluenceRecord> = {};
  for (const record of parsedRecords) {
    recordsByNodeId[record.nodeId] = record;
  }

  const propagation = propagateGraph(topology, recordsByNodeId);
  const rankedRaw = rankMissingEvidence(topology, recordsByNodeId, propagation);

  const verificationTasks = verificationTasksOverride ?? topology.verificationTasks ?? {};
  const rankedEvidence = rankedRaw.map((item) => ({
    ...item,
    owner: ownersByEvidenceId[item.evidenceId],
    verificationTask: verificationTasks[item.evidenceId],
  }));

  const rawLotEvaluations = propagation.evaluations.filter(
    (ev) => ev.node.kind === 'RAW_LOT'
  );
  const palletEvaluations = propagation.evaluations.filter(
    (ev) => ev.node.kind === 'FINISHED_PALLET'
  );
  const runEvaluations = propagation.evaluations.filter(
    (ev) => ev.node.kind === 'PRODUCTION_RUN'
  );

  const m = propagation.metrics;
  const legacyCost = (topology as IncidentTopology & { unitRecallCostEur?: number })
    .unitRecallCostEur;
  const resolvedUnitCost =
    typeof topology.unitRecallCostUsd === 'number' &&
    Number.isFinite(topology.unitRecallCostUsd) &&
    topology.unitRecallCostUsd > 0
      ? topology.unitRecallCostUsd
      : typeof legacyCost === 'number' && Number.isFinite(legacyCost) && legacyCost > 0
        ? legacyCost
        : 1.25;
  const fmt = (n: number) => n.toLocaleString('en-US');
  const fmtUsd = (n: number) =>
    `$${n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

  const humanDecisionNote =
    rankedEvidence.length > 0
      ? `Human-in-the-loop control active: ${rankedEvidence.length} missing proof(s) should be verified before deciding on ${fmt(m.uncertainBottles)} uncertain bottles (${fmtUsd(m.avoidableRecallCostUsd)} avoidable exposure).`
      : `Traceability complete: ${fmt(m.confirmedBottles)} bottles confirmed for targeted recall, ${fmt(m.clearedBottles)} bottles cleared (${fmtUsd(m.alreadySavedCostUsd)} saved vs. blanket recall). Ready for Quality Manager sign-off.`;

  return {
    incidentIssueKey: topology.incidentIssueKey,
    incidentTitle: topology.incidentTitle,
    factoryName: topology.factoryName,
    productName: topology.productName,
    supplierName: topology.supplierName,
    defectiveLotCode: topology.defectiveLotCode,
    clearedLotCodes: Array.isArray(topology.clearedLotCodes) ? topology.clearedLotCodes : ['B16'],
    unitRecallCostUsd: resolvedUnitCost,
    currency: topology.currency ?? 'USD',
    confluenceSpaceName: topology.confluenceSpaceName,
    isCustom: topology.isCustom,
    analyzedAt,
    metrics: m,
    edges: topology.edges,
    nodeEvaluations: propagation.evaluations,
    rawLotEvaluations,
    palletEvaluations,
    runEvaluations,
    rankedEvidence,
    recordReadErrors,
    teamworkGraphContext,
    decisions: topology.decisions ?? [],
    auditReport: topology.auditReport,
    humanDecisionNote,
  };
}

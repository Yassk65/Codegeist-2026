import {
  IncidentTopology,
  InvestigationResult,
  OwnerInfo,
  ParsedConfluenceRecord,
  RecordReadError,
} from '../types/graph';
import { propagateGraph } from './propagator';
import { rankMissingEvidence } from './voiRanker';

export interface AnalyzeInvestigationInput {
  topology: IncidentTopology;
  parsedRecords: ParsedConfluenceRecord[];
  ownersByEvidenceId?: Record<string, OwnerInfo>;
  recordReadErrors?: RecordReadError[];
  analyzedAt?: string;
}

/**
 * Pure investigation orchestrator:
 * Combines stored DAG topology + live parsed Confluence production logs + Teamwork Graph owners
 * into a deterministic InvestigationResult ready for Jira UI Kit and Rovo Agent actions.
 */
export function analyzeInvestigation(input: AnalyzeInvestigationInput): InvestigationResult {
  const {
    topology,
    parsedRecords,
    ownersByEvidenceId = {},
    recordReadErrors = [],
    analyzedAt = new Date().toISOString(),
  } = input;

  const recordsByNodeId: Record<string, ParsedConfluenceRecord> = {};
  for (const record of parsedRecords) {
    recordsByNodeId[record.nodeId] = record;
  }

  const propagation = propagateGraph(topology, recordsByNodeId);
  const rankedRaw = rankMissingEvidence(topology, recordsByNodeId, propagation);

  const rankedEvidence = rankedRaw.map((item) => ({
    ...item,
    owner: ownersByEvidenceId[item.evidenceId],
    verificationTask: topology.verificationTasks[item.evidenceId],
  }));

  const palletEvaluations = propagation.evaluations.filter(
    (ev) => ev.node.kind === 'FINISHED_PALLET'
  );
  const runEvaluations = propagation.evaluations.filter(
    (ev) => ev.node.kind === 'PRODUCTION_RUN'
  );

  const humanDecisionNote =
    rankedEvidence.length > 0
      ? `Décision de rappel sous contrôle humain : ${rankedEvidence.length} preuve(s) manquante(s) à vérifier avant de statuer sur ${propagation.metrics.uncertainBottles.toLocaleString('fr-FR')} bouteilles incertaines (${propagation.metrics.avoidableRecallCostEur.toLocaleString('fr-FR')} € en jeu).`
      : `Toutes les preuves de traçabilité sont complètes : ${propagation.metrics.confirmedBottles.toLocaleString('fr-FR')} bouteilles confirmées à isoler/rappeler, ${propagation.metrics.clearedBottles.toLocaleString('fr-FR')} bouteilles écartées (${propagation.metrics.alreadySavedCostEur.toLocaleString('fr-FR')} € de rappel évités). Décision finale réservée au Responsable Qualité.`;

  return {
    incidentIssueKey: topology.incidentIssueKey,
    incidentTitle: topology.incidentTitle,
    factoryName: topology.factoryName,
    productName: topology.productName,
    supplierName: topology.supplierName,
    defectiveLotCode: topology.defectiveLotCode,
    clearedLotCodes: topology.clearedLotCodes,
    unitRecallCostEur: topology.unitRecallCostEur,
    currency: topology.currency,
    confluenceSpaceName: topology.confluenceSpaceName,
    analyzedAt,
    metrics: propagation.metrics,
    nodeEvaluations: propagation.evaluations,
    palletEvaluations,
    runEvaluations,
    rankedEvidence,
    recordReadErrors,
    humanDecisionNote,
  };
}

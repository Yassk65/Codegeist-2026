export type LotStatus = 'CONFIRMED' | 'UNCERTAIN' | 'CLEARED';

export type NodeKind = 'RAW_LOT' | 'PRODUCTION_RUN' | 'FINISHED_PALLET';

export type UrgencyLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export const URGENCY_WEIGHTS: Record<UrgencyLevel, number> = {
  CRITICAL: 2.0,
  HIGH: 1.6,
  MEDIUM: 1.1,
  LOW: 1.0,
};

export const URGENCY_PRIORITY: Record<UrgencyLevel, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
};

export interface OwnerHint {
  role: string;
  department: string;
  fallbackName: string;
}

export interface GraphNode {
  id: string;
  code: string;
  label: string;
  kind: NodeKind;
  quantity: number;
  unit: string;
  line?: string;
  shift?: string;
  destination?: string;
  urgency?: UrgencyLevel;
  dispatchWindowHours?: number;
  isMixedPallet?: boolean;
  confluencePageId?: string;
  confluencePageTitle?: string;
  confluencePageUrl?: string;
  expectedFieldKey?: string;
  candidateInputLots?: string[];
  priorDefectProbability?: number;
  ownerHint?: OwnerHint;
  isDefectSource?: boolean;
  isClearedSource?: boolean;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  quantity: number;
  relation: 'COMPONENT_INPUT' | 'PACKAGING_OUTPUT';
  isTraceabilityCritical: boolean;
}

export type RecordParseStatus =
  | 'PARSED_OK'
  | 'MISSING_VALUE'
  | 'PAGE_UNREACHABLE'
  | 'PARSE_ERROR';

export interface ParsedConfluenceRecord {
  nodeId: string;
  pageId: string;
  pageTitle: string;
  pageUrl: string;
  versionNumber: number;
  lastUpdatedAt?: string;
  lastUpdatedByAccountId?: string;
  authorAccountId?: string;
  rawFields: Record<string, string>;
  resolvedLotCode: string | null;
  isMissing: boolean;
  parseStatus: RecordParseStatus;
  parseWarning?: string;
  operatorMention?: string;
  shiftLabel?: string;
}

export type OwnerSource =
  | 'TEAMWORK_GRAPH'
  | 'CONFLUENCE_FALLBACK'
  | 'JIRA_FALLBACK'
  | 'RECORD_HINT';

export interface OwnerInfo {
  accountId?: string;
  displayName: string;
  role?: string;
  email?: string;
  source: OwnerSource;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  rationale: string;
  signals: string[];
  twgQueryExecuted: boolean;
  twgFallbackReason?: string;
}

export interface VerificationTaskRef {
  evidenceId: string;
  nodeId: string;
  issueKey: string;
  issueUrl: string;
  summary: string;
  assigneeName: string;
  assigneeAccountId?: string;
  createdAt: string;
  status?: string;
}

export interface IncidentTopology {
  schemaVersion: number;
  incidentIssueKey: string;
  incidentIssueId?: string;
  incidentTitle: string;
  factoryName: string;
  productName: string;
  supplierName: string;
  defectiveLotCode: string;
  clearedLotCodes: string[];
  unitRecallCostEur: number;
  currency: string;
  confluenceSpaceId: string;
  confluenceSpaceKey?: string;
  confluenceSpaceName?: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  createdAt: string;
  updatedAt: string;
  verificationTasks: Record<string, VerificationTaskRef>;
}

export interface NodeEvaluation {
  node: GraphNode;
  status: LotStatus;
  resolvedLotCode: string | null;
  missingEvidenceId?: string;
  reasons: string[];
  upstreamIds: string[];
  downstreamIds: string[];
  urgencyWeight: number;
  record?: ParsedConfluenceRecord;
}

export interface CounterfactualPalletImpact {
  palletId: string;
  code: string;
  label: string;
  quantity: number;
  previousStatus: LotStatus;
  newStatus: LotStatus;
  isMixedPallet: boolean;
  urgency: UrgencyLevel;
  destination?: string;
}

export interface CounterfactualBranch {
  candidateLotCode: string;
  outcomeKind: 'DEFECTIVE' | 'CLEARED';
  probability: number;
  resolvedBottles: number;
  newlyConfirmedBottles: number;
  newlyClearedBottles: number;
  avoidedRecallCostEur: number;
  remainingUncertainBottles: number;
  urgencyWeightedReduction: number;
  impactedPallets: CounterfactualPalletImpact[];
}

export interface RankedMissingEvidence {
  evidenceId: string;
  rank: number;
  nodeId: string;
  nodeCode: string;
  nodeLabel: string;
  fieldKey: string;
  confluencePageId?: string;
  confluencePageTitle?: string;
  confluencePageUrl?: string;
  priorDefectProbability: number;
  expectedResolvedBottles: number;
  maxResolvedBottles: number;
  expectedClearedBottles: number;
  maxAvoidableRecallCostEur: number;
  expectedAvoidableRecallCostEur: number;
  voiScore: number;
  maxUrgency: UrgencyLevel;
  affectedPalletCodes: string[];
  touchesMixedPallet: boolean;
  branches: CounterfactualBranch[];
  recommendationReason: string;
  owner?: OwnerInfo;
  verificationTask?: VerificationTaskRef;
}

export interface ScopeMetrics {
  totalBottles: number;
  confirmedBottles: number;
  uncertainBottles: number;
  clearedBottles: number;
  totalPallets: number;
  confirmedPallets: number;
  uncertainPallets: number;
  clearedPallets: number;
  uncertaintyRatioPct: number;
  confirmedRecallCostEur: number;
  uncertainExposureCostEur: number;
  avoidableRecallCostEur: number;
  alreadySavedCostEur: number;
  blanketRecallCostEur: number;
  missingEvidenceCount: number;
  completeRecordsCount: number;
  totalRecordsCount: number;
}

export interface RecordReadError {
  nodeId: string;
  pageId?: string;
  message: string;
}

export interface InvestigationResult {
  incidentIssueKey: string;
  incidentTitle: string;
  factoryName: string;
  productName: string;
  supplierName: string;
  defectiveLotCode: string;
  clearedLotCodes: string[];
  unitRecallCostEur: number;
  currency: string;
  confluenceSpaceName?: string;
  analyzedAt: string;
  metrics: ScopeMetrics;
  nodeEvaluations: NodeEvaluation[];
  palletEvaluations: NodeEvaluation[];
  runEvaluations: NodeEvaluation[];
  rankedEvidence: RankedMissingEvidence[];
  recordReadErrors: RecordReadError[];
  humanDecisionNote: string;
}

export interface SimulationResult {
  incidentIssueKey: string;
  evidenceId: string;
  nodeId: string;
  nodeCode: string;
  candidateLotCode: string;
  outcomeKind: 'DEFECTIVE' | 'CLEARED';
  baselineMetrics: ScopeMetrics;
  simulatedMetrics: ScopeMetrics;
  deltaConfirmedBottles: number;
  deltaUncertainBottles: number;
  deltaClearedBottles: number;
  resolvedBottles: number;
  avoidedRecallCostDeltaEur: number;
  palletTransitions: CounterfactualPalletImpact[];
  nextRankedEvidence: RankedMissingEvidence[];
  summaryText: string;
}

export interface IncidentSummaryItem {
  incidentIssueKey: string;
  incidentTitle: string;
  factoryName: string;
  productName: string;
  defectiveLotCode: string;
  confluenceSpaceName?: string;
  createdAt: string;
  updatedAt: string;
  totalBottles: number;
  missingEvidenceCount?: number;
  uncertainBottles?: number;
  confirmedBottles?: number;
  clearedBottles?: number;
}

export interface JiraProjectOption {
  id: string;
  key: string;
  name: string;
}

export interface ConfluenceSpaceOption {
  id: string;
  key: string;
  name: string;
}

export interface SeedDemoInput {
  projectKey?: string;
  spaceId?: string;
  existingIssueKey?: string;
}

export interface SeedDemoResult {
  incidentIssueKey: string;
  incidentIssueUrl: string;
  confluenceSpaceId: string;
  confluenceSpaceName: string;
  createdPages: Array<{
    nodeId: string;
    pageId: string;
    title: string;
    url: string;
    isComplete: boolean;
  }>;
  topology: IncidentTopology;
}

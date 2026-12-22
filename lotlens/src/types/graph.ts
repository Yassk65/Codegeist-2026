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
  | 'UNCLEAR_VALUE'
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
  /** What the log says when it does not name exactly one lot, e.g. "B16 / B17". */
  unclearLotText?: string;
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

export interface TeamworkGraphTeamInfo {
  id: string;
  displayName: string;
  memberCount: number;
  members: Array<{ displayName: string; email?: string }>;
}

export interface TeamworkGraphLinkedIssue {
  key: string;
  summary: string;
  status?: string;
  issueType?: string;
  relationship: string;
}

export interface TeamworkGraphContext {
  queriesExecuted: string[];
  connectedTeam?: TeamworkGraphTeamInfo;
  linkedJiraWorkItems: TeamworkGraphLinkedIssue[];
  liveGraphMatches: number;
  fallbackCount: number;
  diagnostics: string[];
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

export type QualityDecisionType =
  | 'HOLD_FOR_VERIFICATION'
  | 'TARGETED_RECALL_APPROVED'
  | 'FULL_CONTAINMENT_HOLD';

export interface QualityDecisionRecord {
  id: string;
  decision: QualityDecisionType;
  label: string;
  rationale: string;
  decidedByName: string;
  decidedByAccountId?: string;
  decidedAt: string;
  jiraCommentId?: string;
  metricsSnapshot: {
    confirmedBottles: number;
    uncertainBottles: number;
    clearedBottles: number;
    confirmedRecallCostUsd: number;
    alreadySavedCostUsd: number;
  };
}

export interface PublishedAuditReportRef {
  pageId: string;
  title: string;
  url: string;
  publishedAt: string;
  publishedByName: string;
  jiraCommentId?: string;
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
  unitRecallCostUsd: number;
  currency: string;
  confluenceSpaceId: string;
  confluenceSpaceKey?: string;
  confluenceSpaceName?: string;
  isCustom?: boolean;
  nodes: GraphNode[];
  edges: GraphEdge[];
  createdAt: string;
  updatedAt: string;
  verificationTasks: Record<string, VerificationTaskRef>;
  decisions?: QualityDecisionRecord[];
  auditReport?: PublishedAuditReportRef;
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

/** UNRESOLVED: the lot is neither defective nor certified clean, so it settles nothing. */
export type LotOutcomeKind = 'DEFECTIVE' | 'CLEARED' | 'UNRESOLVED';

export interface CounterfactualBranch {
  candidateLotCode: string;
  outcomeKind: LotOutcomeKind;
  probability: number;
  resolvedBottles: number;
  newlyConfirmedBottles: number;
  newlyClearedBottles: number;
  avoidedRecallCostUsd: number;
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
  maxAvoidableRecallCostUsd: number;
  expectedAvoidableRecallCostUsd: number;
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
  confirmedRecallCostUsd: number;
  uncertainExposureCostUsd: number;
  avoidableRecallCostUsd: number;
  alreadySavedCostUsd: number;
  blanketRecallCostUsd: number;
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
  unitRecallCostUsd: number;
  currency: string;
  confluenceSpaceName?: string;
  isCustom?: boolean;
  analyzedAt: string;
  metrics: ScopeMetrics;
  edges: GraphEdge[];
  nodeEvaluations: NodeEvaluation[];
  rawLotEvaluations: NodeEvaluation[];
  palletEvaluations: NodeEvaluation[];
  runEvaluations: NodeEvaluation[];
  rankedEvidence: RankedMissingEvidence[];
  recordReadErrors: RecordReadError[];
  teamworkGraphContext?: TeamworkGraphContext;
  decisions: QualityDecisionRecord[];
  auditReport?: PublishedAuditReportRef;
  humanDecisionNote: string;
}

export interface SimulationResult {
  incidentIssueKey: string;
  evidenceId: string;
  nodeId: string;
  nodeCode: string;
  candidateLotCode: string;
  outcomeKind: LotOutcomeKind;
  baselineMetrics: ScopeMetrics;
  simulatedMetrics: ScopeMetrics;
  deltaConfirmedBottles: number;
  deltaUncertainBottles: number;
  deltaClearedBottles: number;
  resolvedBottles: number;
  avoidedRecallCostDeltaUsd: number;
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
  isCustom?: boolean;
  createdAt: string;
  updatedAt: string;
  totalBottles: number;
  missingEvidenceCount?: number;
  uncertainBottles?: number;
  confirmedBottles?: number;
  clearedBottles?: number;
  latestDecisionLabel?: string;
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

export interface ConfluencePageOption {
  id: string;
  title: string;
  url: string;
  versionNumber: number;
}

export interface SeedDemoInput {
  projectKey?: string;
  spaceId?: string;
  existingIssueKey?: string;
  siteUrl?: string;
}

export interface CustomInvestigationInput {
  projectKey?: string;
  existingIssueKey?: string;
  siteUrl?: string;
  spaceId: string;
  factoryName: string;
  productName: string;
  supplierName: string;
  defectiveLotCode: string;
  cleanLotCode: string;
  fieldKey: string;
  unitRecallCostUsd: number;
  mode: 'CSV_IMPORT' | 'GENERATE_LOGS' | 'LINK_EXISTING_PAGES';
  existingPageIds?: string[];
  csvManifest?: string;
  unitsPerRun?: number;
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

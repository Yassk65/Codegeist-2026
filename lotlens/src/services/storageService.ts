import { kvs } from '@forge/kvs';
import {
  IncidentSummaryItem,
  IncidentTopology,
  ScopeMetrics,
  VerificationTaskRef,
} from '../types/graph';

const INCIDENT_PREFIX = 'lotlens:incident:';
const INDEX_KEY = 'lotlens:index';

export interface IncidentIndexRecord {
  activeIssueKey?: string;
  incidents: IncidentSummaryItem[];
}

function incidentKey(issueKey: string): string {
  return `${INCIDENT_PREFIX}${issueKey.trim().toUpperCase()}`;
}

function buildSummaryFromTopology(
  topology: IncidentTopology,
  existing?: IncidentSummaryItem,
  metrics?: ScopeMetrics
): IncidentSummaryItem {
  const totalBottles =
    metrics?.totalBottles ??
    topology.nodes
      .filter((n) => n.kind === 'FINISHED_PALLET')
      .reduce((sum, n) => sum + n.quantity, 0);

  return {
    incidentIssueKey: topology.incidentIssueKey,
    incidentTitle: topology.incidentTitle,
    factoryName: topology.factoryName,
    productName: topology.productName,
    defectiveLotCode: topology.defectiveLotCode,
    confluenceSpaceName: topology.confluenceSpaceName,
    createdAt: topology.createdAt,
    updatedAt: topology.updatedAt,
    totalBottles,
    missingEvidenceCount: metrics?.missingEvidenceCount ?? existing?.missingEvidenceCount,
    uncertainBottles: metrics?.uncertainBottles ?? existing?.uncertainBottles,
    confirmedBottles: metrics?.confirmedBottles ?? existing?.confirmedBottles,
    clearedBottles: metrics?.clearedBottles ?? existing?.clearedBottles,
  };
}

export async function listIncidentSummaries(): Promise<IncidentIndexRecord> {
  const index = await kvs.get<IncidentIndexRecord>(INDEX_KEY);
  if (!index || !Array.isArray(index.incidents)) {
    return { incidents: [] };
  }
  return index;
}

export async function getIncidentTopology(issueKey: string): Promise<IncidentTopology | null> {
  const normalized = issueKey.trim().toUpperCase();
  if (!normalized) {
    return null;
  }
  const topology = await kvs.get<IncidentTopology>(incidentKey(normalized));
  return topology ?? null;
}

export async function getActiveIncidentTopology(): Promise<IncidentTopology | null> {
  const index = await listIncidentSummaries();
  if (index.activeIssueKey) {
    const active = await getIncidentTopology(index.activeIssueKey);
    if (active) {
      return active;
    }
  }
  for (const item of index.incidents) {
    const candidate = await getIncidentTopology(item.incidentIssueKey);
    if (candidate) {
      return candidate;
    }
  }
  return null;
}

export async function saveIncidentTopology(
  topology: IncidentTopology,
  metrics?: ScopeMetrics
): Promise<void> {
  const normalizedIssueKey = topology.incidentIssueKey.trim().toUpperCase();
  const stamped: IncidentTopology = {
    ...topology,
    incidentIssueKey: normalizedIssueKey,
    updatedAt: new Date().toISOString(),
  };

  await kvs.set<IncidentTopology>(incidentKey(normalizedIssueKey), stamped);

  const index = await listIncidentSummaries();
  const existing = index.incidents.find(
    (item) => item.incidentIssueKey.toUpperCase() === normalizedIssueKey
  );
  const summary = buildSummaryFromTopology(stamped, existing, metrics);

  const others = index.incidents.filter(
    (item) => item.incidentIssueKey.toUpperCase() !== normalizedIssueKey
  );

  await kvs.set<IncidentIndexRecord>(INDEX_KEY, {
    activeIssueKey: normalizedIssueKey,
    incidents: [summary, ...others].slice(0, 50),
  });
}

export async function updateIncidentMetricsSnapshot(
  issueKey: string,
  metrics: ScopeMetrics
): Promise<void> {
  const normalizedIssueKey = issueKey.trim().toUpperCase();
  const index = await listIncidentSummaries();
  const updatedIncidents = index.incidents.map((item) => {
    if (item.incidentIssueKey.toUpperCase() !== normalizedIssueKey) {
      return item;
    }
    return {
      ...item,
      updatedAt: new Date().toISOString(),
      totalBottles: metrics.totalBottles,
      missingEvidenceCount: metrics.missingEvidenceCount,
      uncertainBottles: metrics.uncertainBottles,
      confirmedBottles: metrics.confirmedBottles,
      clearedBottles: metrics.clearedBottles,
    };
  });

  await kvs.set<IncidentIndexRecord>(INDEX_KEY, {
    activeIssueKey: index.activeIssueKey ?? normalizedIssueKey,
    incidents: updatedIncidents,
  });
}

export async function recordVerificationTask(
  issueKey: string,
  taskRef: VerificationTaskRef
): Promise<IncidentTopology | null> {
  const topology = await getIncidentTopology(issueKey);
  if (!topology) {
    return null;
  }

  const updated: IncidentTopology = {
    ...topology,
    updatedAt: new Date().toISOString(),
    verificationTasks: {
      ...topology.verificationTasks,
      [taskRef.evidenceId]: taskRef,
    },
  };

  await saveIncidentTopology(updated);
  return updated;
}

export async function deleteIncidentTopology(issueKey: string): Promise<void> {
  const normalizedIssueKey = issueKey.trim().toUpperCase();
  await kvs.delete(incidentKey(normalizedIssueKey));

  const index = await listIncidentSummaries();
  const remaining = index.incidents.filter(
    (item) => item.incidentIssueKey.toUpperCase() !== normalizedIssueKey
  );
  const nextActive =
    index.activeIssueKey?.toUpperCase() === normalizedIssueKey
      ? remaining[0]?.incidentIssueKey
      : index.activeIssueKey;

  await kvs.set<IncidentIndexRecord>(INDEX_KEY, {
    activeIssueKey: nextActive,
    incidents: remaining,
  });
}

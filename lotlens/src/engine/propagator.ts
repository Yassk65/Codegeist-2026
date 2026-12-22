import {
  GraphNode,
  IncidentTopology,
  LotStatus,
  NodeEvaluation,
  ParsedConfluenceRecord,
  ScopeMetrics,
  URGENCY_WEIGHTS,
} from '../types/graph';

export interface PropagationOptions {
  /**
   * Optional counterfactual overrides mapping production run nodeId -> hypothetical lot code.
   * Used by the VOI ranker and the interactive What-If simulator without mutating real records.
   */
  overrides?: Record<string, string>;
}

export interface PropagationOutput {
  orderedNodeIds: string[];
  evaluationsById: Record<string, NodeEvaluation>;
  evaluations: NodeEvaluation[];
  metrics: ScopeMetrics;
}

const MISSING_VALUE_TOKENS = new Set([
  '',
  '[MISSING]',
  'MISSING',
  '[MANQUANT]',
  'MANQUANT',
  'TBD',
  'TODO',
  'N/A',
  'NA',
  'UNKNOWN',
  'UNVERIFIED',
  'PENDING',
  '?',
  '-',
  'NONE',
]);

/**
 * Normalizes a lot code read from Confluence or user input for deterministic comparison.
 */
export function normalizeLotCode(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const cleaned = raw.trim().replace(/^['"`]+|['"`]+$/g, '').trim();
  if (!cleaned) {
    return null;
  }
  const upper = cleaned.toUpperCase();
  if (MISSING_VALUE_TOKENS.has(upper)) {
    return null;
  }
  if (/^\[?\s*(MISSING|MANQUANT|TBD|TO\s*VERIFY|UNVERIFIED|UNKNOWN|PENDING)\s*\]?$/i.test(cleaned)) {
    return null;
  }
  return upper;
}

/**
 * Generates a stable evidence identifier from a production run node ID (e.g. RUN-L1-PM -> EV-L1-PM).
 */
export function deriveEvidenceId(nodeId: string): string {
  if (nodeId.startsWith('RUN-')) {
    return `EV-${nodeId.slice(4)}`;
  }
  return `EV-${nodeId}`;
}

/**
 * Computes a deterministic Kahn topological sort over the production DAG.
 * Throws if a cycle or unknown edge reference is detected so invalid graphs fail safely.
 */
export function topologicalSortDag(topology: IncidentTopology): {
  orderedNodeIds: string[];
  incomingByNodeId: Record<string, string[]>;
  outgoingByNodeId: Record<string, string[]>;
} {
  const nodeMap = new Map<string, GraphNode>();
  const incomingByNodeId: Record<string, string[]> = {};
  const outgoingByNodeId: Record<string, string[]> = {};
  const inDegree: Record<string, number> = {};

  for (const node of topology.nodes) {
    nodeMap.set(node.id, node);
    incomingByNodeId[node.id] = [];
    outgoingByNodeId[node.id] = [];
    inDegree[node.id] = 0;
  }

  for (const edge of topology.edges) {
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) {
      throw new Error(
        `Invalid graph edge "${edge.id}": references missing node (${edge.from} -> ${edge.to}).`
      );
    }
    outgoingByNodeId[edge.from].push(edge.to);
    incomingByNodeId[edge.to].push(edge.from);
    inDegree[edge.to] += 1;
  }

  // Deterministic queue ordering by node ID guarantees reproducible evaluation order.
  const queue = topology.nodes
    .map((n) => n.id)
    .filter((id) => inDegree[id] === 0)
    .sort();

  const orderedNodeIds: string[] = [];

  while (queue.length > 0) {
    const currentId = queue.shift() as string;
    orderedNodeIds.push(currentId);

    const neighbors = [...outgoingByNodeId[currentId]].sort();
    for (const nextId of neighbors) {
      inDegree[nextId] -= 1;
      if (inDegree[nextId] === 0) {
        queue.push(nextId);
        queue.sort();
      }
    }
  }

  if (orderedNodeIds.length !== topology.nodes.length) {
    throw new Error(
      `Cycle detected in production lineage graph for incident ${topology.incidentIssueKey}.`
    );
  }

  return { orderedNodeIds, incomingByNodeId, outgoingByNodeId };
}

/**
 * Propagates tri-state quality statuses (CONFIRMED | UNCERTAIN | CLEARED) over the production DAG.
 *
 * Precautionary lattice rule:
 *   CONFIRMED > UNCERTAIN > CLEARED
 * - Any node with a confirmed defective input or record becomes CONFIRMED (including mixed pallets).
 * - Otherwise, any node with an uncertain upstream dependency or missing proof stays UNCERTAIN.
 * - Only nodes whose complete upstream lineage and production record are proven non-defective become CLEARED.
 */
export function propagateGraph(
  topology: IncidentTopology,
  parsedRecordsByNodeId: Record<string, ParsedConfluenceRecord>,
  options: PropagationOptions = {}
): PropagationOutput {
  const overrides = options.overrides ?? {};
  const defectCode = normalizeLotCode(topology.defectiveLotCode);
  const clearedSet = new Set(
    topology.clearedLotCodes
      .map((code) => normalizeLotCode(code))
      .filter((code): code is string => code !== null)
  );

  const nodeById = new Map<string, GraphNode>(topology.nodes.map((node) => [node.id, node]));
  const { orderedNodeIds, incomingByNodeId, outgoingByNodeId } = topologicalSortDag(topology);
  const evaluationsById: Record<string, NodeEvaluation> = {};

  for (const nodeId of orderedNodeIds) {
    const node = nodeById.get(nodeId) as GraphNode;
    const upstreamIds = incomingByNodeId[nodeId];
    const downstreamIds = outgoingByNodeId[nodeId];
    const urgencyWeight = URGENCY_WEIGHTS[node.urgency ?? 'LOW'];
    const record = parsedRecordsByNodeId[nodeId];

    if (node.kind === 'RAW_LOT') {
      const normalizedNodeCode = normalizeLotCode(node.code);
      let status: LotStatus = 'UNCERTAIN';
      const reasons: string[] = [];

      if (node.isDefectSource || (defectCode !== null && normalizedNodeCode === defectCode)) {
        status = 'CONFIRMED';
        reasons.push(`Supplier flagged raw material lot ${node.code} as defective.`);
      } else if (
        node.isClearedSource ||
        (normalizedNodeCode !== null && clearedSet.has(normalizedNodeCode))
      ) {
        status = 'CLEARED';
        reasons.push(`Certified clean supplier lot (${node.code}).`);
      } else {
        status = 'UNCERTAIN';
        reasons.push(`Quality status unverified for raw material lot ${node.code}.`);
      }

      evaluationsById[nodeId] = {
        node,
        status,
        resolvedLotCode: normalizedNodeCode,
        reasons,
        upstreamIds,
        downstreamIds,
        urgencyWeight,
      };
      continue;
    }

    if (node.kind === 'PRODUCTION_RUN') {
      const upstreamEvals = upstreamIds.map((uid) => evaluationsById[uid]);
      const confirmedUpstream = upstreamEvals.filter((e) => e.status === 'CONFIRMED');
      const uncertainUpstream = upstreamEvals.filter((e) => e.status === 'UNCERTAIN');

      const hasOverride = Object.prototype.hasOwnProperty.call(overrides, nodeId);
      const overrideLot = hasOverride ? normalizeLotCode(overrides[nodeId]) : null;
      const recordLot = record ? normalizeLotCode(record.resolvedLotCode) : null;
      const resolvedLotCode = hasOverride ? overrideLot : recordLot;

      const reasons: string[] = [];
      let status: LotStatus;
      let missingEvidenceId: string | undefined;

      if (confirmedUpstream.length > 0) {
        status = 'CONFIRMED';
        reasons.push(
          `Confirmed contamination from upstream input ${confirmedUpstream.map((u) => u.node.code).join(', ')}.`
        );
      } else if (resolvedLotCode !== null) {
        if (defectCode !== null && resolvedLotCode === defectCode) {
          status = 'CONFIRMED';
          reasons.push(
            hasOverride
              ? `Simulation: production log reveals defective lot ${resolvedLotCode}.`
              : `Confluence log confirms defective lot ${resolvedLotCode} was used.`
          );
        } else if (uncertainUpstream.length > 0) {
          status = 'UNCERTAIN';
          reasons.push(
            `Lot ${resolvedLotCode} recorded, but upstream dependency remains uncertain (${uncertainUpstream.map((u) => u.node.code).join(', ')}).`
          );
        } else {
          status = 'CLEARED';
          if (clearedSet.has(resolvedLotCode)) {
            reasons.push(
              hasOverride
                ? `Simulation: production log reveals certified clean lot ${resolvedLotCode}.`
                : `Confluence log confirms certified clean lot ${resolvedLotCode}.`
            );
          } else {
            reasons.push(
              hasOverride
                ? `Simulation: lot ${resolvedLotCode} is distinct from defective lot ${defectCode ?? topology.defectiveLotCode}.`
                : `Confluence log records lot ${resolvedLotCode} (distinct from defective lot ${defectCode ?? topology.defectiveLotCode}).`
            );
          }
        }
      } else {
        status = 'UNCERTAIN';
        missingEvidenceId = deriveEvidenceId(nodeId);
        if (record?.parseStatus === 'PAGE_UNREACHABLE') {
          reasons.push(
            `Confluence log unreachable (${record.parseWarning ?? 'read error'}) — verification required.`
          );
        } else if (record?.parseStatus === 'PARSE_ERROR') {
          reasons.push(
            `Field "${node.expectedFieldKey ?? 'Cap Lot'}" not found on the linked Confluence page.`
          );
        } else {
          reasons.push(
            `Field "${node.expectedFieldKey ?? 'Cap Lot'}" is marked [MISSING] in the Confluence production log.`
          );
        }
      }

      evaluationsById[nodeId] = {
        node,
        status,
        resolvedLotCode,
        missingEvidenceId,
        reasons,
        upstreamIds,
        downstreamIds,
        urgencyWeight,
        record,
      };
      continue;
    }

    // FINISHED_PALLET evaluation: precautionary tri-state aggregation over all parent runs
    const upstreamEvals = upstreamIds.map((uid) => evaluationsById[uid]);
    const confirmedParents = upstreamEvals.filter((e) => e.status === 'CONFIRMED');
    const uncertainParents = upstreamEvals.filter((e) => e.status === 'UNCERTAIN');
    const clearedParents = upstreamEvals.filter((e) => e.status === 'CLEARED');
    const reasons: string[] = [];
    let status: LotStatus;

    if (confirmedParents.length > 0) {
      status = 'CONFIRMED';
      const parentCodes = confirmedParents.map((p) => p.node.code).join(', ');
      if (node.isMixedPallet || upstreamEvals.length > 1) {
        reasons.push(
          `Mixed pallet confirmed contaminated via ${parentCodes} (precautionary food-safety rule).`
        );
      } else {
        reasons.push(`Produced from confirmed defective run ${parentCodes}.`);
      }
    } else if (uncertainParents.length > 0) {
      status = 'UNCERTAIN';
      const parentCodes = uncertainParents.map((p) => p.node.code).join(', ');
      if (node.isMixedPallet || upstreamEvals.length > 1) {
        reasons.push(
          `Mixed pallet awaiting proof for: ${parentCodes} (${clearedParents.length} source run(s) already cleared).`
        );
      } else {
        reasons.push(`Missing traceability proof on upstream run ${parentCodes}.`);
      }
    } else if (upstreamEvals.length > 0) {
      status = 'CLEARED';
      const parentCodes = clearedParents.map((p) => p.node.code).join(', ');
      reasons.push(`All upstream source runs verified clean (${parentCodes}).`);
    } else {
      status = 'UNCERTAIN';
      reasons.push('No upstream traceability edges linked to this finished pallet.');
    }

    evaluationsById[nodeId] = {
      node,
      status,
      resolvedLotCode: null,
      reasons,
      upstreamIds,
      downstreamIds,
      urgencyWeight,
    };
  }

  const evaluations = orderedNodeIds.map((id) => evaluationsById[id]);
  const metrics = computeScopeMetrics(topology, evaluations);

  return {
    orderedNodeIds,
    evaluationsById,
    evaluations,
    metrics,
  };
}

/**
 * Computes finished-goods scope KPIs and USD financial recall impact from evaluated DAG nodes.
 */
export function computeScopeMetrics(
  topology: IncidentTopology,
  evaluations: NodeEvaluation[]
): ScopeMetrics {
  const pallets = evaluations.filter((e) => e.node.kind === 'FINISHED_PALLET');
  const runs = evaluations.filter((e) => e.node.kind === 'PRODUCTION_RUN');

  let confirmedBottles = 0;
  let uncertainBottles = 0;
  let clearedBottles = 0;
  let confirmedPallets = 0;
  let uncertainPallets = 0;
  let clearedPallets = 0;

  for (const pallet of pallets) {
    if (pallet.status === 'CONFIRMED') {
      confirmedBottles += pallet.node.quantity;
      confirmedPallets += 1;
    } else if (pallet.status === 'UNCERTAIN') {
      uncertainBottles += pallet.node.quantity;
      uncertainPallets += 1;
    } else {
      clearedBottles += pallet.node.quantity;
      clearedPallets += 1;
    }
  }

  const totalBottles = confirmedBottles + uncertainBottles + clearedBottles;
  const totalPallets = pallets.length;
  const legacyCost = (topology as { unitRecallCostEur?: number }).unitRecallCostEur;
  const unitCost =
    typeof topology.unitRecallCostUsd === 'number' && Number.isFinite(topology.unitRecallCostUsd)
      ? topology.unitRecallCostUsd
      : typeof legacyCost === 'number' && Number.isFinite(legacyCost)
        ? legacyCost
        : 1.25;
  const missingEvidenceCount = runs.filter((r) => Boolean(r.missingEvidenceId)).length;
  const totalRecordsCount = runs.length;
  const completeRecordsCount = totalRecordsCount - missingEvidenceCount;

  const uncertaintyRatioPct =
    totalBottles > 0 ? Math.round((uncertainBottles / totalBottles) * 1000) / 10 : 0;

  const confirmedRecallCostUsd = roundCurrency(confirmedBottles * unitCost);
  const uncertainExposureCostUsd = roundCurrency(uncertainBottles * unitCost);
  const alreadySavedCostUsd = roundCurrency(clearedBottles * unitCost);
  const blanketRecallCostUsd = roundCurrency(totalBottles * unitCost);

  return {
    totalBottles,
    confirmedBottles,
    uncertainBottles,
    clearedBottles,
    totalPallets,
    confirmedPallets,
    uncertainPallets,
    clearedPallets,
    uncertaintyRatioPct,
    confirmedRecallCostUsd,
    uncertainExposureCostUsd,
    avoidableRecallCostUsd: uncertainExposureCostUsd,
    alreadySavedCostUsd,
    blanketRecallCostUsd,
    missingEvidenceCount,
    completeRecordsCount,
    totalRecordsCount,
  };
}

export function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

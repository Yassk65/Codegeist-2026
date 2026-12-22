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
  '[MANQUANT]',
  'MANQUANT',
  'MISSING',
  '[MISSING]',
  'TBD',
  'TODO',
  'N/A',
  'NA',
  'UNKNOWN',
  'INCONNU',
  '?',
  '-',
  'NONE',
  'AUCUN',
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
  if (/^\[?\s*(MANQUANT|MISSING|A\s*COMPLETER|À\s*COMPLÉTER|INCONNU|TBD)\s*\]?$/i.test(cleaned)) {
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

  // Deterministic queue ordering by node ID to guarantee reproducible evaluation order.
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
        reasons.push(`Lot intrant signalé défectueux par le fournisseur (${node.code}).`);
      } else if (
        node.isClearedSource ||
        (normalizedNodeCode !== null && clearedSet.has(normalizedNodeCode))
      ) {
        status = 'CLEARED';
        reasons.push(`Lot intrant certifié conforme (${node.code}).`);
      } else {
        status = 'UNCERTAIN';
        reasons.push(`Statut qualité non certifié pour l'intrant ${node.code}.`);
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
          `Contamination confirmée via l'intrant amont ${confirmedUpstream.map((u) => u.node.code).join(', ')}.`
        );
      } else if (resolvedLotCode !== null) {
        if (defectCode !== null && resolvedLotCode === defectCode) {
          status = 'CONFIRMED';
          reasons.push(
            hasOverride
              ? `Simulation : si le registre révèle le lot défectueux ${resolvedLotCode}.`
              : `Registre Confluence confirme l'utilisation du lot défectueux ${resolvedLotCode}.`
          );
        } else if (uncertainUpstream.length > 0) {
          status = 'UNCERTAIN';
          reasons.push(
            `Lot ${resolvedLotCode} consigné mais dépendance amont incertaine (${uncertainUpstream.map((u) => u.node.code).join(', ')}).`
          );
        } else {
          status = 'CLEARED';
          if (clearedSet.has(resolvedLotCode)) {
            reasons.push(
              hasOverride
                ? `Simulation : si le registre révèle le lot conforme ${resolvedLotCode}.`
                : `Registre Confluence confirme le lot conforme ${resolvedLotCode}.`
            );
          } else {
            reasons.push(
              hasOverride
                ? `Simulation : lot ${resolvedLotCode} distinct du lot défectueux ${defectCode ?? topology.defectiveLotCode}.`
                : `Registre Confluence indique le lot ${resolvedLotCode} (distinct du lot défectueux ${defectCode ?? topology.defectiveLotCode}).`
            );
          }
        }
      } else {
        status = 'UNCERTAIN';
        missingEvidenceId = deriveEvidenceId(nodeId);
        if (record?.parseStatus === 'PAGE_UNREACHABLE') {
          reasons.push(
            `Page Confluence inaccessible (${record.parseWarning ?? 'erreur lecture'}) — preuve manquante requise.`
          );
        } else if (record?.parseStatus === 'PARSE_ERROR') {
          reasons.push(
            `Champ « ${node.expectedFieldKey ?? 'Lot bouchons'} » introuvable sur la page Confluence.`
          );
        } else {
          reasons.push(
            `Champ « ${node.expectedFieldKey ?? 'Lot bouchons'} » marqué [MANQUANT] dans le registre Confluence.`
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
          `Palette mixte contaminée par le lot confirmé ${parentCodes} (règle de précaution).`
        );
      } else {
        reasons.push(`Issue du lot de production confirmé contaminé ${parentCodes}.`);
      }
    } else if (uncertainParents.length > 0) {
      status = 'UNCERTAIN';
      const parentCodes = uncertainParents.map((p) => p.node.code).join(', ');
      if (node.isMixedPallet || upstreamEvals.length > 1) {
        reasons.push(
          `Palette mixte en attente de preuve sur : ${parentCodes} (${clearedParents.length} source(s) déjà écartée(s)).`
        );
      } else {
        reasons.push(`Preuve manquante sur le lot source ${parentCodes}.`);
      }
    } else if (upstreamEvals.length > 0) {
      status = 'CLEARED';
      const parentCodes = clearedParents.map((p) => p.node.code).join(', ');
      reasons.push(`Toutes les sources amont sont prouvées conformes (${parentCodes}).`);
    } else {
      status = 'UNCERTAIN';
      reasons.push('Aucune arête de traçabilité amont reliée à cette palette.');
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
 * Computes finished-goods scope KPIs and financial recall impact from evaluated DAG nodes.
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
  const unitCost = topology.unitRecallCostEur;
  const missingEvidenceCount = runs.filter((r) => Boolean(r.missingEvidenceId)).length;
  const totalRecordsCount = runs.length;
  const completeRecordsCount = totalRecordsCount - missingEvidenceCount;

  const uncertaintyRatioPct =
    totalBottles > 0 ? Math.round((uncertainBottles / totalBottles) * 1000) / 10 : 0;

  const confirmedRecallCostEur = roundCurrency(confirmedBottles * unitCost);
  const uncertainExposureCostEur = roundCurrency(uncertainBottles * unitCost);
  const alreadySavedCostEur = roundCurrency(clearedBottles * unitCost);
  const blanketRecallCostEur = roundCurrency(totalBottles * unitCost);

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
    confirmedRecallCostEur,
    uncertainExposureCostEur,
    avoidableRecallCostEur: uncertainExposureCostEur,
    alreadySavedCostEur,
    blanketRecallCostEur,
    missingEvidenceCount,
    completeRecordsCount,
    totalRecordsCount,
  };
}

export function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

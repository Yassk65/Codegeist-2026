import {
  CounterfactualBranch,
  CounterfactualPalletImpact,
  IncidentTopology,
  LotOutcomeKind,
  NodeEvaluation,
  ParsedConfluenceRecord,
  RankedMissingEvidence,
  SimulationResult,
  URGENCY_PRIORITY,
  URGENCY_WEIGHTS,
  UrgencyLevel,
} from '../types/graph';
import { buildLotReference, classifyLot, normalizeLotCode } from './lotEvidence';
import {
  deriveEvidenceId,
  propagateGraph,
  PropagationOutput,
  roundCurrency,
} from './propagator';

function clampProbability(p: number | undefined): number {
  if (typeof p !== 'number' || Number.isNaN(p)) {
    return 0.5;
  }
  return Math.min(0.95, Math.max(0.05, p));
}

function highestUrgency(levels: UrgencyLevel[]): UrgencyLevel {
  if (levels.length === 0) {
    return 'LOW';
  }
  return levels.reduce((best, current) =>
    URGENCY_PRIORITY[current] > URGENCY_PRIORITY[best] ? current : best
  );
}

function fmtNum(n: number): string {
  return n.toLocaleString('en-US');
}

function fmtUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function resolveUnitCost(topology: IncidentTopology): number {
  const legacyCost = (topology as { unitRecallCostEur?: number }).unitRecallCostEur;
  if (typeof topology.unitRecallCostUsd === 'number' && Number.isFinite(topology.unitRecallCostUsd)) {
    return topology.unitRecallCostUsd;
  }
  if (typeof legacyCost === 'number' && Number.isFinite(legacyCost)) {
    return legacyCost;
  }
  return 1.25;
}

/**
 * Evaluates a single counterfactual hypothesis for one missing evidence node
 * against a baseline propagation output.
 */
function evaluateBranch(
  topology: IncidentTopology,
  parsedRecordsByNodeId: Record<string, ParsedConfluenceRecord>,
  baseline: PropagationOutput,
  nodeId: string,
  candidateLotCode: string,
  probability: number
): { branch: CounterfactualBranch; simulated: PropagationOutput } {
  const normalizedCandidate = normalizeLotCode(candidateLotCode) ?? candidateLotCode.toUpperCase();
  const verdict = classifyLot(
    normalizedCandidate,
    buildLotReference(topology.defectiveLotCode, topology.clearedLotCodes)
  );
  const outcomeKind: LotOutcomeKind =
    verdict === 'DEFECTIVE' ? 'DEFECTIVE' : verdict === 'CLEAN' ? 'CLEARED' : 'UNRESOLVED';

  const simulated = propagateGraph(topology, parsedRecordsByNodeId, {
    overrides: { [nodeId]: normalizedCandidate },
  });

  const baselinePallets = baseline.evaluations.filter((e) => e.node.kind === 'FINISHED_PALLET');
  const impactedPallets: CounterfactualPalletImpact[] = [];

  let resolvedBottles = 0;
  let newlyConfirmedBottles = 0;
  let newlyClearedBottles = 0;
  let urgencyWeightedReduction = 0;

  for (const basePallet of baselinePallets) {
    const simPallet = simulated.evaluationsById[basePallet.node.id];
    const urgency: UrgencyLevel = basePallet.node.urgency ?? 'LOW';

    if (basePallet.status !== simPallet.status) {
      impactedPallets.push({
        palletId: basePallet.node.id,
        code: basePallet.node.code,
        label: basePallet.node.label,
        quantity: basePallet.node.quantity,
        previousStatus: basePallet.status,
        newStatus: simPallet.status,
        isMixedPallet: Boolean(basePallet.node.isMixedPallet),
        urgency,
        destination: basePallet.node.destination,
      });

      if (basePallet.status === 'UNCERTAIN' && simPallet.status !== 'UNCERTAIN') {
        resolvedBottles += basePallet.node.quantity;
        urgencyWeightedReduction += basePallet.node.quantity * URGENCY_WEIGHTS[urgency];

        if (simPallet.status === 'CONFIRMED') {
          newlyConfirmedBottles += basePallet.node.quantity;
        } else if (simPallet.status === 'CLEARED') {
          newlyClearedBottles += basePallet.node.quantity;
        }
      }
    }
  }

  const branch: CounterfactualBranch = {
    candidateLotCode: normalizedCandidate,
    outcomeKind,
    probability,
    resolvedBottles,
    newlyConfirmedBottles,
    newlyClearedBottles,
    avoidedRecallCostUsd: roundCurrency(newlyClearedBottles * resolveUnitCost(topology)),
    remainingUncertainBottles: simulated.metrics.uncertainBottles,
    urgencyWeightedReduction: Math.round(urgencyWeightedReduction),
    impactedPallets,
  };

  return { branch, simulated };
}

/**
 * Ranks all missing production proofs by Urgency-Weighted Expected Value of Information (VOI).
 *
 * For every missing evidence e:
 *   VOI(e) = sum_{outcome b} P(b) * sum_{pallet p resolved by b} (quantity(p) * urgencyWeight(p))
 *
 * This mathematically prioritizes the proof that eliminates the highest-urgency uncertainty
 * fastest — naturally accounting for mixed pallets and imminent shipping cutoffs.
 */
export function rankMissingEvidence(
  topology: IncidentTopology,
  parsedRecordsByNodeId: Record<string, ParsedConfluenceRecord>,
  baseline?: PropagationOutput
): RankedMissingEvidence[] {
  const baseOutput = baseline ?? propagateGraph(topology, parsedRecordsByNodeId);
  const missingRuns: NodeEvaluation[] = baseOutput.evaluations.filter(
    (ev) => ev.node.kind === 'PRODUCTION_RUN' && Boolean(ev.missingEvidenceId)
  );

  const defectCode = normalizeLotCode(topology.defectiveLotCode) ?? topology.defectiveLotCode;
  const defaultClearedCode =
    normalizeLotCode(topology.clearedLotCodes[0]) ?? 'CLEARED';

  const rankedItems: RankedMissingEvidence[] = missingRuns.map((runEval) => {
    const node = runEval.node;
    const evidenceId = runEval.missingEvidenceId ?? deriveEvidenceId(node.id);
    const pDefect = clampProbability(node.priorDefectProbability);

    const candidatesRaw =
      node.candidateInputLots && node.candidateInputLots.length >= 2
        ? node.candidateInputLots
        : [defectCode, defaultClearedCode];

    const normalizedCandidates = Array.from(
      new Set(
        candidatesRaw
          .map((c) => normalizeLotCode(c))
          .filter((c): c is string => c !== null)
      )
    );

    if (!normalizedCandidates.includes(defectCode)) {
      normalizedCandidates.unshift(defectCode);
    }
    if (normalizedCandidates.length < 2) {
      normalizedCandidates.push(defaultClearedCode);
    }

    const nonDefectiveCandidates = normalizedCandidates.filter((c) => c !== defectCode);
    const nonDefectiveProb =
      nonDefectiveCandidates.length > 0 ? (1 - pDefect) / nonDefectiveCandidates.length : 0;

    const branches: CounterfactualBranch[] = normalizedCandidates.map((candidate) => {
      const prob = candidate === defectCode ? pDefect : nonDefectiveProb;
      return evaluateBranch(
        topology,
        parsedRecordsByNodeId,
        baseOutput,
        node.id,
        candidate,
        Math.round(prob * 1000) / 1000
      ).branch;
    });

    const expectedResolvedBottles = Math.round(
      branches.reduce((acc, b) => acc + b.probability * b.resolvedBottles, 0)
    );
    const maxResolvedBottles = Math.max(0, ...branches.map((b) => b.resolvedBottles));
    const expectedClearedBottles = Math.round(
      branches.reduce((acc, b) => acc + b.probability * b.newlyClearedBottles, 0)
    );
    const maxAvoidableRecallCostUsd = roundCurrency(
      Math.max(0, ...branches.map((b) => b.avoidedRecallCostUsd))
    );
    const expectedAvoidableRecallCostUsd = roundCurrency(
      branches.reduce((acc, b) => acc + b.probability * b.avoidedRecallCostUsd, 0)
    );
    const voiScore = Math.round(
      branches.reduce((acc, b) => acc + b.probability * b.urgencyWeightedReduction, 0)
    );

    const affectedPalletMap = new Map<string, CounterfactualPalletImpact>();
    for (const branch of branches) {
      for (const impact of branch.impactedPallets) {
        affectedPalletMap.set(impact.palletId, impact);
      }
    }
    const affectedPallets = Array.from(affectedPalletMap.values());
    const affectedPalletCodes = affectedPallets.map((p) => p.code).sort();
    const maxUrgency = highestUrgency(affectedPallets.map((p) => p.urgency));
    const touchesMixedPallet = affectedPallets.some((p) => p.isMixedPallet);

    const clearedBranch = branches.find((b) => b.outcomeKind === 'CLEARED');
    const defectBranch = branches.find((b) => b.outcomeKind === 'DEFECTIVE');

    const reasonParts: string[] = [];
    if (runEval.resolvedLotCode !== null || runEval.record?.unclearLotText) {
      // Something is written in the log, so say why it is still not accepted as proof
      reasonParts.push(...runEval.reasons);
    }
    reasonParts.push(
      `Resolves ${fmtNum(expectedResolvedBottles)} expected btl (up to ${fmtNum(maxResolvedBottles)} btl)`
    );
    if (clearedBranch && clearedBranch.newlyClearedBottles > 0) {
      reasonParts.push(
        `saves up to ${fmtNum(clearedBranch.newlyClearedBottles)} btl (${fmtUsd(clearedBranch.avoidedRecallCostUsd)}) if ${clearedBranch.candidateLotCode}`
      );
    }
    if (defectBranch && touchesMixedPallet) {
      reasonParts.push(
        `immediately settles mixed pallet if ${defectBranch.candidateLotCode}`
      );
    }
    if (maxUrgency === 'CRITICAL' || maxUrgency === 'HIGH') {
      reasonParts.push(`${maxUrgency} dispatch urgency`);
    }

    return {
      evidenceId,
      rank: 0,
      nodeId: node.id,
      nodeCode: node.code,
      nodeLabel: node.label,
      fieldKey: node.expectedFieldKey ?? 'Cap Lot',
      confluencePageId: runEval.record?.pageId ?? node.confluencePageId,
      confluencePageTitle: runEval.record?.pageTitle ?? node.confluencePageTitle,
      confluencePageUrl: runEval.record?.pageUrl ?? node.confluencePageUrl,
      priorDefectProbability: pDefect,
      expectedResolvedBottles,
      maxResolvedBottles,
      expectedClearedBottles,
      maxAvoidableRecallCostUsd,
      expectedAvoidableRecallCostUsd,
      voiScore,
      maxUrgency,
      affectedPalletCodes,
      touchesMixedPallet,
      branches,
      recommendationReason: reasonParts.join(' · '),
      verificationTask: topology.verificationTasks[evidenceId],
    };
  });

  // Deterministic ranking: VOI score -> expected bottles resolved -> urgency -> evidenceId
  rankedItems.sort((a, b) => {
    if (b.voiScore !== a.voiScore) {
      return b.voiScore - a.voiScore;
    }
    if (b.expectedResolvedBottles !== a.expectedResolvedBottles) {
      return b.expectedResolvedBottles - a.expectedResolvedBottles;
    }
    if (URGENCY_PRIORITY[b.maxUrgency] !== URGENCY_PRIORITY[a.maxUrgency]) {
      return URGENCY_PRIORITY[b.maxUrgency] - URGENCY_PRIORITY[a.maxUrgency];
    }
    return a.evidenceId.localeCompare(b.evidenceId);
  });

  return rankedItems.map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));
}

/**
 * Simulates resolving a specific missing evidence item to a hypothetical lot code
 * without writing to Confluence or Jira, and dynamically re-ranks remaining proofs.
 */
export function simulateSingleResolution(
  topology: IncidentTopology,
  parsedRecordsByNodeId: Record<string, ParsedConfluenceRecord>,
  evidenceOrNodeId: string,
  candidateLotCode: string
): SimulationResult {
  const baseline = propagateGraph(topology, parsedRecordsByNodeId);

  const targetRun = baseline.evaluations.find(
    (ev) =>
      ev.node.kind === 'PRODUCTION_RUN' &&
      (ev.missingEvidenceId === evidenceOrNodeId ||
        deriveEvidenceId(ev.node.id) === evidenceOrNodeId ||
        ev.node.id === evidenceOrNodeId ||
        ev.node.code === evidenceOrNodeId)
  );

  if (!targetRun) {
    throw new Error(
      `Missing proof or production run not found for simulation: "${evidenceOrNodeId}".`
    );
  }

  const evidenceId = targetRun.missingEvidenceId ?? deriveEvidenceId(targetRun.node.id);
  const normalizedLot = normalizeLotCode(candidateLotCode);
  if (!normalizedLot) {
    throw new Error(
      `Invalid hypothetical lot code for simulation: "${candidateLotCode}".`
    );
  }

  const { branch, simulated } = evaluateBranch(
    topology,
    parsedRecordsByNodeId,
    baseline,
    targetRun.node.id,
    normalizedLot,
    1
  );

  const simulatedRecords: Record<string, ParsedConfluenceRecord> = {
    ...parsedRecordsByNodeId,
    [targetRun.node.id]: {
      ...(parsedRecordsByNodeId[targetRun.node.id] ?? {
        nodeId: targetRun.node.id,
        pageId: targetRun.node.confluencePageId ?? '',
        pageTitle: targetRun.node.confluencePageTitle ?? targetRun.node.label,
        pageUrl: targetRun.node.confluencePageUrl ?? '',
        versionNumber: 1,
        rawFields: {},
      }),
      resolvedLotCode: normalizedLot,
      isMissing: false,
      parseStatus: 'PARSED_OK',
    },
  };

  const nextRankedEvidence = rankMissingEvidence(topology, simulatedRecords, simulated);

  const deltaConfirmedBottles =
    simulated.metrics.confirmedBottles - baseline.metrics.confirmedBottles;
  const deltaUncertainBottles =
    simulated.metrics.uncertainBottles - baseline.metrics.uncertainBottles;
  const deltaClearedBottles =
    simulated.metrics.clearedBottles - baseline.metrics.clearedBottles;
  const avoidedRecallCostDeltaUsd = roundCurrency(
    deltaClearedBottles * resolveUnitCost(topology)
  );

  const transitionSummary =
    branch.impactedPallets.length > 0
      ? branch.impactedPallets
          .map(
            (p) =>
              `${p.code} (${fmtNum(p.quantity)} btl: ${p.previousStatus} → ${p.newStatus})`
          )
          .join(', ')
      : 'no pallets change status.';

  const summaryText =
    branch.outcomeKind === 'UNRESOLVED'
      ? `If ${targetRun.node.code} reports lot ${normalizedLot}: nothing is cleared, because this lot is neither the defective lot nor on the certified clean list. The run stays on hold.`
      : branch.outcomeKind === 'CLEARED'
        ? `If ${targetRun.node.code} confirms clean lot ${normalizedLot}: ${fmtNum(deltaClearedBottles)} bottles are cleared from recall (${fmtUsd(avoidedRecallCostDeltaUsd)} saved). Transitions: ${transitionSummary}.`
        : `If ${targetRun.node.code} confirms defective lot ${normalizedLot}: ${fmtNum(deltaConfirmedBottles)} additional bottles are confirmed contaminated (uncertainty reduced by ${fmtNum(Math.abs(deltaUncertainBottles))} bottles). Transitions: ${transitionSummary}.`;

  return {
    incidentIssueKey: topology.incidentIssueKey,
    evidenceId,
    nodeId: targetRun.node.id,
    nodeCode: targetRun.node.code,
    candidateLotCode: normalizedLot,
    outcomeKind: branch.outcomeKind,
    baselineMetrics: baseline.metrics,
    simulatedMetrics: simulated.metrics,
    deltaConfirmedBottles,
    deltaUncertainBottles,
    deltaClearedBottles,
    resolvedBottles: branch.resolvedBottles,
    avoidedRecallCostDeltaUsd,
    palletTransitions: branch.impactedPallets,
    nextRankedEvidence,
    summaryText,
  };
}

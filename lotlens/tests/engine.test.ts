import { describe, expect, it } from 'vitest';
import { analyzeInvestigation } from '../src/engine/analyzer';
import {
  deriveEvidenceId,
  normalizeLotCode,
  propagateGraph,
  topologicalSortDag,
} from '../src/engine/propagator';
import { rankMissingEvidence, simulateSingleResolution } from '../src/engine/voiRanker';
import {
  extractLotCodeFromFieldValue,
  parseProductionRecordHtml,
} from '../src/services/confluenceService';
import {
  buildFasoMangueTopology,
  buildProductionLogStorageHtml,
  FASOMANGUE_RUN_BLUEPRINTS,
} from '../src/services/demoSeeder';
import { IncidentTopology, ParsedConfluenceRecord } from '../src/types/graph';

function makeRecord(
  nodeId: string,
  lotCode: string | null,
  overrides: Partial<ParsedConfluenceRecord> = {}
): ParsedConfluenceRecord {
  return {
    nodeId,
    pageId: `page-${nodeId}`,
    pageTitle: `Registre ${nodeId}`,
    pageUrl: `https://example.atlassian.net/wiki/spaces/QUAL/pages/${nodeId}`,
    versionNumber: 1,
    rawFields: { 'Lot bouchons': lotCode ?? '[MANQUANT]' },
    resolvedLotCode: lotCode,
    isMissing: lotCode === null,
    parseStatus: lotCode === null ? 'MISSING_VALUE' : 'PARSED_OK',
    ...overrides,
  };
}

function buildBaselineScenario() {
  const topology = buildFasoMangueTopology({
    incidentIssueKey: 'QUAL-17',
    confluenceSpaceId: 'space-1',
    confluenceSpaceKey: 'QUAL',
    confluenceSpaceName: 'Qualité FasoMangue',
  });

  const records: ParsedConfluenceRecord[] = [
    makeRecord('RUN-L1-AM', 'B17'),
    makeRecord('RUN-L1-PM', null),
    makeRecord('RUN-L2-AM', 'B16'),
    makeRecord('RUN-L2-PM', null),
  ];

  const recordsByNodeId: Record<string, ParsedConfluenceRecord> = {};
  for (const r of records) {
    recordsByNodeId[r.nodeId] = r;
  }

  return { topology, records, recordsByNodeId };
}

describe('LotLens Algorithmic Engine — Tri-state Propagation', () => {
  it('propagates baseline FasoMangue Bobo-Dioulasso (12 000 btl) statuses and metrics accurately', () => {
    const { topology, records } = buildBaselineScenario();
    const result = analyzeInvestigation({ topology, parsedRecords: records });

    expect(result.metrics.totalBottles).toBe(12000);
    expect(result.metrics.confirmedBottles).toBe(3000);
    expect(result.metrics.uncertainBottles).toBe(6500);
    expect(result.metrics.clearedBottles).toBe(2500);

    expect(result.metrics.confirmedPallets).toBe(1);
    expect(result.metrics.uncertainPallets).toBe(3);
    expect(result.metrics.clearedPallets).toBe(1);
    expect(result.metrics.missingEvidenceCount).toBe(2);
    expect(result.metrics.completeRecordsCount).toBe(2);
    expect(result.metrics.totalRecordsCount).toBe(4);

    // Financial KPIs at 1.25 EUR / bottle
    expect(result.metrics.confirmedRecallCostEur).toBe(3750);
    expect(result.metrics.avoidableRecallCostEur).toBe(8125);
    expect(result.metrics.alreadySavedCostEur).toBe(3125);
    expect(result.metrics.blanketRecallCostEur).toBe(15000);

    const statusById = Object.fromEntries(
      result.palletEvaluations.map((e) => [e.node.id, e.status])
    );
    expect(statusById).toEqual({
      'PAL-01': 'CONFIRMED',
      'PAL-02': 'UNCERTAIN',
      'PAL-03': 'CLEARED',
      'PAL-04': 'UNCERTAIN',
      'PAL-05': 'UNCERTAIN',
    });
  });

  it('applies precautionary rule on mixed pallet PAL-05 when any constituent run is CONFIRMED', () => {
    const { topology, recordsByNodeId } = buildBaselineScenario();

    // RUN-L1-PM turns out to be defective B17 while RUN-L2-PM is still [MANQUANT]
    const output = propagateGraph(topology, recordsByNodeId, {
      overrides: { 'RUN-L1-PM': 'B17' },
    });

    expect(output.evaluationsById['PAL-02'].status).toBe('CONFIRMED');
    expect(output.evaluationsById['PAL-05'].status).toBe('CONFIRMED');
    expect(output.evaluationsById['PAL-04'].status).toBe('UNCERTAIN');
    expect(output.metrics.confirmedBottles).toBe(7500); // PAL-01 + PAL-02 + PAL-05
    expect(output.metrics.uncertainBottles).toBe(2000); // PAL-04
    expect(output.metrics.clearedBottles).toBe(2500); // PAL-03
  });

  it('keeps mixed pallet PAL-05 UNCERTAIN when only one of its uncertain parents is CLEARED', () => {
    const { topology, recordsByNodeId } = buildBaselineScenario();

    // RUN-L1-PM turns out to be healthy B16, but RUN-L2-PM is still [MANQUANT]
    const output = propagateGraph(topology, recordsByNodeId, {
      overrides: { 'RUN-L1-PM': 'B16' },
    });

    expect(output.evaluationsById['PAL-02'].status).toBe('CLEARED');
    expect(output.evaluationsById['PAL-05'].status).toBe('UNCERTAIN');
    expect(output.metrics.confirmedBottles).toBe(3000);
    expect(output.metrics.uncertainBottles).toBe(4000); // PAL-04 + PAL-05
    expect(output.metrics.clearedBottles).toBe(5000); // PAL-03 + PAL-02
  });

  it('clears mixed pallet PAL-05 once ALL constituent production runs are proven non-defective', () => {
    const { topology, records } = buildBaselineScenario();
    const resolvedRecords = records.map((r) =>
      r.nodeId === 'RUN-L1-PM' || r.nodeId === 'RUN-L2-PM' ? makeRecord(r.nodeId, 'B16') : r
    );

    const result = analyzeInvestigation({ topology, parsedRecords: resolvedRecords });

    expect(result.metrics.missingEvidenceCount).toBe(0);
    expect(result.rankedEvidence).toHaveLength(0);
    expect(result.metrics.confirmedBottles).toBe(3000);
    expect(result.metrics.uncertainBottles).toBe(0);
    expect(result.metrics.clearedBottles).toBe(9000);
    expect(result.metrics.alreadySavedCostEur).toBe(11250);
    expect(
      result.palletEvaluations.find((p) => p.node.id === 'PAL-05')?.status
    ).toBe('CLEARED');
  });
});

describe('LotLens VOI Ranker & Counterfactual Simulator', () => {
  it('ranks EV-L1-PM ahead of EV-L2-PM with exact urgency-weighted VOI scores', () => {
    const { topology, recordsByNodeId } = buildBaselineScenario();
    const ranked = rankMissingEvidence(topology, recordsByNodeId);

    expect(ranked).toHaveLength(2);
    expect(ranked[0].rank).toBe(1);
    expect(ranked[0].evidenceId).toBe('EV-L1-PM');
    expect(ranked[0].nodeId).toBe('RUN-L1-PM');
    expect(ranked[0].maxUrgency).toBe('CRITICAL');
    expect(ranked[0].touchesMixedPallet).toBe(true);
    // Expected resolved: 0.5 * (2500 + 2000) + 0.5 * 2500 = 3500
    expect(ranked[0].expectedResolvedBottles).toBe(3500);
    // VOI: 0.5 * (2500*2.0 + 2000*1.6) + 0.5 * (2500*2.0) = 0.5 * 8200 + 0.5 * 5000 = 6600
    expect(ranked[0].voiScore).toBe(6600);

    expect(ranked[1].rank).toBe(2);
    expect(ranked[1].evidenceId).toBe('EV-L2-PM');
    expect(ranked[1].nodeId).toBe('RUN-L2-PM');
    // Expected resolved: 0.5 * (2000 + 2000) + 0.5 * 2000 = 3000
    expect(ranked[1].expectedResolvedBottles).toBe(3000);
    // VOI: 0.5 * (2000*1.1 + 2000*1.6) + 0.5 * (2000*1.1) = 0.5 * 5400 + 0.5 * 2200 = 3800
    expect(ranked[1].voiScore).toBe(3800);
  });

  it('dynamically updates remaining proof VOI in counterfactual simulation (B16 vs B17)', () => {
    const { topology, recordsByNodeId } = buildBaselineScenario();

    // Case 1: Simulate EV-L1-PM = B16 -> PAL-02 clears, PAL-05 now depends ONLY on EV-L2-PM!
    const simB16 = simulateSingleResolution(topology, recordsByNodeId, 'EV-L1-PM', 'B16');
    expect(simB16.outcomeKind).toBe('CLEARED');
    expect(simB16.deltaClearedBottles).toBe(2500);
    expect(simB16.avoidedRecallCostDeltaEur).toBe(3125);
    expect(simB16.palletTransitions.map((p) => `${p.code}:${p.newStatus}`)).toEqual([
      'PAL-02:CLEARED',
    ]);
    // Now EV-L2-PM resolves BOTH PAL-04 (2000 * 1.1 = 2200) and PAL-05 (2000 * 1.6 = 3200) in BOTH branches -> VOI = 5400!
    expect(simB16.nextRankedEvidence).toHaveLength(1);
    expect(simB16.nextRankedEvidence[0].evidenceId).toBe('EV-L2-PM');
    expect(simB16.nextRankedEvidence[0].voiScore).toBe(5400);
    expect(simB16.nextRankedEvidence[0].expectedResolvedBottles).toBe(4000);

    // Case 2: Simulate EV-L1-PM = B17 -> PAL-02 and PAL-05 immediately confirm!
    const simB17 = simulateSingleResolution(topology, recordsByNodeId, 'EV-L1-PM', 'B17');
    expect(simB17.outcomeKind).toBe('DEFECTIVE');
    expect(simB17.deltaConfirmedBottles).toBe(4500);
    expect(simB17.resolvedBottles).toBe(4500);
    // Remaining EV-L2-PM now only resolves PAL-04 (2000 * 1.1 = 2200) because PAL-05 is already CONFIRMED!
    expect(simB17.nextRankedEvidence).toHaveLength(1);
    expect(simB17.nextRankedEvidence[0].evidenceId).toBe('EV-L2-PM');
    expect(simB17.nextRankedEvidence[0].voiScore).toBe(2200);
    expect(simB17.nextRankedEvidence[0].expectedResolvedBottles).toBe(2000);
  });

  it('uses urgency weighting to prioritize equal-volume runs feeding imminent shipments', () => {
    const customTopology: IncidentTopology = {
      schemaVersion: 1,
      incidentIssueKey: 'QUAL-99',
      incidentTitle: 'Urgency tie test',
      factoryName: 'Test Factory',
      productName: 'Juice',
      supplierName: 'Supplier',
      defectiveLotCode: 'B17',
      clearedLotCodes: ['B16'],
      unitRecallCostEur: 1.0,
      currency: 'EUR',
      confluenceSpaceId: 'space-1',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      verificationTasks: {},
      nodes: [
        {
          id: 'RUN-A',
          code: 'RUN-A',
          label: 'Run A',
          kind: 'PRODUCTION_RUN',
          quantity: 2000,
          unit: 'bouteilles',
          expectedFieldKey: 'Lot bouchons',
          candidateInputLots: ['B17', 'B16'],
          priorDefectProbability: 0.5,
        },
        {
          id: 'RUN-B',
          code: 'RUN-B',
          label: 'Run B',
          kind: 'PRODUCTION_RUN',
          quantity: 2000,
          unit: 'bouteilles',
          expectedFieldKey: 'Lot bouchons',
          candidateInputLots: ['B17', 'B16'],
          priorDefectProbability: 0.5,
        },
        {
          id: 'PAL-SLOW',
          code: 'PAL-SLOW',
          label: 'Pallet Slow',
          kind: 'FINISHED_PALLET',
          quantity: 2000,
          unit: 'bouteilles',
          urgency: 'LOW',
        },
        {
          id: 'PAL-URGENT',
          code: 'PAL-URGENT',
          label: 'Pallet Urgent',
          kind: 'FINISHED_PALLET',
          quantity: 2000,
          unit: 'bouteilles',
          urgency: 'CRITICAL',
        },
      ],
      edges: [
        { id: 'e1', from: 'RUN-A', to: 'PAL-SLOW', quantity: 2000, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },
        { id: 'e2', from: 'RUN-B', to: 'PAL-URGENT', quantity: 2000, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },
      ],
    };

    const records = {
      'RUN-A': makeRecord('RUN-A', null),
      'RUN-B': makeRecord('RUN-B', null),
    };

    const ranked = rankMissingEvidence(customTopology, records);
    expect(ranked[0].nodeId).toBe('RUN-B');
    expect(ranked[0].voiScore).toBe(4000); // 2000 * 2.0
    expect(ranked[1].nodeId).toBe('RUN-A');
    expect(ranked[1].voiScore).toBe(2000); // 2000 * 1.0
  });
});

describe('Confluence Storage Format Parser & Edge Cases', () => {
  it('parses all 4 generated FasoMangue Confluence XHTML pages accurately', () => {
    for (const bp of FASOMANGUE_RUN_BLUEPRINTS) {
      const html = buildProductionLogStorageHtml(bp, 'QUAL-17');
      const parsed = parseProductionRecordHtml(html, 'Lot bouchons');

      if (bp.isComplete) {
        expect(parsed.isMissing).toBe(false);
        expect(parsed.parseStatus).toBe('PARSED_OK');
        expect(parsed.resolvedLotCode).toBe(bp.capLotValue);
      } else {
        expect(parsed.isMissing).toBe(true);
        expect(parsed.parseStatus).toBe('MISSING_VALUE');
        expect(parsed.resolvedLotCode).toBeNull();
      }
      expect(parsed.operatorMention).toContain(bp.operatorName);
    }
  });

  it('handles diverse human edits in Confluence Cloud (Status macros, plain text, entities, prefixes)', () => {
    const editedTable =
      '<table><tbody><tr><td><p><strong>Lot bouchons</strong></p></td><td><p>Lot&nbsp;B16 (vérifié atelier)</p></td></tr></tbody></table>';
    expect(parseProductionRecordHtml(editedTable).resolvedLotCode).toBe('B16');

    const statusMacroHtml =
      '<table><tbody><tr><td>Lot bouchons</td><td><ac:structured-macro ac:name="status"><ac:parameter ac:name="title">B17</ac:parameter></ac:structured-macro></td></tr></tbody></table>';
    expect(parseProductionRecordHtml(statusMacroHtml).resolvedLotCode).toBe('B17');

    const plainTextEdit = '<p>Lot bouchons : B16</p><p>Opérateur : Moussa Traoré</p>';
    const plainParsed = parseProductionRecordHtml(plainTextEdit);
    expect(plainParsed.resolvedLotCode).toBe('B16');
    expect(plainParsed.operatorMention).toBe('Moussa Traoré');

    const stillMissing = '<table><tbody><tr><td>Lot bouchons</td><td>TBD</td></tr></tbody></table>';
    expect(parseProductionRecordHtml(stillMissing).isMissing).toBe(true);

    const missingFieldHtml = '<p>Page vide sans champs qualité</p>';
    expect(parseProductionRecordHtml(missingFieldHtml).parseStatus).toBe('PARSE_ERROR');

    expect(extractLotCodeFromFieldValue('[MANQUANT] - vérifier cahier')).toBeNull();
    expect(normalizeLotCode('  b17  ')).toBe('B17');
    expect(deriveEvidenceId('RUN-L1-PM')).toBe('EV-L1-PM');
  });

  it('detects cycles and invalid edges safely instead of looping infinitely', () => {
    const { topology } = buildBaselineScenario();
    const cyclicTopology: IncidentTopology = {
      ...topology,
      edges: [
        ...topology.edges,
        {
          id: 'E-CYCLE',
          from: 'PAL-01',
          to: 'RUN-L1-AM',
          quantity: 100,
          relation: 'PACKAGING_OUTPUT',
          isTraceabilityCritical: true,
        },
      ],
    };

    expect(() => topologicalSortDag(cyclicTopology)).toThrow(/Cycle detected/i);

    const brokenEdgeTopology: IncidentTopology = {
      ...topology,
      edges: [
        ...topology.edges,
        {
          id: 'E-BROKEN',
          from: 'RUN-L1-AM',
          to: 'NON-EXISTENT',
          quantity: 100,
          relation: 'PACKAGING_OUTPUT',
          isTraceabilityCritical: true,
        },
      ],
    };

    expect(() => topologicalSortDag(brokenEdgeTopology)).toThrow(/missing node/i);
  });

  it('treats unreachable Confluence pages and orphan pallets safely as UNCERTAIN', () => {
    const { topology, records } = buildBaselineScenario();
    const withOrphan: IncidentTopology = {
      ...topology,
      nodes: [
        ...topology.nodes,
        {
          id: 'PAL-ORPHAN',
          code: 'PAL-ORPHAN',
          label: 'Palette sans source amont',
          kind: 'FINISHED_PALLET',
          quantity: 500,
          unit: 'bouteilles',
          urgency: 'MEDIUM',
        },
      ],
    };

    const withErrorRecords = records.map((r) =>
      r.nodeId === 'RUN-L2-AM'
        ? makeRecord('RUN-L2-AM', null, {
            parseStatus: 'PAGE_UNREACHABLE',
            parseWarning: 'HTTP 403',
          })
        : r
    );

    const res = analyzeInvestigation({
      topology: withOrphan,
      parsedRecords: withErrorRecords,
      recordReadErrors: [{ nodeId: 'RUN-L2-AM', pageId: 'page-RUN-L2-AM', message: 'HTTP 403' }],
    });

    expect(
      res.palletEvaluations.find((p) => p.node.id === 'PAL-ORPHAN')?.status
    ).toBe('UNCERTAIN');
    expect(
      res.palletEvaluations.find((p) => p.node.id === 'PAL-03')?.status
    ).toBe('UNCERTAIN');
    expect(res.recordReadErrors).toHaveLength(1);
  });
});

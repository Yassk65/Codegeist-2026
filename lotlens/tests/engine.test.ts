import { describe, expect, it } from 'vitest';
import { analyzeInvestigation } from '../src/engine/analyzer';
import {
  deriveEvidenceId,
  propagateGraph,
  topologicalSortDag,
} from '../src/engine/propagator';
import { normalizeLotCode, readLotText } from '../src/engine/lotEvidence';
import { rankMissingEvidence, simulateSingleResolution } from '../src/engine/voiRanker';
import {
  applyVerifiedLotToStorageHtml,
  buildOfficialAuditReportHtml,
  parseProductionRecordHtml,
} from '../src/services/confluenceService';
import {
  buildCsvManifestTopology,
  parseBatchManifestCsv,
  SAMPLE_PHARMA_CSV,
} from '../src/engine/csvManifest';
import {
  extractSiteOrigin,
  normalizeJiraIssueUrl,
} from '../src/services/jiraService';
import {
  buildLinkedPagesTopology,
  buildProductionLogStorageHtml,
  buildSunPeakTopology,
  SUNPEAK_RUN_BLUEPRINTS,
} from '../src/services/demoSeeder';
import { fmtNum, fmtUsd, safeNumber } from '../src/frontend/utils/format';
import { IncidentTopology, ParsedConfluenceRecord } from '../src/types/graph';

function makeRecord(
  nodeId: string,
  lotCode: string | null,
  overrides: Partial<ParsedConfluenceRecord> = {}
): ParsedConfluenceRecord {
  return {
    nodeId,
    pageId: `page-${nodeId}`,
    pageTitle: `Production Log ${nodeId}`,
    pageUrl: `https://example.atlassian.net/wiki/spaces/QUAL/pages/${nodeId}`,
    versionNumber: 1,
    rawFields: { 'Cap Lot': lotCode ?? '[MISSING]' },
    resolvedLotCode: lotCode,
    isMissing: lotCode === null,
    parseStatus: lotCode === null ? 'MISSING_VALUE' : 'PARSED_OK',
    ...overrides,
  };
}

function buildBaselineScenario(unitRecallCostUsd = 1.25) {
  const topology = buildSunPeakTopology({
    incidentIssueKey: 'QUAL-17',
    confluenceSpaceId: 'space-1',
    confluenceSpaceKey: 'QUAL',
    confluenceSpaceName: 'SunPeak Quality Ops',
    unitRecallCostUsd,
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

describe('LotLens Algorithmic Engine — Tri-State DAG Propagation', () => {
  it('propagates baseline SunPeak Beverages Plant #04 (12,000 btl) statuses and USD metrics accurately', () => {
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

    // USD financial KPIs at $1.25 / bottle
    expect(result.unitRecallCostUsd).toBe(1.25);
    expect(result.metrics.confirmedRecallCostUsd).toBe(3750);
    expect(result.metrics.avoidableRecallCostUsd).toBe(8125);
    expect(result.metrics.alreadySavedCostUsd).toBe(3125);
    expect(result.metrics.blanketRecallCostUsd).toBe(15000);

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

    const output = propagateGraph(topology, recordsByNodeId, {
      overrides: { 'RUN-L1-PM': 'B17' },
    });

    expect(output.evaluationsById['PAL-02'].status).toBe('CONFIRMED');
    expect(output.evaluationsById['PAL-05'].status).toBe('CONFIRMED');
    expect(output.evaluationsById['PAL-04'].status).toBe('UNCERTAIN');
    expect(output.metrics.confirmedBottles).toBe(7500);
    expect(output.metrics.uncertainBottles).toBe(2000);
    expect(output.metrics.clearedBottles).toBe(2500);
  });

  it('keeps mixed pallet PAL-05 UNCERTAIN when only one of its uncertain parents is CLEARED', () => {
    const { topology, recordsByNodeId } = buildBaselineScenario();

    const output = propagateGraph(topology, recordsByNodeId, {
      overrides: { 'RUN-L1-PM': 'B16' },
    });

    expect(output.evaluationsById['PAL-02'].status).toBe('CLEARED');
    expect(output.evaluationsById['PAL-05'].status).toBe('UNCERTAIN');
    expect(output.metrics.confirmedBottles).toBe(3000);
    expect(output.metrics.uncertainBottles).toBe(4000);
    expect(output.metrics.clearedBottles).toBe(5000);
  });

  it('clears mixed pallet PAL-05 once ALL constituent production runs are proven clean', () => {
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
    expect(result.metrics.alreadySavedCostUsd).toBe(11250);
    expect(
      result.palletEvaluations.find((p) => p.node.id === 'PAL-05')?.status
    ).toBe('CLEARED');
  });

  it('recalculates USD recall exposure dynamically when unit recall cost changes', () => {
    const { topology, records } = buildBaselineScenario(2.5);
    const result = analyzeInvestigation({ topology, parsedRecords: records });

    expect(result.metrics.blanketRecallCostUsd).toBe(30000);
    expect(result.metrics.confirmedRecallCostUsd).toBe(7500);
    expect(result.metrics.avoidableRecallCostUsd).toBe(16250);
    expect(result.metrics.alreadySavedCostUsd).toBe(6250);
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
    // VOI: 0.5 * (2500*2.0 + 2000*1.6) + 0.5 * (2500*2.0) = 6600
    expect(ranked[0].voiScore).toBe(6600);

    expect(ranked[1].rank).toBe(2);
    expect(ranked[1].evidenceId).toBe('EV-L2-PM');
    expect(ranked[1].nodeId).toBe('RUN-L2-PM');
    // Expected resolved: 0.5 * (2000 + 2000) + 0.5 * 2000 = 3000
    expect(ranked[1].expectedResolvedBottles).toBe(3000);
    // VOI: 0.5 * (2000*1.1 + 2000*1.6) + 0.5 * (2000*1.1) = 3800
    expect(ranked[1].voiScore).toBe(3800);
  });

  it('dynamically updates remaining proof VOI in counterfactual simulation (B16 vs B17)', () => {
    const { topology, recordsByNodeId } = buildBaselineScenario();

    const simB16 = simulateSingleResolution(topology, recordsByNodeId, 'EV-L1-PM', 'B16');
    expect(simB16.outcomeKind).toBe('CLEARED');
    expect(simB16.deltaClearedBottles).toBe(2500);
    expect(simB16.avoidedRecallCostDeltaUsd).toBe(3125);
    expect(simB16.palletTransitions.map((p) => `${p.code}:${p.newStatus}`)).toEqual([
      'PAL-02:CLEARED',
    ]);
    expect(simB16.nextRankedEvidence).toHaveLength(1);
    expect(simB16.nextRankedEvidence[0].evidenceId).toBe('EV-L2-PM');
    expect(simB16.nextRankedEvidence[0].voiScore).toBe(5400);
    expect(simB16.nextRankedEvidence[0].expectedResolvedBottles).toBe(4000);

    const simB17 = simulateSingleResolution(topology, recordsByNodeId, 'EV-L1-PM', 'B17');
    expect(simB17.outcomeKind).toBe('DEFECTIVE');
    expect(simB17.deltaConfirmedBottles).toBe(4500);
    expect(simB17.resolvedBottles).toBe(4500);
    expect(simB17.nextRankedEvidence).toHaveLength(1);
    expect(simB17.nextRankedEvidence[0].evidenceId).toBe('EV-L2-PM');
    expect(simB17.nextRankedEvidence[0].voiScore).toBe(2200);
    expect(simB17.nextRankedEvidence[0].expectedResolvedBottles).toBe(2000);
  });

  it('prioritizes equal-volume runs feeding imminent CRITICAL shipments via urgency weighting', () => {
    const customTopology: IncidentTopology = {
      schemaVersion: 2,
      incidentIssueKey: 'QUAL-99',
      incidentTitle: 'Urgency tie-breaker test',
      factoryName: 'Test Facility',
      productName: 'Beverage 1L',
      supplierName: 'Supplier Inc.',
      defectiveLotCode: 'B17',
      clearedLotCodes: ['B16'],
      unitRecallCostUsd: 1.0,
      currency: 'USD',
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
          unit: 'bottles',
          expectedFieldKey: 'Cap Lot',
          candidateInputLots: ['B17', 'B16'],
          priorDefectProbability: 0.5,
        },
        {
          id: 'RUN-B',
          code: 'RUN-B',
          label: 'Run B',
          kind: 'PRODUCTION_RUN',
          quantity: 2000,
          unit: 'bottles',
          expectedFieldKey: 'Cap Lot',
          candidateInputLots: ['B17', 'B16'],
          priorDefectProbability: 0.5,
        },
        {
          id: 'PAL-SLOW',
          code: 'PAL-SLOW',
          label: 'Pallet Slow',
          kind: 'FINISHED_PALLET',
          quantity: 2000,
          unit: 'bottles',
          urgency: 'LOW',
        },
        {
          id: 'PAL-URGENT',
          code: 'PAL-URGENT',
          label: 'Pallet Urgent',
          kind: 'FINISHED_PALLET',
          quantity: 2000,
          unit: 'bottles',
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
    expect(ranked[0].voiScore).toBe(4000);
    expect(ranked[1].nodeId).toBe('RUN-A');
    expect(ranked[1].voiScore).toBe(2000);
  });

  it('builds a valid custom DAG with a mixed pallet from arbitrary linked Confluence pages', () => {
    const custom = buildLinkedPagesTopology({
      incidentIssueKey: 'PHARMA-42',
      incidentTitle: 'Sterile Vial Seal Defect S42',
      factoryName: 'NordicBio Pharma — Plant #02',
      productName: 'Sterile Saline Vial 50mL',
      supplierName: 'VialSeal Medical Ltd.',
      defectiveLotCode: 'S42',
      cleanLotCode: 'S41',
      fieldKey: 'Seal Lot',
      unitRecallCostUsd: 3.5,
      confluenceSpaceId: 'space-pharma',
      linkedPages: [
        { id: '101', title: 'Shift A Vial Log', url: 'https://example.atlassian.net/wiki/101' },
        { id: '102', title: 'Shift B Vial Log', url: 'https://example.atlassian.net/wiki/102' },
        { id: '103', title: 'Shift C Vial Log', url: 'https://example.atlassian.net/wiki/103' },
      ],
    });

    const records: ParsedConfluenceRecord[] = [
      makeRecord('RUN-01', null),
      makeRecord('RUN-02', 'S41'),
      makeRecord('RUN-03', 'S42'),
    ];

    const result = analyzeInvestigation({ topology: custom, parsedRecords: records });
    expect(result.isCustom).toBe(true);
    expect(result.metrics.totalBottles).toBe(9000); // 3 runs * 3000
    expect(result.palletEvaluations.some((p) => p.node.isMixedPallet)).toBe(true);
    // Mixed pallet PAL-04 touches RUN-03 (S42 -> CONFIRMED), so PAL-04 must immediately confirm!
    expect(result.palletEvaluations.find((p) => p.node.isMixedPallet)?.status).toBe('CONFIRMED');
    expect(result.rankedEvidence).toHaveLength(1);
    expect(result.rankedEvidence[0].nodeId).toBe('RUN-01');
  });
});

describe('Confluence Storage Format Parser & Safety Edge Cases', () => {
  it('parses all 4 generated SunPeak Confluence XHTML logs accurately', () => {
    for (const bp of SUNPEAK_RUN_BLUEPRINTS) {
      const html = buildProductionLogStorageHtml(bp, 'QUAL-17');
      const parsed = parseProductionRecordHtml(html, 'Cap Lot');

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

  it('handles diverse human edits in Confluence Cloud (Status macros, custom fields, plain text, entities)', () => {
    const editedTable =
      '<table><tbody><tr><td><p><strong>Cap Lot</strong></p></td><td><p>Lot&nbsp;B16 (verified on floor)</p></td></tr></tbody></table>';
    expect(parseProductionRecordHtml(editedTable, 'Cap Lot').resolvedLotCode).toBe('B16');

    const statusMacroHtml =
      '<table><tbody><tr><td>Seal Lot</td><td><ac:structured-macro ac:name="status"><ac:parameter ac:name="title">S42</ac:parameter></ac:structured-macro></td></tr></tbody></table>';
    expect(parseProductionRecordHtml(statusMacroHtml, 'Seal Lot').resolvedLotCode).toBe('S42');

    const plainTextEdit = '<p>Cap Lot: B16</p><p>Operator: Elena Rostova</p>';
    const plainParsed = parseProductionRecordHtml(plainTextEdit, 'Cap Lot');
    expect(plainParsed.resolvedLotCode).toBe('B16');
    expect(plainParsed.operatorMention).toBe('Elena Rostova');

    const stillMissing = '<table><tbody><tr><td>Cap Lot</td><td>TBD</td></tr></tbody></table>';
    expect(parseProductionRecordHtml(stillMissing, 'Cap Lot').isMissing).toBe(true);

    const missingFieldHtml = '<p>Empty page with no traceability fields</p>';
    expect(parseProductionRecordHtml(missingFieldHtml, 'Cap Lot').parseStatus).toBe('PARSE_ERROR');

    expect(readLotText('[MISSING] - check floor binder')).toEqual({ kind: 'MISSING' });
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
          label: 'Pallet with no upstream edges',
          kind: 'FINISHED_PALLET',
          quantity: 500,
          unit: 'bottles',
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

  it('migrates legacy v1 KVS topologies (unitRecallCostEur, missing decisions) without NaN or null crashes', () => {
    const { topology, records } = buildBaselineScenario();
    // Simulate a persisted v1 topology where unitRecallCostEur existed instead of unitRecallCostUsd
    const legacyTopology = {
      ...topology,
      schemaVersion: 1,
      unitRecallCostUsd: undefined,
      unitRecallCostEur: 1.25,
      decisions: undefined,
    } as unknown as IncidentTopology;

    const result = analyzeInvestigation({ topology: legacyTopology, parsedRecords: records });

    expect(Number.isFinite(result.metrics.confirmedRecallCostUsd)).toBe(true);
    expect(Number.isFinite(result.metrics.avoidableRecallCostUsd)).toBe(true);
    expect(Number.isFinite(result.metrics.alreadySavedCostUsd)).toBe(true);
    expect(Number.isFinite(result.metrics.blanketRecallCostUsd)).toBe(true);
    expect(result.unitRecallCostUsd).toBe(1.25);
    expect(result.metrics.confirmedRecallCostUsd).toBe(3750);
    expect(result.metrics.blanketRecallCostUsd).toBe(15000);
    expect(result.decisions).toEqual([]);

    for (const ev of result.rankedEvidence) {
      expect(Number.isFinite(ev.maxAvoidableRecallCostUsd)).toBe(true);
      for (const br of ev.branches) {
        expect(Number.isFinite(br.avoidedRecallCostUsd)).toBe(true);
      }
    }

    // Null-safe UI formatters never throw on null/undefined/NaN
    expect(safeNumber(null, 1.25)).toBe(1.25);
    expect(fmtNum(null)).toBe('0');
    expect(fmtNum(undefined)).toBe('0');
    expect(fmtNum(Number.NaN)).toBe('0');
    expect(fmtUsd(null)).toBe('$0');
    expect(fmtUsd(8125)).toBe('$8,125');
  });
});

describe('Hybrid Product Workflows — ERP/MES CSV Import, Confluence Write-Back & Audit Report', () => {
  it('parses ERP/MES batch genealogy CSV with automatic mixed-pallet detection and runs full VOI', () => {
    const manifest = parseBatchManifestCsv(SAMPLE_PHARMA_CSV);
    expect(manifest.runs).toHaveLength(4);
    expect(manifest.pallets).toHaveLength(5);
    expect(manifest.mixedPalletCount).toBe(1);
    expect(manifest.missingRunsCount).toBe(2);
    expect(manifest.totalUnits).toBe(9000);

    const mixed = manifest.pallets.find((p) => p.palletCode === 'PAL-105');
    expect(mixed?.isMixedPallet).toBe(true);
    expect(mixed?.totalQuantity).toBe(1500);
    expect(mixed?.sourceRuns).toEqual(['RUN-A2', 'RUN-B1', 'RUN-B2']);

    const topology = buildCsvManifestTopology({
      manifest,
      incidentIssueKey: 'PHARMA-77',
      incidentTitle: 'NordicBio Seal Defect S42',
      factoryName: 'NordicBio Pharma — Plant #02',
      productName: 'Sterile Saline Vial 50mL',
      supplierName: 'VialSeal Medical Ltd.',
      defectiveLotCode: 'S42',
      cleanLotCode: 'S41',
      fieldKey: 'Seal Lot',
      unitRecallCostUsd: 3.5,
      confluenceSpaceId: 'space-pharma',
      pagesByRunCode: {},
    });

    const parsedRecords: ParsedConfluenceRecord[] = manifest.runs.map((r) =>
      makeRecord(r.runCode, r.isComplete ? r.lotValue : null)
    );

    const analysis = analyzeInvestigation({ topology, parsedRecords });
    expect(analysis.metrics.totalBottles).toBe(9000);
    expect(analysis.metrics.confirmedBottles).toBe(1800);
    expect(analysis.metrics.clearedBottles).toBe(2000);
    expect(analysis.metrics.uncertainBottles).toBe(5200);
    expect(analysis.metrics.blanketRecallCostUsd).toBe(31500);
    expect(analysis.rankedEvidence[0].nodeId).toBe('RUN-A2'); // CRITICAL Frankfurt airfreight + mixed PAL-105
  });

  it('supports semicolon-delimited CSV and rejects malformed quantities cleanly', () => {
    const semiCsv = 'run;pallet;quantity;destination;urgency;lot_value;operator\nR1;P1;500;Dock A;CRITICAL;B17;Alice';
    const parsed = parseBatchManifestCsv(semiCsv);
    expect(parsed.totalUnits).toBe(500);
    expect(parsed.runs[0].lotValue).toBe('B17');

    expect(() => parseBatchManifestCsv('run,pallet,quantity\nR1,P1,-10')).toThrow(/invalid positive quantity/i);
    expect(() => parseBatchManifestCsv('')).toThrow(/empty/i);
  });

  it('writes verified lot code back into Confluence XHTML cleanly and re-parses as PARSED_OK', () => {
    const missingBlueprint = SUNPEAK_RUN_BLUEPRINTS.find((b) => b.nodeId === 'RUN-L1-PM')!;
    const originalHtml = buildProductionLogStorageHtml(missingBlueprint, 'QUAL-17');
    expect(parseProductionRecordHtml(originalHtml, 'Cap Lot').isMissing).toBe(true);

    const updatedHtml = applyVerifiedLotToStorageHtml({
      storageHtml: originalHtml,
      fieldKey: 'Cap Lot',
      verifiedLotCode: 'B16',
      verifiedByName: 'Elena Rostova',
      verificationNote: 'Verified on Line 1 floor binder',
      verifiedAtIso: '2026-12-22T18:30:00Z',
    });

    const reParsed = parseProductionRecordHtml(updatedHtml, 'Cap Lot');
    expect(reParsed.isMissing).toBe(false);
    expect(reParsed.parseStatus).toBe('PARSED_OK');
    expect(reParsed.resolvedLotCode).toBe('B16');
    expect(updatedHtml).toContain('LotLens Shop-Floor Verification Recorded');
    expect(updatedHtml).toContain('Elena Rostova');

    // Also handles free-form Confluence pages without a pre-existing table
    const freeFormUpdated = applyVerifiedLotToStorageHtml({
      storageHtml: '<p>Shift handoff notes only.</p>',
      fieldKey: 'Seal Lot',
      verifiedLotCode: 'S41',
      verifiedByName: 'QA Lead',
    });
    expect(parseProductionRecordHtml(freeFormUpdated, 'Seal Lot').resolvedLotCode).toBe('S41');
  });

  it('builds a compliance-ready Confluence Recall & Quarantine Audit Dossier HTML', () => {
    const { topology, records } = buildBaselineScenario();
    const analysis = analyzeInvestigation({ topology, parsedRecords: records });
    const html = buildOfficialAuditReportHtml({
      investigation: analysis,
      publishedByName: 'Quality Director',
      publishedAtIso: '2026-12-22T18:45:00Z',
    });

    expect(html).toContain('LotLens Official Traceability');
    expect(html).toContain('QUAL-17');
    expect(html).toContain('QUARANTINE &amp; RECALL IMMEDIATELY');
    expect(html).toContain('HOLD PENDING LOG VERIFICATION');
    expect(html).toContain('CLEARED — SAFE TO SHIP');
    expect(html).toContain('PAL-05');
    expect(html).toContain('(Mixed Pallet)');
    expect(html).toContain('$15,000');
  });

  it('never leaks api.atlassian.com in Jira URLs and decodes named HTML entities like &mdash;', () => {
    expect(extractSiteOrigin('https://api.atlassian.com/ex/jira/123/rest/api/3/myself')).toBeUndefined();
    expect(extractSiteOrigin('https://lotlens.atlassian.net/wiki')).toBe('https://lotlens.atlassian.net');

    // Automatically heals previously saved broken api.atlassian.com links
    expect(
      normalizeJiraIssueUrl(
        'KAN-10',
        'https://api.atlassian.com/browse/KAN-10',
        'https://lotlens.atlassian.net'
      )
    ).toBe('https://lotlens.atlassian.net/browse/KAN-10');

    // Decodes &mdash; / &ndash; / hex entities cleanly in Confluence operator fields
    const htmlWithMdash =
      '<table><tbody><tr><td>Cap Lot</td><td>[MISSING]</td></tr><tr><td>Operator / Shift Lead</td><td>Elena Rostova &mdash; Line 1 Afternoon Shift Lead</td></tr></tbody></table>';
    const parsed = parseProductionRecordHtml(htmlWithMdash, 'Cap Lot');
    expect(parsed.operatorMention).toBe('Elena Rostova — Line 1 Afternoon Shift Lead');
  });
});

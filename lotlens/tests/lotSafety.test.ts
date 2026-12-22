import { describe, expect, it } from 'vitest';
import { analyzeInvestigation } from '../src/engine/analyzer';
import { buildCsvManifestTopology, parseBatchManifestCsv } from '../src/engine/csvManifest';
import { parseLotCodeList, readLotText } from '../src/engine/lotEvidence';
import { simulateSingleResolution } from '../src/engine/voiRanker';
import {
  applyVerifiedLotToStorageHtml,
  buildOfficialAuditReportHtml,
  parseProductionRecordHtml,
} from '../src/services/confluenceService';
import { buildProductionLogStorageHtml, SUNPEAK_RUN_BLUEPRINTS } from '../src/services/demoSeeder';
import { ParsedConfluenceRecord } from '../src/types/graph';

/** One run (R1) feeding one pallet (P1); B17 is defective and B16 is certified clean. */
function buildTopology(options: { csv?: string; defect?: string; clean?: string } = {}) {
  return buildCsvManifestTopology({
    manifest: parseBatchManifestCsv(options.csv ?? 'R1,P1,100,Dock,LOW,[MISSING],Op'),
    incidentIssueKey: 'QUAL-1',
    incidentTitle: 'Test',
    factoryName: 'Plant',
    productName: 'Product',
    supplierName: 'Supplier',
    defectiveLotCode: options.defect ?? 'B17',
    cleanLotCode: options.clean ?? 'B16',
    fieldKey: 'Cap Lot',
    unitRecallCostUsd: 1,
    confluenceSpaceId: 'space-1',
    pagesByRunCode: {},
  });
}

function toRecord(html: string): ParsedConfluenceRecord {
  return {
    nodeId: 'R1',
    pageId: '1',
    pageTitle: 'Log',
    pageUrl: '',
    versionNumber: 1,
    ...parseProductionRecordHtml(html, 'Cap Lot'),
  };
}

function analyzeHtml(html: string, options: Parameters<typeof buildTopology>[0] = {}) {
  return analyzeInvestigation({
    topology: buildTopology(options),
    parsedRecords: [toRecord(html)],
  });
}

const row = (value: string, key = 'Cap Lot') => `<tr><td>${key}</td><td>${value}</td></tr>`;
const page = (...rows: string[]) => `<table><tbody>${rows.join('')}</tbody></table>`;

describe('Lot safety — only a certified clean lot may clear a pallet', () => {
  it.each(['B16', 'b16', 'Lot B16', 'Batch: B16', 'B16 (verified)', 'Lot&nbsp;B16 (verified on floor)'])(
    'clears the pallet for "%s"',
    (value) => {
      expect(analyzeHtml(page(row(value))).palletEvaluations[0].status).toBe('CLEARED');
    }
  );

  it.each(['B17', 'Lot B17', 'B-17', 'B 17', 'b_17', 'B17 (verified)'])(
    'confirms contamination for "%s"',
    (value) => {
      expect(analyzeHtml(page(row(value))).palletEvaluations[0].status).toBe('CONFIRMED');
    }
  );

  it.each([
    '',
    '-',
    '&mdash;',
    '&ndash;',
    '--',
    '...',
    '?',
    '[MISSING]',
    'not recorded',
    'see supervisor',
    'to be confirmed',
    'illegible',
    'B18',
    'B-16',
    'B16 / B17',
    'B16/B17',
    'B16&ndash;B17',
    'B16 &amp; 17',
    'B16 then B17 after 14:00',
    'B16?',
    'not B16',
    'B16 (not verified)',
    'B16 (verified, then B18)',
    '<p>B16</p><p>B17</p>',
  ])('keeps the pallet on hold and asks for proof for "%s"', (value) => {
    const result = analyzeHtml(page(row(value)));
    expect(result.palletEvaluations[0].status).toBe('UNCERTAIN');
    expect(result.metrics.clearedBottles).toBe(0);
    // The run must stay in the ranked list, otherwise nobody is told to verify it
    expect(result.rankedEvidence.map((e) => e.nodeId)).toEqual(['R1']);
  });

  it('holds the run when the page contradicts itself, wherever the second lot is written', () => {
    const contradictions = [
      page(row('B17'), row('B16')),
      page(row('B16'), row('[MISSING]')),
      page(row('B16', 'Lot Code'), row('B17', 'Supplier Lot')),
      `${page(row('B16'))}<p>Cap Lot: B17</p>`,
    ];
    for (const html of contradictions) {
      expect(analyzeHtml(html).palletEvaluations[0].status).toBe('UNCERTAIN');
    }
    // A repeated value or a leftover placeholder outside the table is not a contradiction
    expect(analyzeHtml(page(row('B16'), row('B16'))).palletEvaluations[0].status).toBe('CLEARED');
    expect(
      analyzeHtml(`<p>Cap Lot: TBD</p>${page(row('B16'))}`).palletEvaluations[0].status
    ).toBe('CLEARED');
  });

  it('explains why a recorded value was not accepted, on the card and in the audit report', () => {
    const unknown = analyzeHtml(page(row('B18')));
    expect(unknown.runEvaluations[0].reasons[0]).toContain('not on the certified clean list (B16)');
    expect(unknown.rankedEvidence[0].recommendationReason).toContain('B18');

    const unclear = analyzeHtml(page(row('B16 / B17')));
    expect(unclear.runEvaluations[0].resolvedLotCode).toBeNull();
    expect(unclear.runEvaluations[0].reasons[0]).toContain('"B16 / B17"');
    const report = buildOfficialAuditReportHtml({ investigation: unclear, publishedByName: 'QA' });
    expect(report).toContain('[UNCLEAR]');
    expect(report).not.toContain('SAFE TO SHIP');
  });

  it('supports lot codes with unusual characters and several certified clean lots', () => {
    const options = { defect: '2024/118', clean: 'S41, 2024/117; s40' };
    expect(parseLotCodeList(options.clean)).toEqual(['S41', '2024/117', 'S40']);
    const statusOf = (value: string) =>
      analyzeHtml(page(row(value)), options).palletEvaluations[0].status;
    expect(statusOf('2024/118')).toBe('CONFIRMED');
    expect(statusOf('2024 118')).toBe('CONFIRMED');
    expect(statusOf('Lot 2024/117')).toBe('CLEARED');
    expect(statusOf('S40')).toBe('CLEARED');
    expect(statusOf('S42')).toBe('UNCERTAIN');
  });

  it('does not promise savings when simulating a lot nobody certified', () => {
    const topology = buildTopology();
    const sim = simulateSingleResolution(topology, {}, 'R1', 'B18');
    expect(sim.outcomeKind).toBe('UNRESOLVED');
    expect(sim.deltaClearedBottles).toBe(0);
    expect(sim.summaryText).toContain('nothing is cleared');
    expect(simulateSingleResolution(topology, {}, 'R1', 'B16').outcomeKind).toBe('CLEARED');
    expect(simulateSingleResolution(topology, {}, 'R1', 'B-17').outcomeKind).toBe('DEFECTIVE');
  });

  it('writes a verified lot to the configured row, never to another component', () => {
    const html = applyVerifiedLotToStorageHtml({
      storageHtml: page(row('X-99', 'Supplier Lot'), row('[MISSING]')),
      fieldKey: 'Cap Lot',
      verifiedLotCode: 'B16',
      verifiedByName: 'QA',
    });
    expect(html).toContain('<td>Supplier Lot</td><td>X-99</td>');
    expect(html).toContain('<td>Cap Lot</td><td><code>B16</code></td>');
  });

  it('reads the configured label first and ignores the lots of other components', () => {
    const statusOf = (html: string) => analyzeHtml(html).palletEvaluations[0].status;
    expect(statusOf(page(row('X-99', 'Supplier Lot'), row('B16')))).toBe('CLEARED');
    expect(statusOf(page(row('B16', 'Supplier Lot'), row('[MISSING]')))).toBe('UNCERTAIN');
    expect(statusOf(page(row('B16', 'Supplier Lot')))).toBe('CLEARED');
  });

  it.each([
    ['an unclear value', page(row('B16 / B17'))],
    ['two contradicting rows', page(row('B17'), row('B16'))],
    ['a single alias row', page(row('[MISSING]', 'Supplier Lot'))],
    ['several alias rows', page(row('X-99', 'Supplier Lot'), row('Y-12', 'Lot Code'))],
    ['a placeholder line', '<p>Cap Lot: [MISSING]</p>'],
    ['no lot field at all', '<p>Shift notes</p>'],
  ])('releases the run once a verified lot is recorded on a page with %s', (_label, html) => {
    expect(analyzeHtml(html).palletEvaluations[0].status).toBe('UNCERTAIN');
    const verify = (verifiedLotCode: string) =>
      analyzeHtml(
        applyVerifiedLotToStorageHtml({
          storageHtml: html,
          fieldKey: 'Cap Lot',
          verifiedLotCode,
          verifiedByName: 'QA',
        })
      ).palletEvaluations[0].status;
    expect(verify('B16')).toBe('CLEARED');
    expect(verify('B17')).toBe('CONFIRMED');
  });
});

describe('CSV import — conflicting lots for one run', () => {
  const lotOf = (csv: string) => parseBatchManifestCsv(csv).runs[0];

  it.each([
    ['R1,P1,100,X,LOW,B16,Op\nR1,P2,100,X,LOW,B17,Op', 'B16 / B17'],
    ['R1,P1,100,X,LOW,B17,Op\nR1,P2,100,X,LOW,B16,Op', 'B17 / B16'],
    ['R1,P1,100,X,LOW,B16,Op\nR1,P2,100,X,LOW,[MISSING],Op', 'B16 / [MISSING]'],
  ])('keeps every value visible instead of trusting the first row', (csv, expected) => {
    const run = lotOf(csv);
    expect(run.lotValue).toBe(expected);
    expect(run.isComplete).toBe(false);
    expect(run.isLotUnclear).toBe(true);

    // End to end: the Confluence log generated from this run must hold both pallets
    const html = buildProductionLogStorageHtml(
      { ...SUNPEAK_RUN_BLUEPRINTS[0], capLotValue: run.lotValue, isComplete: false },
      'QUAL-1'
    );
    const result = analyzeHtml(html, { csv });
    expect(result.palletEvaluations.map((p) => p.status)).toEqual(['UNCERTAIN', 'UNCERTAIN']);
  });

  it('accepts agreeing rows, and empty cells after the lot was given once', () => {
    expect(lotOf('R1,P1,100,X,LOW,B16,Op\nR1,P2,100,X,LOW,b16,Op')).toMatchObject({
      lotValue: 'B16',
      isComplete: true,
      isLotUnclear: false,
    });
    expect(lotOf('R1,P1,100,X,LOW,B16,Op\nR1,P2,100,X,LOW,,Op').lotValue).toBe('B16');
    expect(lotOf('R1,P1,100,X,LOW,,Op')).toMatchObject({
      lotValue: '[MISSING]',
      isComplete: false,
      isLotUnclear: false,
    });
  });

  it('reads one field without guessing', () => {
    expect(readLotText('EL-904')).toEqual({ kind: 'CODE', code: 'EL-904' });
    expect(readLotText('B16 then B17')).toEqual({ kind: 'UNCLEAR', text: 'B16 THEN B17' });
  });
});

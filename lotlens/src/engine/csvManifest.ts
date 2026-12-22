import {
  GraphEdge,
  GraphNode,
  IncidentTopology,
  URGENCY_PRIORITY,
  UrgencyLevel,
} from '../types/graph';
import {
  buildLotReference,
  classifyLot,
  combineLotReadings,
  LotReading,
  parseLotCodeList,
  readLotText,
} from './lotEvidence';

export interface CsvManifestRow {
  runCode: string;
  palletCode: string;
  quantity: number;
  destination: string;
  urgency: UrgencyLevel;
  lotValue: string;
  operatorName: string;
  confluencePageId?: string;
}

export interface ParsedCsvRunSummary {
  runCode: string;
  totalQuantity: number;
  lotValue: string;
  isComplete: boolean;
  /** True when the rows of this run disagree or do not name exactly one lot. */
  isLotUnclear: boolean;
  operatorName: string;
  confluencePageId?: string;
  targetPallets: Array<{ palletCode: string; quantity: number }>;
}

export interface ParsedCsvPalletSummary {
  palletCode: string;
  totalQuantity: number;
  destination: string;
  urgency: UrgencyLevel;
  sourceRuns: string[];
  isMixedPallet: boolean;
}

export interface ParsedBatchManifest {
  rows: CsvManifestRow[];
  runs: ParsedCsvRunSummary[];
  pallets: ParsedCsvPalletSummary[];
  totalUnits: number;
  mixedPalletCount: number;
  missingRunsCount: number;
}

const MAX_MANIFEST_ROWS = 30;
const MAX_UNIQUE_RUNS = 10;

function sanitizeCode(raw: string, fallbackPrefix: string, index: number): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return cleaned || `${fallbackPrefix}-${index + 1}`;
}

function describeLotReading(reading: LotReading): string {
  switch (reading.kind) {
    case 'CODE':
      return reading.code;
    case 'UNCLEAR':
      return reading.text;
    default:
      return '[MISSING]';
  }
}

function parseUrgency(raw: string | undefined): UrgencyLevel {
  const norm = (raw ?? '').trim().toUpperCase();
  if (norm === 'CRITICAL' || norm === 'CRIT' || norm === 'URGENT' || norm === 'P1') {
    return 'CRITICAL';
  }
  if (norm === 'HIGH' || norm === 'P2') {
    return 'HIGH';
  }
  if (norm === 'LOW' || norm === 'P4') {
    return 'LOW';
  }
  return 'MEDIUM';
}

function splitDelimitedLine(line: string, delimiter: ',' | ';' | '\t'): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectDelimiter(sampleLine: string): ',' | ';' | '\t' {
  const counts = {
    ',': (sampleLine.match(/,/g) ?? []).length,
    ';': (sampleLine.match(/;/g) ?? []).length,
    '\t': (sampleLine.match(/\t/g) ?? []).length,
  };
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) {
    return ';';
  }
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) {
    return '\t';
  }
  return ',';
}

function looksLikeHeaderRow(cells: string[]): boolean {
  if (cells.length < 3) {
    return false;
  }
  const joined = cells.slice(0, 4).join(' ').toLowerCase();
  const thirdCellIsNum = Number.isFinite(Number.parseFloat(cells[2].replace(/[, ]/g, '')));
  return !thirdCellIsNum && /(run|shift|batch|line|pallet|qty|quantity|bottles|units)/.test(joined);
}

/**
 * Parses an ERP/MES batch genealogy CSV export (SAP, Odoo, Ignition, Excel) into validated
 * production runs, finished pallets, mixed-pallet convergence links, and total volume.
 *
 * Expected columns:
 *   run, pallet, quantity, destination, urgency, lot_value, operator[, confluence_page_id]
 */
export function parseBatchManifestCsv(csvText: string): ParsedBatchManifest {
  const rawLines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (rawLines.length === 0) {
    throw new Error(
      'CSV manifest is empty. Provide at least one row: run,pallet,quantity,destination,urgency,lot_value,operator'
    );
  }

  const delimiter = detectDelimiter(rawLines[0]);
  const firstCells = splitDelimitedLine(rawLines[0], delimiter);
  const startIdx = looksLikeHeaderRow(firstCells) ? 1 : 0;

  const dataLines = rawLines.slice(startIdx);
  if (dataLines.length === 0) {
    throw new Error('CSV manifest only contained a header row. Add at least one production row.');
  }
  if (dataLines.length > MAX_MANIFEST_ROWS) {
    throw new Error(
      `CSV manifest has ${dataLines.length} rows (maximum supported per investigation is ${MAX_MANIFEST_ROWS}).`
    );
  }

  const rows: CsvManifestRow[] = [];
  const lotReadingsByRun = new Map<string, LotReading[]>();
  for (let i = 0; i < dataLines.length; i++) {
    const cells = splitDelimitedLine(dataLines[i], delimiter);
    if (cells.length < 3) {
      throw new Error(
        `CSV line ${startIdx + i + 1} needs at least 3 columns (run, pallet, quantity): "${dataLines[i].slice(0, 80)}"`
      );
    }

    const runCode = sanitizeCode(cells[0], 'RUN', i);
    const palletCode = sanitizeCode(cells[1], 'PAL', i);
    const qtyRaw = cells[2].replace(/[ ,]/g, '');
    const quantity = Math.round(Number.parseFloat(qtyRaw));

    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error(
        `CSV line ${startIdx + i + 1} has an invalid positive quantity "${cells[2]}" for ${runCode} -> ${palletCode}.`
      );
    }

    const destination = cells[3]?.trim() || 'Regional Distribution Hub';
    const urgency = parseUrgency(cells[4]);
    const rawLot = cells[5]?.trim() ?? '';
    const lotReading = readLotText(rawLot);
    const lotValue = describeLotReading(lotReading);
    // ERP exports often fill the lot on the first row of a run only, so an empty cell says
    // nothing. An explicit marker such as "[MISSING]" does count as evidence of a gap.
    if (rawLot) {
      lotReadingsByRun.set(runCode, [...(lotReadingsByRun.get(runCode) ?? []), lotReading]);
    }
    const operatorName = cells[6]?.trim() || `${runCode} Shift Lead`;
    const confluencePageId = cells[7]?.trim() || undefined;

    rows.push({
      runCode,
      palletCode,
      quantity,
      destination,
      urgency,
      lotValue,
      operatorName,
      confluencePageId,
    });
  }

  const runMap = new Map<string, ParsedCsvRunSummary>();
  const palletMap = new Map<string, ParsedCsvPalletSummary>();

  for (const row of rows) {
    let run = runMap.get(row.runCode);
    if (!run) {
      // All rows of a run must agree on the lot. If they do not, keep every value visible
      // ("B16 / B17") so the run stays on hold instead of trusting whichever row came first.
      const lotReading = combineLotReadings(lotReadingsByRun.get(row.runCode) ?? []);
      run = {
        runCode: row.runCode,
        totalQuantity: 0,
        lotValue: describeLotReading(lotReading),
        isComplete: lotReading.kind === 'CODE',
        isLotUnclear: lotReading.kind === 'UNCLEAR',
        operatorName: row.operatorName,
        confluencePageId: row.confluencePageId,
        targetPallets: [],
      };
      runMap.set(row.runCode, run);
    } else if (!run.confluencePageId && row.confluencePageId) {
      run.confluencePageId = row.confluencePageId;
    }

    run.totalQuantity += row.quantity;
    const existingTarget = run.targetPallets.find((t) => t.palletCode === row.palletCode);
    if (existingTarget) {
      existingTarget.quantity += row.quantity;
    } else {
      run.targetPallets.push({ palletCode: row.palletCode, quantity: row.quantity });
    }

    let pallet = palletMap.get(row.palletCode);
    if (!pallet) {
      pallet = {
        palletCode: row.palletCode,
        totalQuantity: 0,
        destination: row.destination,
        urgency: row.urgency,
        sourceRuns: [],
        isMixedPallet: false,
      };
      palletMap.set(row.palletCode, pallet);
    } else if (URGENCY_PRIORITY[row.urgency] > URGENCY_PRIORITY[pallet.urgency]) {
      pallet.urgency = row.urgency;
      if (row.destination) {
        pallet.destination = row.destination;
      }
    }

    pallet.totalQuantity += row.quantity;
    if (!pallet.sourceRuns.includes(row.runCode)) {
      pallet.sourceRuns.push(row.runCode);
    }
    pallet.isMixedPallet = pallet.sourceRuns.length > 1;
  }

  const runs = Array.from(runMap.values());
  const pallets = Array.from(palletMap.values());

  if (runs.length > MAX_UNIQUE_RUNS) {
    throw new Error(
      `CSV manifest contains ${runs.length} unique production runs (maximum supported is ${MAX_UNIQUE_RUNS} runs per investigation).`
    );
  }

  const totalUnits = pallets.reduce((sum, p) => sum + p.totalQuantity, 0);
  const mixedPalletCount = pallets.filter((p) => p.isMixedPallet).length;
  const missingRunsCount = runs.filter((r) => !r.isComplete).length;

  return {
    rows,
    runs,
    pallets,
    totalUnits,
    mixedPalletCount,
    missingRunsCount,
  };
}

function dispatchHoursForUrgency(urgency: UrgencyLevel): number {
  switch (urgency) {
    case 'CRITICAL':
      return 4;
    case 'HIGH':
      return 8;
    case 'MEDIUM':
      return 48;
    default:
      return 96;
  }
}

/**
 * Converts a parsed ERP/MES CSV batch manifest + linked Confluence pages into an executable
 * LotLens DAG IncidentTopology ready for tri-state propagation and VOI ranking.
 */
export function buildCsvManifestTopology(params: {
  manifest: ParsedBatchManifest;
  incidentIssueKey: string;
  incidentIssueId?: string;
  incidentTitle: string;
  factoryName: string;
  productName: string;
  supplierName: string;
  defectiveLotCode: string;
  /** One certified clean lot, or several separated by commas. */
  cleanLotCode: string;
  fieldKey: string;
  unitRecallCostUsd: number;
  confluenceSpaceId: string;
  confluenceSpaceKey?: string;
  confluenceSpaceName?: string;
  pagesByRunCode: Record<string, { pageId: string; title: string; url: string }>;
}): IncidentTopology {
  const now = new Date().toISOString();
  const defectCode = params.defectiveLotCode.trim().toUpperCase();
  const cleanCodes = parseLotCodeList(params.cleanLotCode);
  const lotReference = buildLotReference(defectCode, cleanCodes);
  const fieldKey = params.fieldKey.trim() || 'Cap Lot';

  const rawNodes: GraphNode[] = [
    {
      id: `RAW-${defectCode}`,
      code: defectCode,
      label: `${params.supplierName} — Lot ${defectCode} (Flagged Defective)`,
      kind: 'RAW_LOT',
      quantity: Math.round(params.manifest.totalUnits * 0.5),
      unit: 'units',
      isDefectSource: true,
    },
    ...cleanCodes.map((cleanCode): GraphNode => ({
      id: `RAW-${cleanCode}`,
      code: cleanCode,
      label: `${params.supplierName} — Lot ${cleanCode} (Certified Clean)`,
      kind: 'RAW_LOT',
      quantity: params.manifest.totalUnits,
      unit: 'units',
      isClearedSource: true,
    })),
  ];

  const runNodes: GraphNode[] = params.manifest.runs.map((run, idx) => {
    const linked = params.pagesByRunCode[run.runCode];
    const verdict = classifyLot(run.lotValue, lotReference);
    const priorProb = verdict === 'DEFECTIVE' ? 1.0 : verdict === 'CLEAN' ? 0.0 : 0.5;

    return {
      id: run.runCode,
      code: run.runCode,
      label: `${run.runCode} — Shift #${idx + 1} (${run.operatorName})`,
      kind: 'PRODUCTION_RUN',
      quantity: run.totalQuantity,
      unit: 'bottles',
      line: `Production Run ${run.runCode}`,
      shift: `Shift #${idx + 1}`,
      confluencePageId: linked?.pageId ?? run.confluencePageId,
      confluencePageTitle: linked?.title ?? `Production Log ${run.runCode}`,
      confluencePageUrl: linked?.url,
      expectedFieldKey: fieldKey,
      candidateInputLots: [defectCode, ...cleanCodes.slice(0, 1)],
      priorDefectProbability: priorProb,
      ownerHint: {
        role: 'Shift Production Lead',
        department: params.factoryName,
        fallbackName: run.operatorName,
      },
    };
  });

  const palletNodes: GraphNode[] = params.manifest.pallets.map((pallet) => ({
    id: pallet.palletCode,
    code: pallet.palletCode,
    label: `${pallet.isMixedPallet ? 'Mixed Pallet' : 'Pallet'} ${pallet.palletCode} — ${pallet.destination}`,
    kind: 'FINISHED_PALLET',
    quantity: pallet.totalQuantity,
    unit: 'bottles',
    destination: pallet.destination,
    urgency: pallet.urgency,
    dispatchWindowHours: dispatchHoursForUrgency(pallet.urgency),
    isMixedPallet: pallet.isMixedPallet,
  }));

  const edges: GraphEdge[] = [];
  for (const run of params.manifest.runs) {
    for (const target of run.targetPallets) {
      edges.push({
        id: `E-${run.runCode}-${target.palletCode}`,
        from: run.runCode,
        to: target.palletCode,
        quantity: target.quantity,
        relation: 'PACKAGING_OUTPUT',
        isTraceabilityCritical: true,
      });
    }
  }

  return {
    schemaVersion: 2,
    incidentIssueKey: params.incidentIssueKey,
    incidentIssueId: params.incidentIssueId,
    incidentTitle: params.incidentTitle,
    factoryName: params.factoryName,
    productName: params.productName,
    supplierName: params.supplierName,
    defectiveLotCode: defectCode,
    clearedLotCodes: cleanCodes,
    unitRecallCostUsd: params.unitRecallCostUsd,
    currency: 'USD',
    confluenceSpaceId: params.confluenceSpaceId,
    confluenceSpaceKey: params.confluenceSpaceKey,
    confluenceSpaceName: params.confluenceSpaceName,
    isCustom: true,
    nodes: [...rawNodes, ...runNodes, ...palletNodes],
    edges,
    createdAt: now,
    updatedAt: now,
    verificationTasks: {},
    decisions: [],
  };
}

export const SAMPLE_PHARMA_CSV = [
  'run,pallet,quantity,destination,urgency,lot_value,operator',
  'RUN-A1,PAL-101,1800,Copenhagen Hospital Hub (<4h),CRITICAL,S42,Freja Lindqvist',
  'RUN-A2,PAL-102,2200,Frankfurt Cold Airfreight (<4h),CRITICAL,[MISSING],Lukas Weber',
  'RUN-A2,PAL-105,600,Nordic Export Consolidation (<8h),HIGH,[MISSING],Lukas Weber',
  'RUN-B1,PAL-103,2000,Stockholm Central Depot,LOW,S41,Astrid Holm',
  'RUN-B1,PAL-105,400,Nordic Export Consolidation (<8h),HIGH,S41,Astrid Holm',
  'RUN-B2,PAL-104,1500,Oslo Clinic Buffer (48h),MEDIUM,[MISSING],Mikkel Sorensen',
  'RUN-B2,PAL-105,500,Nordic Export Consolidation (<8h),HIGH,[MISSING],Mikkel Sorensen',
].join('\n');

import {
  CustomInvestigationInput,
  GraphEdge,
  GraphNode,
  IncidentTopology,
  SeedDemoInput,
  SeedDemoResult,
} from '../types/graph';
import {
  buildCsvManifestTopology,
  parseBatchManifestCsv,
} from '../engine/csvManifest';
import { buildLotReference, classifyLot, parseLotCodeList } from '../engine/lotEvidence';
import {
  createConfluencePage,
  listConfluencePagesInSpace,
  listConfluenceSpaces,
} from './confluenceService';
import {
  createDemoIncidentIssue,
  extractSiteOrigin,
  getJiraIssue,
  listJiraProjects,
  normalizeJiraIssueUrl,
  resolveSiteBaseUrl,
} from './jiraService';
import { saveIncidentTopology } from './storageService';

export interface DemoProductionLogBlueprint {
  nodeId: string;
  code: string;
  titleSuffix: string;
  line: string;
  shift: string;
  quantity: number;
  capLotValue: string;
  isComplete: boolean;
  operatorName: string;
  operatorRole: string;
  notes: string;
  priorDefectProbability: number;
}

export const SUNPEAK_RUN_BLUEPRINTS: DemoProductionLogBlueprint[] = [
  {
    nodeId: 'RUN-L1-AM',
    code: 'RUN-L1-AM',
    titleSuffix: 'Bottling Log — RUN-L1-AM (Line 1 Morning Shift)',
    line: 'Line 1 (High-Speed Bottler A)',
    shift: 'Morning Shift (06:00 - 10:00)',
    quantity: 3000,
    capLotValue: 'B17',
    isComplete: true,
    operatorName: 'Marcus Vance',
    operatorRole: 'Line 1 Morning Shift Lead',
    notes: 'Hopper loaded with ApexCap carton B17 at 06:10. Torque seal checks passed nominal spec.',
    priorDefectProbability: 1.0,
  },
  {
    nodeId: 'RUN-L1-PM',
    code: 'RUN-L1-PM',
    titleSuffix: 'Bottling Log — RUN-L1-PM (Line 1 Afternoon Shift)',
    line: 'Line 1 (High-Speed Bottler A)',
    shift: 'Afternoon Shift (10:00 - 14:00)',
    quantity: 3000,
    capLotValue: '[MISSING]',
    isComplete: false,
    operatorName: 'Elena Rostova',
    operatorRole: 'Line 1 Afternoon Shift Lead',
    notes:
      'Cap hopper refilled at 11:40 during changeover between B17 and B16, but carton barcode was not transcribed into Confluence. Verify Line 1 clipboard log (candidates: B16 or B17).',
    priorDefectProbability: 0.5,
  },
  {
    nodeId: 'RUN-L2-AM',
    code: 'RUN-L2-AM',
    titleSuffix: 'Bottling Log — RUN-L2-AM (Line 2 Morning Shift)',
    line: 'Line 2 (High-Speed Bottler B)',
    shift: 'Morning Shift (06:00 - 10:00)',
    quantity: 3000,
    capLotValue: 'B16',
    isComplete: true,
    operatorName: 'David Chen',
    operatorRole: 'Line 2 Morning Shift Lead',
    notes: 'Exclusive use of certified clean bottle cap lot B16 throughout the morning run.',
    priorDefectProbability: 0.0,
  },
  {
    nodeId: 'RUN-L2-PM',
    code: 'RUN-L2-PM',
    titleSuffix: 'Bottling Log — RUN-L2-PM (Line 2 Afternoon Shift)',
    line: 'Line 2 (High-Speed Bottler B)',
    shift: 'Afternoon Shift (10:00 - 14:00)',
    quantity: 3000,
    capLotValue: '[MISSING]',
    isComplete: false,
    operatorName: 'Priya Patel',
    operatorRole: 'Line 2 QA Packaging Technician',
    notes:
      'End-of-shift verification sheet left at packaging station. Cap lot replenishment unrecorded (candidates: B16 or B17).',
    priorDefectProbability: 0.5,
  },
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates clean, human-editable Confluence Storage Format XHTML for a production log.
 * Users can replace "[MISSING]" with "B16" or "B17" directly in Confluence and click "Re-analyze".
 */
export function buildProductionLogStorageHtml(
  blueprint: DemoProductionLogBlueprint,
  incidentIssueKey: string,
  options?: {
    factoryName?: string;
    productName?: string;
    fieldKey?: string;
    cleanLotCode?: string;
    defectiveLotCode?: string;
  }
): string {
  const factoryName = options?.factoryName ?? 'SunPeak Beverages — Plant #04 (Austin, TX)';
  const productName = options?.productName ?? 'Organic Mango & Citrus Juice 1L';
  const fieldKey = options?.fieldKey ?? 'Cap Lot';
  const cleanCode = options?.cleanLotCode ?? 'B16';
  const defectCode = options?.defectiveLotCode ?? 'B17';

  const statusBanner = blueprint.isComplete
    ? `<ac:structured-macro ac:name="info"><ac:rich-text-body><p><strong>Complete Production Log</strong> — Tracked by LotLens for Jira incident <code>${escapeXml(incidentIssueKey)}</code>.</p></ac:rich-text-body></ac:structured-macro>`
    : `<ac:structured-macro ac:name="warning"><ac:rich-text-body><p><strong>Missing Proof Flagged by LotLens</strong> — Replace <code>${escapeXml(blueprint.capLotValue)}</code> in the <strong>${escapeXml(fieldKey)}</strong> row below with the verified plant lot code (e.g., <code>${escapeXml(cleanCode)}</code> or <code>${escapeXml(defectCode)}</code>), publish this page, then click <strong>Re-analyze</strong> in LotLens.</p></ac:rich-text-body></ac:structured-macro>`;

  return [
    statusBanner,
    `<h2>Production Shift Log — ${escapeXml(factoryName)}</h2>`,
    `<p><strong>Linked Quality Incident:</strong> ${escapeXml(incidentIssueKey)} | <strong>Product:</strong> ${escapeXml(productName)}</p>`,
    `<table><tbody>`,
    `<tr><th>Field</th><th>Value</th></tr>`,
    `<tr><td>Production Run Code</td><td><code>${escapeXml(blueprint.code)}</code></td></tr>`,
    `<tr><td>Production Line</td><td>${escapeXml(blueprint.line)}</td></tr>`,
    `<tr><td>Shift</td><td>${escapeXml(blueprint.shift)}</td></tr>`,
    `<tr><td>Bottled Volume</td><td>${blueprint.quantity} bottles</td></tr>`,
    `<tr><td>Base Ingredient Lot</td><td><code>M09</code></td></tr>`,
    `<tr><td><strong>${escapeXml(fieldKey)}</strong></td><td><code>${escapeXml(blueprint.capLotValue)}</code></td></tr>`,
    `<tr><td>Operator / Shift Lead</td><td>${escapeXml(blueprint.operatorName)} — ${escapeXml(blueprint.operatorRole)}</td></tr>`,
    `<tr><td>Floor Notes</td><td>${escapeXml(blueprint.notes)}</td></tr>`,
    `</tbody></table>`,
  ].join('');
}

/**
 * Pure topology factory for the flagship international scenario:
 * SunPeak Beverages — Plant #04 (Austin, TX) (12,000 bottles, 4 bottling runs,
 * 5 finished pallets including mixed pallet PAL-05).
 */
export function buildSunPeakTopology(params: {
  incidentIssueKey: string;
  incidentIssueId?: string;
  incidentTitle?: string;
  factoryName?: string;
  productName?: string;
  supplierName?: string;
  defectiveLotCode?: string;
  cleanLotCode?: string;
  fieldKey?: string;
  unitRecallCostUsd?: number;
  isCustom?: boolean;
  confluenceSpaceId: string;
  confluenceSpaceKey?: string;
  confluenceSpaceName?: string;
  pagesByNodeId?: Record<
    string,
    { pageId: string; title: string; url: string }
  >;
}): IncidentTopology {
  const now = new Date().toISOString();
  const pages = params.pagesByNodeId ?? {};
  const defectCode = (params.defectiveLotCode ?? 'B17').trim().toUpperCase();
  const cleanCodes = parseLotCodeList(params.cleanLotCode ?? 'B16');
  const fieldKey = params.fieldKey?.trim() || 'Cap Lot';
  const factoryName = params.factoryName?.trim() || 'SunPeak Beverages — Plant #04 (Austin, TX)';
  const productName = params.productName?.trim() || 'Organic Mango & Citrus Juice 1L';
  const supplierName = params.supplierName?.trim() || 'ApexCap Packaging Inc.';
  const unitCost = params.unitRecallCostUsd ?? 1.25;

  const rawNodes: GraphNode[] = [
    {
      id: `CAP-${defectCode}`,
      code: defectCode,
      label: `${supplierName} — Lot ${defectCode} (Seal Defect Reported)`,
      kind: 'RAW_LOT',
      quantity: 6000,
      unit: 'caps',
      isDefectSource: true,
    },
    ...cleanCodes.map((cleanCode): GraphNode => ({
      id: `CAP-${cleanCode}`,
      code: cleanCode,
      label: `${supplierName} — Lot ${cleanCode} (Certified Clean)`,
      kind: 'RAW_LOT',
      quantity: 12000,
      unit: 'caps',
      isClearedSource: true,
    })),
    {
      id: 'BASE-M09',
      code: 'M09',
      label: 'Organic Fruit Concentrate — Lot M09 (Certified Clean)',
      kind: 'RAW_LOT',
      quantity: 12000,
      unit: 'liters',
      isClearedSource: true,
    },
  ];

  const runNodes: GraphNode[] = SUNPEAK_RUN_BLUEPRINTS.map((bp) => ({
    id: bp.nodeId,
    code: bp.code,
    label: `${bp.line} — ${bp.shift}`,
    kind: 'PRODUCTION_RUN',
    quantity: bp.quantity,
    unit: 'bottles',
    line: bp.line,
    shift: bp.shift,
    confluencePageId: pages[bp.nodeId]?.pageId,
    confluencePageTitle: pages[bp.nodeId]?.title ?? bp.titleSuffix,
    confluencePageUrl: pages[bp.nodeId]?.url,
    expectedFieldKey: fieldKey,
    candidateInputLots: [defectCode, ...cleanCodes.slice(0, 1)],
    priorDefectProbability: bp.priorDefectProbability,
    ownerHint: {
      role: bp.operatorRole,
      department: 'Bottling Operations',
      fallbackName: bp.operatorName,
    },
  }));

  const palletNodes: GraphNode[] = [
    {
      id: 'PAL-01',
      code: 'PAL-01',
      label: 'Pallet PAL-01 — Chicago Retail Hub',
      kind: 'FINISHED_PALLET',
      quantity: 3000,
      unit: 'bottles',
      destination: 'Chicago Retail Hub (Freight departs in 36h)',
      urgency: 'HIGH',
      dispatchWindowHours: 36,
      isMixedPallet: false,
    },
    {
      id: 'PAL-02',
      code: 'PAL-02',
      label: 'Pallet PAL-02 — Miami Grocery Express',
      kind: 'FINISHED_PALLET',
      quantity: 2500,
      unit: 'bottles',
      destination: 'Miami Grocery Express (Imminent dispatch < 4h)',
      urgency: 'CRITICAL',
      dispatchWindowHours: 4,
      isMixedPallet: false,
    },
    {
      id: 'PAL-03',
      code: 'PAL-03',
      label: 'Pallet PAL-03 — Dallas Regional Warehouse',
      kind: 'FINISHED_PALLET',
      quantity: 2500,
      unit: 'bottles',
      destination: 'Dallas Regional Warehouse (Cold storage)',
      urgency: 'LOW',
      dispatchWindowHours: 96,
      isMixedPallet: false,
    },
    {
      id: 'PAL-04',
      code: 'PAL-04',
      label: 'Pallet PAL-04 — Denver Buffer Stock',
      kind: 'FINISHED_PALLET',
      quantity: 2000,
      unit: 'bottles',
      destination: 'Denver Cold Chain (Buffer hold 72h)',
      urgency: 'MEDIUM',
      dispatchWindowHours: 72,
      isMixedPallet: false,
    },
    {
      id: 'PAL-05',
      code: 'PAL-05',
      label: 'Mixed Pallet PAL-05 — Atlanta Export Port',
      kind: 'FINISHED_PALLET',
      quantity: 2000,
      unit: 'bottles',
      destination: 'Atlanta Export Port — Container loading < 8h (Mixed 3-run pallet)',
      urgency: 'HIGH',
      dispatchWindowHours: 8,
      isMixedPallet: true,
    },
  ];

  // Exact bottle conservation across all 5 pallets: 3000 + 2500 + 2500 + 2000 + 2000 = 12,000 bottles
  const edges: GraphEdge[] = [
    { id: 'E-M09-L1AM', from: 'BASE-M09', to: 'RUN-L1-AM', quantity: 3000, relation: 'COMPONENT_INPUT', isTraceabilityCritical: false },
    { id: 'E-M09-L1PM', from: 'BASE-M09', to: 'RUN-L1-PM', quantity: 3000, relation: 'COMPONENT_INPUT', isTraceabilityCritical: false },
    { id: 'E-M09-L2AM', from: 'BASE-M09', to: 'RUN-L2-AM', quantity: 3000, relation: 'COMPONENT_INPUT', isTraceabilityCritical: false },
    { id: 'E-M09-L2PM', from: 'BASE-M09', to: 'RUN-L2-PM', quantity: 3000, relation: 'COMPONENT_INPUT', isTraceabilityCritical: false },

    { id: 'E-L1AM-PAL01', from: 'RUN-L1-AM', to: 'PAL-01', quantity: 3000, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },

    { id: 'E-L1PM-PAL02', from: 'RUN-L1-PM', to: 'PAL-02', quantity: 2500, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },
    { id: 'E-L1PM-PAL05', from: 'RUN-L1-PM', to: 'PAL-05', quantity: 500, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },

    { id: 'E-L2AM-PAL03', from: 'RUN-L2-AM', to: 'PAL-03', quantity: 2500, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },
    { id: 'E-L2AM-PAL05', from: 'RUN-L2-AM', to: 'PAL-05', quantity: 500, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },

    { id: 'E-L2PM-PAL04', from: 'RUN-L2-PM', to: 'PAL-04', quantity: 2000, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },
    { id: 'E-L2PM-PAL05', from: 'RUN-L2-PM', to: 'PAL-05', quantity: 1000, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },
  ];

  return {
    schemaVersion: 2,
    incidentIssueKey: params.incidentIssueKey,
    incidentIssueId: params.incidentIssueId,
    incidentTitle:
      params.incidentTitle ??
      `[${factoryName}] Supplier Defect Alert — ${fieldKey} ${defectCode} (12,000 bottles)`,
    factoryName,
    productName,
    supplierName,
    defectiveLotCode: defectCode,
    clearedLotCodes: cleanCodes,
    unitRecallCostUsd: unitCost,
    currency: 'USD',
    confluenceSpaceId: params.confluenceSpaceId,
    confluenceSpaceKey: params.confluenceSpaceKey,
    confluenceSpaceName: params.confluenceSpaceName,
    isCustom: params.isCustom,
    nodes: [...rawNodes, ...runNodes, ...palletNodes],
    edges,
    createdAt: now,
    updatedAt: now,
    verificationTasks: {},
    decisions: [],
  };
}

/**
 * Pure topology builder for linking existing real Confluence pages chosen by the user.
 * Automatically creates a realistic DAG with dedicated pallets plus a shared mixed pallet.
 */
export function buildLinkedPagesTopology(params: {
  incidentIssueKey: string;
  incidentIssueId?: string;
  incidentTitle: string;
  factoryName: string;
  productName: string;
  supplierName: string;
  defectiveLotCode: string;
  cleanLotCode: string;
  fieldKey: string;
  unitRecallCostUsd: number;
  unitsPerRun?: number;
  confluenceSpaceId: string;
  confluenceSpaceKey?: string;
  confluenceSpaceName?: string;
  linkedPages: Array<{ id: string; title: string; url: string }>;
}): IncidentTopology {
  const now = new Date().toISOString();
  const defectCode = params.defectiveLotCode.trim().toUpperCase();
  const cleanCodes = parseLotCodeList(params.cleanLotCode);
  const fieldKey = params.fieldKey.trim() || 'Cap Lot';
  const unitsPerRun =
    typeof params.unitsPerRun === 'number' && Number.isFinite(params.unitsPerRun) && params.unitsPerRun >= 100
      ? Math.round(params.unitsPerRun)
      : 3000;

  const rawNodes: GraphNode[] = [
    {
      id: `RAW-${defectCode}`,
      code: defectCode,
      label: `${params.supplierName} — Lot ${defectCode} (Flagged Defective)`,
      kind: 'RAW_LOT',
      quantity: Math.round(params.linkedPages.length * unitsPerRun * 0.5),
      unit: 'units',
      isDefectSource: true,
    },
    ...cleanCodes.map((cleanCode): GraphNode => ({
      id: `RAW-${cleanCode}`,
      code: cleanCode,
      label: `${params.supplierName} — Lot ${cleanCode} (Certified Clean)`,
      kind: 'RAW_LOT',
      quantity: params.linkedPages.length * unitsPerRun,
      unit: 'units',
      isClearedSource: true,
    })),
  ];

  const runNodes: GraphNode[] = params.linkedPages.map((page, index) => ({
    id: `RUN-0${index + 1}`,
    code: `RUN-0${index + 1}`,
    label: page.title,
    kind: 'PRODUCTION_RUN',
    quantity: unitsPerRun,
    unit: 'bottles',
    line: `Line ${index + 1}`,
    shift: `Batch #${index + 1}`,
    confluencePageId: page.id,
    confluencePageTitle: page.title,
    confluencePageUrl: page.url,
    expectedFieldKey: fieldKey,
    candidateInputLots: [defectCode, ...cleanCodes.slice(0, 1)],
    priorDefectProbability: 0.5,
    ownerHint: {
      role: `Line ${index + 1} Quality Lead`,
      department: params.factoryName,
      fallbackName: `Line ${index + 1} Supervisor`,
    },
  }));

  const palletNodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const urgencies: Array<{ urgency: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'; dest: string; hours: number }> = [
    { urgency: 'CRITICAL', dest: 'Express Retail Distribution (< 4h cutoff)', hours: 4 },
    { urgency: 'HIGH', dest: 'Regional Cold Hub (< 12h dispatch)', hours: 12 },
    { urgency: 'MEDIUM', dest: 'Central Warehouse (48h hold)', hours: 48 },
    { urgency: 'LOW', dest: 'Reserve Buffer Storage (96h)', hours: 96 },
  ];

  const hasMixed = runNodes.length >= 2;
  const mixedShare = hasMixed ? Math.round(unitsPerRun * 0.2) : 0;
  const directQty = unitsPerRun - mixedShare;

  runNodes.forEach((run, idx) => {
    const slot = urgencies[idx % urgencies.length];
    const palletId = `PAL-0${idx + 1}`;
    palletNodes.push({
      id: palletId,
      code: palletId,
      label: `Pallet ${palletId} — ${slot.dest.split(' (')[0]}`,
      kind: 'FINISHED_PALLET',
      quantity: directQty,
      unit: 'bottles',
      destination: slot.dest,
      urgency: slot.urgency,
      dispatchWindowHours: slot.hours,
      isMixedPallet: false,
    });
    edges.push({
      id: `E-${run.id}-${palletId}`,
      from: run.id,
      to: palletId,
      quantity: directQty,
      relation: 'PACKAGING_OUTPUT',
      isTraceabilityCritical: true,
    });
  });

  if (hasMixed) {
    const mixedId = `PAL-0${runNodes.length + 1}`;
    const mixedQty = runNodes.length * mixedShare;
    palletNodes.push({
      id: mixedId,
      code: mixedId,
      label: `Mixed Pallet ${mixedId} — Export Consolidation`,
      kind: 'FINISHED_PALLET',
      quantity: mixedQty,
      unit: 'bottles',
      destination: 'Export Consolidation Dock (Loading < 8h · Mixed Pallet)',
      urgency: 'HIGH',
      dispatchWindowHours: 8,
      isMixedPallet: true,
    });
    for (const run of runNodes) {
      edges.push({
        id: `E-${run.id}-${mixedId}`,
        from: run.id,
        to: mixedId,
        quantity: mixedShare,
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

/**
 * One-Click Demo Seeder (SunPeak Beverages — Plant #04, Lot B17):
 * Creates a real Jira incident (or attaches to current Jira issue) + 4 real Confluence v2 pages
 * (2 complete, 2 with [MISSING]) + stores the 12,000-bottle DAG topology in Forge KVS.
 */
export async function seedDemoScenario(input: SeedDemoInput = {}): Promise<SeedDemoResult> {
  const { spaces, confluenceBaseUrl } = await listConfluenceSpaces();

  if (spaces.length === 0) {
    throw new Error(
      'No accessible Confluence space found on this site. Please create or open a Confluence space and try again.'
    );
  }

  const chosenSpace =
    (input.spaceId ? spaces.find((s) => s.id === input.spaceId) : undefined) ?? spaces[0];

  const siteBaseUrl =
    (await resolveSiteBaseUrl(input.siteUrl)) ??
    extractSiteOrigin(confluenceBaseUrl);

  const factoryName = 'SunPeak Beverages — Plant #04 (Austin, TX)';
  const productName = 'Organic Mango & Citrus Juice 1L';
  const supplierName = 'ApexCap Packaging Inc.';
  const defectiveLotCode = 'B17';

  let incidentIssueKey: string;
  let incidentIssueId: string | undefined;
  let incidentIssueUrl: string;
  let incidentTitle = `[SunPeak Plant #04] Supplier Defect Alert — Cap Lot ${defectiveLotCode} (12,000 bottles)`;

  if (input.existingIssueKey) {
    const existing = await getJiraIssue(input.existingIssueKey);
    incidentIssueKey = existing.key;
    incidentIssueId = existing.id;
    incidentTitle = existing.summary || incidentTitle;
    incidentIssueUrl = normalizeJiraIssueUrl(existing.key, undefined, siteBaseUrl ?? existing.siteBaseUrl);
  } else {
    let projectKey = input.projectKey;
    if (!projectKey) {
      const projects = await listJiraProjects();
      if (projects.length === 0) {
        throw new Error(
          'No accessible Jira project found on this site to create the quality incident.'
        );
      }
      projectKey = projects[0].key;
    }

    const createdIssue = await createDemoIncidentIssue({
      projectKey,
      summary: incidentTitle,
      factoryName,
      productName,
      supplierName,
      defectiveLotCode,
      siteBaseUrl,
    });

    incidentIssueKey = createdIssue.issueKey;
    incidentIssueId = createdIssue.issueId;
    incidentIssueUrl = createdIssue.issueUrl;
  }

  const createdPages: SeedDemoResult['createdPages'] = [];
  const pagesByNodeId: Record<string, { pageId: string; title: string; url: string }> = {};

  for (const blueprint of SUNPEAK_RUN_BLUEPRINTS) {
    const pageTitle = `[LotLens ${incidentIssueKey}] ${blueprint.titleSuffix}`;
    const storageHtml = buildProductionLogStorageHtml(blueprint, incidentIssueKey);
    const created = await createConfluencePage({
      spaceId: chosenSpace.id,
      title: pageTitle,
      storageHtml,
      siteBaseUrl,
    });

    pagesByNodeId[blueprint.nodeId] = {
      pageId: created.pageId,
      title: created.title,
      url: created.url,
    };

    createdPages.push({
      nodeId: blueprint.nodeId,
      pageId: created.pageId,
      title: created.title,
      url: created.url,
      isComplete: blueprint.isComplete,
    });
  }

  const topology = buildSunPeakTopology({
    incidentIssueKey,
    incidentIssueId,
    incidentTitle,
    factoryName,
    productName,
    supplierName,
    defectiveLotCode,
    cleanLotCode: 'B16',
    fieldKey: 'Cap Lot',
    unitRecallCostUsd: 1.25,
    isCustom: false,
    confluenceSpaceId: chosenSpace.id,
    confluenceSpaceKey: chosenSpace.key,
    confluenceSpaceName: chosenSpace.name,
    pagesByNodeId,
  });

  await saveIncidentTopology(topology);

  return {
    incidentIssueKey,
    incidentIssueUrl,
    confluenceSpaceId: chosenSpace.id,
    confluenceSpaceName: chosenSpace.name,
    createdPages,
    topology,
  };
}

/**
 * Custom Quality Investigation Builder:
 * Enables judges and operations teams to create bespoke traceability investigations for ANY
 * facility, product, defective lot code, and unit recall cost — either by generating tailored
 * Confluence logs OR by linking existing real Confluence pages directly from their workspace.
 */
export async function createCustomInvestigation(
  input: CustomInvestigationInput
): Promise<SeedDemoResult> {
  const factoryName = input.factoryName.trim();
  const productName = input.productName.trim();
  const supplierName = input.supplierName.trim() || 'Tier-1 Component Supplier';
  const defectiveLotCode = input.defectiveLotCode.trim().toUpperCase();
  const certifiedCleanLots = parseLotCodeList(input.cleanLotCode);
  const cleanLotCode = certifiedCleanLots[0];
  const fieldKey = input.fieldKey.trim() || 'Cap Lot';
  const unitRecallCostUsd =
    Number.isFinite(input.unitRecallCostUsd) && input.unitRecallCostUsd > 0
      ? Math.round(input.unitRecallCostUsd * 100) / 100
      : 1.25;

  if (!factoryName || !productName || !defectiveLotCode || !cleanLotCode) {
    throw new Error(
      'Facility name, product name, defective lot code, and certified clean lot code are all required.'
    );
  }
  // classifyLot ignores spacing and punctuation, so "B-17" cannot be certified while B17 is defective
  const defectOnly = buildLotReference(defectiveLotCode, []);
  if (certifiedCleanLots.some((code) => classifyLot(code, defectOnly) === 'DEFECTIVE')) {
    throw new Error('Defective lot code and clean lot codes must be distinct.');
  }

  const { spaces, confluenceBaseUrl } = await listConfluenceSpaces();
  const chosenSpace = spaces.find((s) => s.id === input.spaceId) ?? spaces[0];
  if (!chosenSpace) {
    throw new Error('No accessible Confluence space found.');
  }

  const siteBaseUrl =
    (await resolveSiteBaseUrl(input.siteUrl)) ??
    extractSiteOrigin(confluenceBaseUrl);

  let incidentIssueKey: string;
  let incidentIssueId: string | undefined;
  let incidentIssueUrl: string;
  const incidentTitle = `[${factoryName}] Quality Traceability — ${fieldKey} ${defectiveLotCode} (${productName})`;

  if (input.existingIssueKey) {
    const existing = await getJiraIssue(input.existingIssueKey);
    incidentIssueKey = existing.key;
    incidentIssueId = existing.id;
    incidentIssueUrl = normalizeJiraIssueUrl(existing.key, undefined, siteBaseUrl ?? existing.siteBaseUrl);
  } else {
    let projectKey = input.projectKey;
    if (!projectKey) {
      const projects = await listJiraProjects();
      if (projects.length === 0) {
        throw new Error('No accessible Jira project found.');
      }
      projectKey = projects[0].key;
    }

    const createdIssue = await createDemoIncidentIssue({
      projectKey,
      summary: incidentTitle,
      factoryName,
      productName,
      supplierName,
      defectiveLotCode,
      siteBaseUrl,
    });
    incidentIssueKey = createdIssue.issueKey;
    incidentIssueId = createdIssue.issueId;
    incidentIssueUrl = createdIssue.issueUrl;
  }

  if (input.mode === 'CSV_IMPORT') {
    const manifest = parseBatchManifestCsv(input.csvManifest ?? '');
    const existingSpacePages = manifest.runs.some((r) => Boolean(r.confluencePageId))
      ? await listConfluencePagesInSpace(chosenSpace.id, siteBaseUrl).catch(() => [])
      : [];

    const createdPages: SeedDemoResult['createdPages'] = [];
    const pagesByRunCode: Record<string, { pageId: string; title: string; url: string }> = {};

    for (let i = 0; i < manifest.runs.length; i++) {
      const run = manifest.runs[i];
      if (run.confluencePageId) {
        const matched = existingSpacePages.find((p) => p.id === run.confluencePageId);
        const pageUrl =
          matched?.url ??
          (siteBaseUrl
            ? `${siteBaseUrl}/wiki/spaces/${chosenSpace.key}/pages/${run.confluencePageId}`
            : `/wiki/pages/${run.confluencePageId}`);
        pagesByRunCode[run.runCode] = {
          pageId: run.confluencePageId,
          title: matched?.title ?? `Production Log ${run.runCode}`,
          url: pageUrl,
        };
        createdPages.push({
          nodeId: run.runCode,
          pageId: run.confluencePageId,
          title: matched?.title ?? `Production Log ${run.runCode}`,
          url: pageUrl,
          isComplete: run.isComplete,
        });
        continue;
      }

      const blueprint: DemoProductionLogBlueprint = {
        nodeId: run.runCode,
        code: run.runCode,
        titleSuffix: `${run.runCode} — ${productName}`,
        line: `Run ${run.runCode}`,
        shift: `Batch Shift #${i + 1}`,
        quantity: run.totalQuantity,
        capLotValue: run.lotValue,
        isComplete: run.isComplete,
        operatorName: run.operatorName,
        operatorRole: 'Shift Production Lead',
        notes: run.isComplete
          ? `Imported from ERP/MES batch manifest with ${fieldKey} = ${run.lotValue}.`
          : run.isLotUnclear
          ? `ERP/MES batch manifest gives several or unclear ${fieldKey} values for this run (${run.lotValue}). Verify the shop-floor lot, then enter one single lot code above.`
          : `Imported from ERP/MES batch manifest with missing ${fieldKey}. Verify shop-floor lot (${cleanLotCode} or ${defectiveLotCode}) directly in LotLens or Confluence.`,
        priorDefectProbability: 0.5, // unused by the page; the topology computes the real prior
      };

      const pageTitle = `[LotLens ${incidentIssueKey}] ${run.runCode} — ${productName}`;
      const storageHtml = buildProductionLogStorageHtml(blueprint, incidentIssueKey, {
        factoryName,
        productName,
        fieldKey,
        cleanLotCode,
        defectiveLotCode,
      });

      const created = await createConfluencePage({
        spaceId: chosenSpace.id,
        title: pageTitle,
        storageHtml,
        siteBaseUrl,
      });

      pagesByRunCode[run.runCode] = {
        pageId: created.pageId,
        title: created.title,
        url: created.url,
      };
      createdPages.push({
        nodeId: run.runCode,
        pageId: created.pageId,
        title: created.title,
        url: created.url,
        isComplete: run.isComplete,
      });
    }

    const topology = buildCsvManifestTopology({
      manifest,
      incidentIssueKey,
      incidentIssueId,
      incidentTitle,
      factoryName,
      productName,
      supplierName,
      defectiveLotCode,
      cleanLotCode: certifiedCleanLots.join(', '),
      fieldKey,
      unitRecallCostUsd,
      confluenceSpaceId: chosenSpace.id,
      confluenceSpaceKey: chosenSpace.key,
      confluenceSpaceName: chosenSpace.name,
      pagesByRunCode,
    });

    await saveIncidentTopology(topology);

    return {
      incidentIssueKey,
      incidentIssueUrl,
      confluenceSpaceId: chosenSpace.id,
      confluenceSpaceName: chosenSpace.name,
      createdPages,
      topology,
    };
  }

  if (input.mode === 'LINK_EXISTING_PAGES') {
    const requestedIds = (input.existingPageIds ?? []).filter(Boolean);
    if (requestedIds.length < 2) {
      throw new Error(
        'Please select at least 2 existing Confluence pages to build a custom production lineage graph.'
      );
    }
    const spacePages = await listConfluencePagesInSpace(chosenSpace.id, siteBaseUrl);
    const matchedPages = requestedIds
      .map((id) => spacePages.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (matchedPages.length < 2) {
      throw new Error('Could not resolve the selected Confluence pages in the target space.');
    }

    const topology = buildLinkedPagesTopology({
      incidentIssueKey,
      incidentIssueId,
      incidentTitle,
      factoryName,
      productName,
      supplierName,
      defectiveLotCode,
      cleanLotCode: certifiedCleanLots.join(', '),
      fieldKey,
      unitRecallCostUsd,
      unitsPerRun: input.unitsPerRun,
      confluenceSpaceId: chosenSpace.id,
      confluenceSpaceKey: chosenSpace.key,
      confluenceSpaceName: chosenSpace.name,
      linkedPages: matchedPages,
    });

    await saveIncidentTopology(topology);

    return {
      incidentIssueKey,
      incidentIssueUrl,
      confluenceSpaceId: chosenSpace.id,
      confluenceSpaceName: chosenSpace.name,
      createdPages: matchedPages.map((p, i) => ({
        nodeId: `RUN-0${i + 1}`,
        pageId: p.id,
        title: p.title,
        url: p.url,
        isComplete: false,
      })),
      topology,
    };
  }

  // Mode: GENERATE_LOGS with custom factory, product, lot codes, field name, and cost
  const createdPages: SeedDemoResult['createdPages'] = [];
  const pagesByNodeId: Record<string, { pageId: string; title: string; url: string }> = {};

  for (const bp of SUNPEAK_RUN_BLUEPRINTS) {
    const customLotValue = bp.isComplete
      ? bp.capLotValue === 'B17'
        ? defectiveLotCode
        : cleanLotCode
      : '[MISSING]';

    const customBp: DemoProductionLogBlueprint = {
      ...bp,
      capLotValue: customLotValue,
      notes: bp.isComplete
        ? `Verified production shift using ${fieldKey} ${customLotValue}.`
        : `Unrecorded changeover between ${defectiveLotCode} and ${cleanLotCode}. Verify shop-floor clipboard and update ${fieldKey}.`,
    };

    const pageTitle = `[LotLens ${incidentIssueKey}] ${bp.code} — ${productName}`;
    const storageHtml = buildProductionLogStorageHtml(customBp, incidentIssueKey, {
      factoryName,
      productName,
      fieldKey,
      cleanLotCode,
      defectiveLotCode,
    });

    const created = await createConfluencePage({
      spaceId: chosenSpace.id,
      title: pageTitle,
      storageHtml,
      siteBaseUrl,
    });

    pagesByNodeId[bp.nodeId] = {
      pageId: created.pageId,
      title: created.title,
      url: created.url,
    };

    createdPages.push({
      nodeId: bp.nodeId,
      pageId: created.pageId,
      title: created.title,
      url: created.url,
      isComplete: bp.isComplete,
    });
  }

  const topology = buildSunPeakTopology({
    incidentIssueKey,
    incidentIssueId,
    incidentTitle,
    factoryName,
    productName,
    supplierName,
    defectiveLotCode,
    cleanLotCode: certifiedCleanLots.join(', '),
    fieldKey,
    unitRecallCostUsd,
    isCustom: true,
    confluenceSpaceId: chosenSpace.id,
    confluenceSpaceKey: chosenSpace.key,
    confluenceSpaceName: chosenSpace.name,
    pagesByNodeId,
  });

  await saveIncidentTopology(topology);

  return {
    incidentIssueKey,
    incidentIssueUrl,
    confluenceSpaceId: chosenSpace.id,
    confluenceSpaceName: chosenSpace.name,
    createdPages,
    topology,
  };
}

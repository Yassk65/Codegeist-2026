import {
  GraphEdge,
  GraphNode,
  IncidentTopology,
  SeedDemoInput,
  SeedDemoResult,
} from '../types/graph';
import { createConfluencePage, listConfluenceSpaces } from './confluenceService';
import {
  createDemoIncidentIssue,
  getCurrentJiraUser,
  getJiraIssue,
  listJiraProjects,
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

export const FASOMANGUE_RUN_BLUEPRINTS: DemoProductionLogBlueprint[] = [
  {
    nodeId: 'RUN-L1-AM',
    code: 'RUN-L1-AM',
    titleSuffix: 'Registre Embouteillage — RUN-L1-AM (Ligne 1 Matin)',
    line: 'Ligne 1 (Embouteilleuse A)',
    shift: 'Matin (06h00 - 10h00)',
    quantity: 3000,
    capLotValue: 'B17',
    isComplete: true,
    operatorName: 'Adama Sanou',
    operatorRole: 'Chef d’équipe Ligne 1 Matin',
    notes: 'Trémie alimentée avec carton FasoPack B17 à 06h10. Contrôle couple de vissage conforme.',
    priorDefectProbability: 1.0,
  },
  {
    nodeId: 'RUN-L1-PM',
    code: 'RUN-L1-PM',
    titleSuffix: 'Registre Embouteillage — RUN-L1-PM (Ligne 1 Après-midi)',
    line: 'Ligne 1 (Embouteilleuse A)',
    shift: 'Après-midi (10h00 - 14h00)',
    quantity: 3000,
    capLotValue: '[MANQUANT]',
    isComplete: false,
    operatorName: 'Moussa Traoré',
    operatorRole: 'Chef d’équipe Ligne 1 Après-midi',
    notes:
      'Changement de trémie bouchons effectué à 11h40 entre B17 et B16 mais étiquette carton non recopiée dans le registre numérique. Vérifier le cahier papier Ligne 1 (possibles : B16 ou B17).',
    priorDefectProbability: 0.5,
  },
  {
    nodeId: 'RUN-L2-AM',
    code: 'RUN-L2-AM',
    titleSuffix: 'Registre Embouteillage — RUN-L2-AM (Ligne 2 Matin)',
    line: 'Ligne 2 (Embouteilleuse B)',
    shift: 'Matin (06h00 - 10h00)',
    quantity: 3000,
    capLotValue: 'B16',
    isComplete: true,
    operatorName: 'Fatoumata Ouédraogo',
    operatorRole: 'Chef d’équipe Ligne 2 Matin',
    notes: 'Utilisation exclusive du lot de bouchons certifié B16 sur tout le quart matin.',
    priorDefectProbability: 0.0,
  },
  {
    nodeId: 'RUN-L2-PM',
    code: 'RUN-L2-PM',
    titleSuffix: 'Registre Embouteillage — RUN-L2-PM (Ligne 2 Après-midi)',
    line: 'Ligne 2 (Embouteilleuse B)',
    shift: 'Après-midi (10h00 - 14h00)',
    quantity: 3000,
    capLotValue: '[MANQUANT]',
    isComplete: false,
    operatorName: 'Idrissa Kaboré',
    operatorRole: 'Opérateur Qualité Ligne 2 Après-midi',
    notes:
      'Fiche de contrôle fin de quart restée au poste d’emballage. Réapprovisionnement trémie non consigné (candidats possibles : B16 ou B17).',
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
 * Generates clean, human-editable Confluence Storage Format XHTML for each production log.
 * Users can directly edit "[MANQUANT]" -> "B16" or "B17" in Confluence and click "Réanalyser".
 */
export function buildProductionLogStorageHtml(
  blueprint: DemoProductionLogBlueprint,
  incidentIssueKey: string
): string {
  const statusBanner = blueprint.isComplete
    ? `<ac:structured-macro ac:name="info"><ac:rich-text-body><p><strong>Registre complet</strong> — Suivi qualité actif pour l'incident Jira <code>${escapeXml(incidentIssueKey)}</code>.</p></ac:rich-text-body></ac:structured-macro>`
    : `<ac:structured-macro ac:name="warning"><ac:rich-text-body><p><strong>Preuve manquante détectée par LotLens</strong> — Remplacez <code>[MANQUANT]</code> dans le champ <strong>Lot bouchons</strong> ci-dessous par le code réel vérifié en atelier (ex. <code>B16</code> ou <code>B17</code>), publiez la page, puis cliquez sur <strong>Réanalyser</strong> dans LotLens.</p></ac:rich-text-body></ac:structured-macro>`;

  return [
    statusBanner,
    `<h2>Registre de production — Usine FasoMangue (Bobo-Dioulasso)</h2>`,
    `<p><strong>Incident Qualité lié :</strong> ${escapeXml(incidentIssueKey)} | <strong>Produit :</strong> Jus de Mangue Pur Jus 1L (Variété Brooks)</p>`,
    `<table><tbody>`,
    `<tr><th>Champ</th><th>Valeur</th></tr>`,
    `<tr><td>Code lot production</td><td><code>${escapeXml(blueprint.code)}</code></td></tr>`,
    `<tr><td>Ligne</td><td>${escapeXml(blueprint.line)}</td></tr>`,
    `<tr><td>Équipe / Quart</td><td>${escapeXml(blueprint.shift)}</td></tr>`,
    `<tr><td>Volume embouteillé</td><td>${blueprint.quantity} bouteilles</td></tr>`,
    `<tr><td>Lot purée mangue</td><td><code>M09</code></td></tr>`,
    `<tr><td><strong>Lot bouchons</strong></td><td><code>${escapeXml(blueprint.capLotValue)}</code></td></tr>`,
    `<tr><td>Opérateur / Responsable</td><td>${escapeXml(blueprint.operatorName)} — ${escapeXml(blueprint.operatorRole)}</td></tr>`,
    `<tr><td>Observations atelier</td><td>${escapeXml(blueprint.notes)}</td></tr>`,
    `</tbody></table>`,
  ].join('');
}

/**
 * Pure topology factory for the FasoMangue Bobo-Dioulasso scenario (12,000 bottles,
 * 4 production runs, 5 pallets including mixed pallet PAL-05).
 * Used by both the live Demo Seeder and unit tests.
 */
export function buildFasoMangueTopology(params: {
  incidentIssueKey: string;
  incidentIssueId?: string;
  incidentTitle?: string;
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

  const rawNodes: GraphNode[] = [
    {
      id: 'CAP-B17',
      code: 'B17',
      label: 'Bouchons FasoPack — Lot B17 (Défaut étanchéité)',
      kind: 'RAW_LOT',
      quantity: 6000,
      unit: 'bouchons',
      isDefectSource: true,
    },
    {
      id: 'CAP-B16',
      code: 'B16',
      label: 'Bouchons FasoPack — Lot B16 (Conforme certifié)',
      kind: 'RAW_LOT',
      quantity: 12000,
      unit: 'bouchons',
      isClearedSource: true,
    },
    {
      id: 'MANGO-M09',
      code: 'M09',
      label: 'Purée de Mangue Brooks — Lot M09 (Conforme)',
      kind: 'RAW_LOT',
      quantity: 12000,
      unit: 'litres',
      isClearedSource: true,
    },
  ];

  const runNodes: GraphNode[] = FASOMANGUE_RUN_BLUEPRINTS.map((bp) => ({
    id: bp.nodeId,
    code: bp.code,
    label: `${bp.line} — ${bp.shift}`,
    kind: 'PRODUCTION_RUN',
    quantity: bp.quantity,
    unit: 'bouteilles',
    line: bp.line,
    shift: bp.shift,
    confluencePageId: pages[bp.nodeId]?.pageId,
    confluencePageTitle: pages[bp.nodeId]?.title ?? bp.titleSuffix,
    confluencePageUrl: pages[bp.nodeId]?.url,
    expectedFieldKey: 'Lot bouchons',
    candidateInputLots: ['B17', 'B16'],
    priorDefectProbability: bp.priorDefectProbability,
    ownerHint: {
      role: bp.operatorRole,
      department: 'Production Bobo-Dioulasso',
      fallbackName: bp.operatorName,
    },
  }));

  const palletNodes: GraphNode[] = [
    {
      id: 'PAL-01',
      code: 'PAL-01',
      label: 'Palette PAL-01 — Export Dakar',
      kind: 'FINISHED_PALLET',
      quantity: 3000,
      unit: 'bouteilles',
      destination: 'Export Dakar (Départ camion 36h)',
      urgency: 'HIGH',
      dispatchWindowHours: 36,
      isMixedPallet: false,
    },
    {
      id: 'PAL-02',
      code: 'PAL-02',
      label: 'Palette PAL-02 — Supermarchés Ouagadougou',
      kind: 'FINISHED_PALLET',
      quantity: 2500,
      unit: 'bouteilles',
      destination: 'Ouagadougou Supermarchés (Expédition imminente < 4h)',
      urgency: 'CRITICAL',
      dispatchWindowHours: 4,
      isMixedPallet: false,
    },
    {
      id: 'PAL-03',
      code: 'PAL-03',
      label: 'Palette PAL-03 — Entrepôt Bobo-Dioulasso',
      kind: 'FINISHED_PALLET',
      quantity: 2500,
      unit: 'bouteilles',
      destination: 'Entrepôt Bobo-Dioulasso (Stock principal)',
      urgency: 'LOW',
      dispatchWindowHours: 96,
      isMixedPallet: false,
    },
    {
      id: 'PAL-04',
      code: 'PAL-04',
      label: 'Palette PAL-04 — Stock Tampon Bobo',
      kind: 'FINISHED_PALLET',
      quantity: 2000,
      unit: 'bouteilles',
      destination: 'Entrepôt Bobo-Dioulasso (Stock tampon 72h)',
      urgency: 'MEDIUM',
      dispatchWindowHours: 72,
      isMixedPallet: false,
    },
    {
      id: 'PAL-05',
      code: 'PAL-05',
      label: 'Palette Mixte PAL-05 — Export Abidjan',
      kind: 'FINISHED_PALLET',
      quantity: 2000,
      unit: 'bouteilles',
      destination: 'Export Abidjan — Chargement prévu dans 8h (Palette mixte 3 lots)',
      urgency: 'HIGH',
      dispatchWindowHours: 8,
      isMixedPallet: true,
    },
  ];

  // Edges preserve exact bottle conservation (3000 + 3000 + 3000 + 3000 = 12,000 bottles)
  const edges: GraphEdge[] = [
    // Common mango puree input (conforme)
    { id: 'E-M09-L1AM', from: 'MANGO-M09', to: 'RUN-L1-AM', quantity: 3000, relation: 'COMPONENT_INPUT', isTraceabilityCritical: false },
    { id: 'E-M09-L1PM', from: 'MANGO-M09', to: 'RUN-L1-PM', quantity: 3000, relation: 'COMPONENT_INPUT', isTraceabilityCritical: false },
    { id: 'E-M09-L2AM', from: 'MANGO-M09', to: 'RUN-L2-AM', quantity: 3000, relation: 'COMPONENT_INPUT', isTraceabilityCritical: false },
    { id: 'E-M09-L2PM', from: 'MANGO-M09', to: 'RUN-L2-PM', quantity: 3000, relation: 'COMPONENT_INPUT', isTraceabilityCritical: false },

    // Production Runs -> Finished Pallets
    { id: 'E-L1AM-PAL01', from: 'RUN-L1-AM', to: 'PAL-01', quantity: 3000, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },

    { id: 'E-L1PM-PAL02', from: 'RUN-L1-PM', to: 'PAL-02', quantity: 2500, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },
    { id: 'E-L1PM-PAL05', from: 'RUN-L1-PM', to: 'PAL-05', quantity: 500, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },

    { id: 'E-L2AM-PAL03', from: 'RUN-L2-AM', to: 'PAL-03', quantity: 2500, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },
    { id: 'E-L2AM-PAL05', from: 'RUN-L2-AM', to: 'PAL-05', quantity: 500, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },

    { id: 'E-L2PM-PAL04', from: 'RUN-L2-PM', to: 'PAL-04', quantity: 2000, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },
    { id: 'E-L2PM-PAL05', from: 'RUN-L2-PM', to: 'PAL-05', quantity: 1000, relation: 'PACKAGING_OUTPUT', isTraceabilityCritical: true },
  ];

  return {
    schemaVersion: 1,
    incidentIssueKey: params.incidentIssueKey,
    incidentIssueId: params.incidentIssueId,
    incidentTitle:
      params.incidentTitle ??
      'Alerte fournisseur FasoPack — Défaut étanchéité Lot bouchons B17 (12 000 btl)',
    factoryName: 'FasoMangue — Usine Bobo-Dioulasso',
    productName: 'Jus de Mangue Brooks Pur Jus 1L',
    supplierName: 'FasoPack SARL',
    defectiveLotCode: 'B17',
    clearedLotCodes: ['B16'],
    unitRecallCostEur: 1.25,
    currency: 'EUR',
    confluenceSpaceId: params.confluenceSpaceId,
    confluenceSpaceKey: params.confluenceSpaceKey,
    confluenceSpaceName: params.confluenceSpaceName,
    nodes: [...rawNodes, ...runNodes, ...palletNodes],
    edges,
    createdAt: now,
    updatedAt: now,
    verificationTasks: {},
  };
}

/**
 * One-Click Demo Seeder:
 * 1. Resolves target Confluence space and Jira project (or reuses current Jira issue when called from Issue Panel).
 * 2. Creates the real parent Jira incident (unless attaching to an existing issue).
 * 3. Creates 4 real Confluence production log pages via Confluence REST API v2 (2 complete, 2 with [MANQUANT]).
 * 4. Persists the FasoMangue Bobo-Dioulasso DAG topology into Forge Storage (@forge/kvs).
 */
export async function seedFasoMangueDemo(input: SeedDemoInput = {}): Promise<SeedDemoResult> {
  const currentUser = await getCurrentJiraUser();
  const { spaces, confluenceBaseUrl } = await listConfluenceSpaces();

  if (spaces.length === 0) {
    throw new Error(
      'Aucun espace Confluence accessible trouvé sur cette instance. Créez ou ouvrez un espace Confluence puis réessayez.'
    );
  }

  const chosenSpace =
    (input.spaceId ? spaces.find((s) => s.id === input.spaceId) : undefined) ?? spaces[0];

  const siteBaseUrl =
    currentUser.siteBaseUrl ??
    (confluenceBaseUrl ? new URL(confluenceBaseUrl).origin : undefined);

  let incidentIssueKey: string;
  let incidentIssueId: string | undefined;
  let incidentIssueUrl: string;
  let incidentTitle =
    '[FasoMangue Bobo-Dioulasso] Alerte Lot bouchons B17 — Investigation traçabilité (12 000 btl)';

  if (input.existingIssueKey) {
    const existing = await getJiraIssue(input.existingIssueKey);
    incidentIssueKey = existing.key;
    incidentIssueId = existing.id;
    incidentTitle = existing.summary || incidentTitle;
    const origin = existing.siteBaseUrl ?? siteBaseUrl ?? '';
    incidentIssueUrl = origin ? `${origin}/browse/${existing.key}` : `/browse/${existing.key}`;
  } else {
    let projectKey = input.projectKey;
    if (!projectKey) {
      const projects = await listJiraProjects();
      if (projects.length === 0) {
        throw new Error(
          'Aucun projet Jira accessible trouvé sur cette instance pour créer le ticket d’incident.'
        );
      }
      projectKey = projects[0].key;
    }

    const createdIssue = await createDemoIncidentIssue({
      projectKey,
      summary: incidentTitle,
      factoryName: 'FasoMangue — Usine Bobo-Dioulasso',
      productName: 'Jus de Mangue Brooks Pur Jus 1L',
      supplierName: 'FasoPack SARL',
      defectiveLotCode: 'B17',
      siteBaseUrl,
    });

    incidentIssueKey = createdIssue.issueKey;
    incidentIssueId = createdIssue.issueId;
    incidentIssueUrl = createdIssue.issueUrl;
  }

  // Create the 4 real Confluence production log pages sequentially to avoid space write contention
  const createdPages: SeedDemoResult['createdPages'] = [];
  const pagesByNodeId: Record<string, { pageId: string; title: string; url: string }> = {};

  for (const blueprint of FASOMANGUE_RUN_BLUEPRINTS) {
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

  const topology = buildFasoMangueTopology({
    incidentIssueKey,
    incidentIssueId,
    incidentTitle,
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

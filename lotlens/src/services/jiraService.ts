import api, { route } from '@forge/api';
import {
  JiraProjectOption,
  OwnerInfo,
  RankedMissingEvidence,
  VerificationTaskRef,
} from '../types/graph';

export interface JiraUserSummary {
  accountId: string;
  displayName: string;
  emailAddress?: string;
  siteBaseUrl?: string;
}

export interface JiraIssueSummary {
  id: string;
  key: string;
  summary: string;
  projectKey: string;
  projectId: string;
  statusName?: string;
  assignee?: {
    accountId: string;
    displayName: string;
    emailAddress?: string;
  };
  reporter?: {
    accountId: string;
    displayName: string;
    emailAddress?: string;
  };
  siteBaseUrl?: string;
}

interface JiraMyselfResponse {
  self?: string;
  accountId: string;
  displayName: string;
  emailAddress?: string;
}

interface JiraProjectSearchResponse {
  values?: Array<{
    id: string;
    key: string;
    name: string;
  }>;
}

interface JiraIssueResponse {
  id: string;
  key: string;
  self?: string;
  fields: {
    summary: string;
    project: {
      id: string;
      key: string;
    };
    status?: {
      name: string;
    };
    assignee?: {
      accountId: string;
      displayName: string;
      emailAddress?: string;
    } | null;
    reporter?: {
      accountId: string;
      displayName: string;
      emailAddress?: string;
    } | null;
  };
}

interface JiraIssueTypeItem {
  id: string;
  name: string;
  subtask?: boolean;
  hierarchyLevel?: number;
}

interface JiraCreateIssueResponse {
  id: string;
  key: string;
  self?: string;
}

interface JiraLinkTypeResponse {
  issueLinkTypes?: Array<{
    id: string;
    name: string;
    inward: string;
    outward: string;
  }>;
}

function extractOrigin(selfUrl?: string): string | undefined {
  if (!selfUrl) {
    return undefined;
  }
  try {
    return new URL(selfUrl).origin;
  } catch {
    return undefined;
  }
}

function buildAdfParagraph(text: string): Record<string, unknown> {
  return {
    type: 'paragraph',
    content: [{ type: 'text', text }],
  };
}

function buildAdfBulletList(items: string[]): Record<string, unknown> {
  return {
    type: 'bulletList',
    content: items.map((item) => ({
      type: 'listItem',
      content: [buildAdfParagraph(item)],
    })),
  };
}

function buildAdfLinkParagraph(label: string, url: string): Record<string, unknown> {
  return {
    type: 'paragraph',
    content: [
      { type: 'text', text: `${label} : ` },
      {
        type: 'text',
        text: url,
        marks: [{ type: 'link', attrs: { href: url } }],
      },
    ],
  };
}

/**
 * Fetches the currently authenticated Jira user and extracts the Atlassian site base URL.
 */
export async function getCurrentJiraUser(): Promise<JiraUserSummary> {
  const response = await api.asUser().requestJira(route`/rest/api/3/myself`, {
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Impossible de lire l'utilisateur Jira courant (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as JiraMyselfResponse;
  return {
    accountId: data.accountId,
    displayName: data.displayName,
    emailAddress: data.emailAddress,
    siteBaseUrl: extractOrigin(data.self),
  };
}

/**
 * Resolves a Jira user profile by Atlassian accountId.
 */
export async function getJiraUserByAccountId(accountId: string): Promise<JiraUserSummary | null> {
  if (!accountId) {
    return null;
  }
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/user?accountId=${accountId}`, {
      headers: { Accept: 'application/json' },
    });

  if (!response.ok) {
    return null;
  }

  const data = (await response.json()) as JiraMyselfResponse;
  return {
    accountId: data.accountId,
    displayName: data.displayName,
    emailAddress: data.emailAddress,
    siteBaseUrl: extractOrigin(data.self),
  };
}

/**
 * Lists Jira projects accessible by the current user for the 1-Click Demo Seeder.
 */
export async function listJiraProjects(): Promise<JiraProjectOption[]> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/search?maxResults=25`, {
      headers: { Accept: 'application/json' },
    });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Impossible de lister les projets Jira (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as JiraProjectSearchResponse;
  return (data.values ?? []).map((p) => ({
    id: p.id,
    key: p.key,
    name: p.name,
  }));
}

/**
 * Reads a Jira issue's key metadata (project, assignee, reporter, summary, status).
 */
export async function getJiraIssue(issueKey: string): Promise<JiraIssueSummary> {
  const response = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=summary,status,project,assignee,reporter`,
      {
        headers: { Accept: 'application/json' },
      }
    );

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Impossible de lire le ticket Jira ${issueKey} (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as JiraIssueResponse;
  return {
    id: data.id,
    key: data.key,
    summary: data.fields.summary,
    projectKey: data.fields.project.key,
    projectId: data.fields.project.id,
    statusName: data.fields.status?.name,
    assignee: data.fields.assignee ?? undefined,
    reporter: data.fields.reporter ?? undefined,
    siteBaseUrl: extractOrigin(data.self),
  };
}

/**
 * Dynamically inspects a Jira project's available issue types so creation works
 * seamlessly across Jira Software, JWM, and Jira Service Management sites in any language.
 */
async function resolveProjectIssueTypes(projectKey: string): Promise<{
  standardType?: JiraIssueTypeItem;
  subtaskType?: JiraIssueTypeItem;
}> {
  let issueTypes: JiraIssueTypeItem[] = [];

  const metaResp = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`, {
      headers: { Accept: 'application/json' },
    });

  if (metaResp.ok) {
    const metaJson = (await metaResp.json()) as { issueTypes?: JiraIssueTypeItem[]; values?: JiraIssueTypeItem[] };
    issueTypes = metaJson.issueTypes ?? metaJson.values ?? [];
  }

  if (issueTypes.length === 0) {
    const projResp = await api.asUser().requestJira(route`/rest/api/3/project/${projectKey}`, {
      headers: { Accept: 'application/json' },
    });
    if (projResp.ok) {
      const projJson = (await projResp.json()) as { issueTypes?: JiraIssueTypeItem[] };
      issueTypes = projJson.issueTypes ?? [];
    }
  }

  const subtaskType = issueTypes.find((t) => t.subtask === true || t.hierarchyLevel === -1);
  const nonSubtasks = issueTypes.filter(
    (t) => t.subtask !== true && t.hierarchyLevel !== -1 && t.hierarchyLevel !== 1
  );

  const preferredOrder = ['task', 'tâche', 'tache', 'incident', 'service request', 'story', 'bug'];
  let standardType: JiraIssueTypeItem | undefined;
  for (const preferred of preferredOrder) {
    standardType = nonSubtasks.find((t) => t.name.toLowerCase().includes(preferred));
    if (standardType) {
      break;
    }
  }
  standardType = standardType ?? nonSubtasks[0] ?? issueTypes[0];

  return { standardType, subtaskType };
}

/**
 * Creates the parent Quality Incident ticket in Jira during the 1-Click Demo Seeder.
 */
export async function createDemoIncidentIssue(params: {
  projectKey: string;
  summary: string;
  factoryName: string;
  productName: string;
  supplierName: string;
  defectiveLotCode: string;
  siteBaseUrl?: string;
}): Promise<{ issueId: string; issueKey: string; issueUrl: string }> {
  const { standardType } = await resolveProjectIssueTypes(params.projectKey);
  if (!standardType) {
    throw new Error(
      `Aucun type de ticket standard disponible dans le projet Jira "${params.projectKey}".`
    );
  }

  const descriptionAdf = {
    version: 1,
    type: 'doc',
    content: [
      buildAdfParagraph(
        `Alerte qualité fournisseur (${params.supplierName}) : défaut d'étanchéité confirmé sur le lot de bouchons ${params.defectiveLotCode}.`
      ),
      buildAdfBulletList([
        `Usine : ${params.factoryName}`,
        `Produit : ${params.productName}`,
        `Volume total de production du jour : 12 000 bouteilles (5 palettes dont 1 palette mixte PAL-05)`,
        `Action recommandée : ouvrir le panneau LotLens ci-dessous pour identifier la preuve manquante prioritaire avant toute décision de rappel.`,
      ]),
    ],
  };

  const response = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        project: { key: params.projectKey },
        issuetype: { id: standardType.id },
        summary: params.summary,
        description: descriptionAdf,
        labels: ['lotlens', 'quality-traceability', `lot-${params.defectiveLotCode.toLowerCase()}`],
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(
      `Échec création du ticket d'incident Jira dans ${params.projectKey} (${response.status}): ${errText.slice(0, 260)}`
    );
  }

  const created = (await response.json()) as JiraCreateIssueResponse;
  const origin = params.siteBaseUrl ?? extractOrigin(created.self) ?? '';
  return {
    issueId: created.id,
    issueKey: created.key,
    issueUrl: origin ? `${origin}/browse/${created.key}` : `/browse/${created.key}`,
  };
}

/**
 * Links a newly created verification ticket to the parent quality incident via Jira Issue Links API.
 */
async function linkVerificationIssue(parentIssueKey: string, verificationIssueKey: string): Promise<void> {
  const typesResp = await api.asUser().requestJira(route`/rest/api/3/issueLinkType`, {
    headers: { Accept: 'application/json' },
  });

  let linkTypeName = 'Relates';
  if (typesResp.ok) {
    const typesData = (await typesResp.json()) as JiraLinkTypeResponse;
    const types = typesData.issueLinkTypes ?? [];
    const preferred =
      types.find((t) => /relat|li[ée]|block/i.test(t.name)) ?? types[0];
    if (preferred) {
      linkTypeName = preferred.name;
    }
  }

  const linkResp = await api.asUser().requestJira(route`/rest/api/3/issueLink`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      type: { name: linkTypeName },
      inwardIssue: { key: verificationIssueKey },
      outwardIssue: { key: parentIssueKey },
    }),
  });

  if (!linkResp.ok) {
    console.warn(
      `[LotLens] Impossible de lier ${verificationIssueKey} à ${parentIssueKey} (HTTP ${linkResp.status})`
    );
  }
}

/**
 * Creates a real Jira verification ticket (sub-task when supported by the project,
 * otherwise standard task automatically linked via Jira Issue Link) assigned to the
 * Teamwork Graph owner, with a direct link to the incomplete Confluence log page.
 */
export async function createVerificationTaskIssue(params: {
  parentIssueKey: string;
  evidence: RankedMissingEvidence;
  owner: OwnerInfo;
  overrideAssigneeAccountId?: string;
  siteBaseUrl?: string;
}): Promise<VerificationTaskRef> {
  const parentIssue = await getJiraIssue(params.parentIssueKey);
  const { standardType, subtaskType } = await resolveProjectIssueTypes(parentIssue.projectKey);

  const assigneeAccountId = params.overrideAssigneeAccountId ?? params.owner.accountId;
  const summary = `[LotLens] Vérifier preuve #${params.evidence.rank} (${params.evidence.nodeCode}) — ${params.evidence.fieldKey}`;

  const contentBlocks: Array<Record<string, unknown>> = [
    buildAdfParagraph(
      `Demande de vérification générée par LotLens pour l'incident ${params.parentIssueKey}. ` +
        `Cette preuve manquante est classée #${params.evidence.rank} par Valeur de l'Information (VOI = ${params.evidence.voiScore}).`
    ),
    buildAdfBulletList([
      `Lot de production concerné : ${params.evidence.nodeCode} (${params.evidence.nodeLabel})`,
      `Champ manquant à renseigner : ${params.evidence.fieldKey} (remplacer [MANQUANT] par le numéro de lot réel, ex. B16 ou B17)`,
      `Impact attendu : résout en moyenne ${params.evidence.expectedResolvedBottles.toLocaleString('fr-FR')} bouteilles (max ${params.evidence.maxResolvedBottles.toLocaleString('fr-FR')} btl), jusqu'à ${params.evidence.maxAvoidableRecallCostEur.toLocaleString('fr-FR')} € de rappel évitables`,
      `Palettes dépendantes : ${params.evidence.affectedPalletCodes.join(', ') || 'Aucune'} (urgence max : ${params.evidence.maxUrgency})`,
      `Détenteur identifié (${params.owner.source}) : ${params.owner.displayName} — ${params.owner.rationale}`,
    ]),
  ];

  if (params.evidence.confluencePageUrl) {
    contentBlocks.push(
      buildAdfLinkParagraph(
        'Page Confluence du registre à compléter',
        params.evidence.confluencePageUrl
      )
    );
  }

  contentBlocks.push(
    buildAdfParagraph(
      'Une fois la page Confluence mise à jour et publiée, retournez sur le ticket parent et cliquez sur « Réanalyser » dans LotLens pour recalculer instantanément le périmètre de rappel.'
    )
  );

  const descriptionAdf = {
    version: 1,
    type: 'doc',
    content: contentBlocks,
  };

  const buildPayload = (
    issueTypeId: string,
    includeParent: boolean,
    includeAssignee: boolean
  ): Record<string, unknown> => {
    const fields: Record<string, unknown> = {
      project: { key: parentIssue.projectKey },
      issuetype: { id: issueTypeId },
      summary,
      description: descriptionAdf,
      labels: ['lotlens-verification', params.evidence.evidenceId.toLowerCase()],
    };
    if (includeParent) {
      fields.parent = { key: parentIssue.key };
    }
    if (includeAssignee && assigneeAccountId) {
      fields.assignee = { accountId: assigneeAccountId };
    }
    return { fields };
  };

  const postIssue = async (payload: Record<string, unknown>): Promise<JiraCreateIssueResponse | null> => {
    const resp = await api.asUser().requestJira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      const txt = await resp.text();
      console.warn(`[LotLens] Tentative création ticket Jira refusée (${resp.status}): ${txt.slice(0, 220)}`);
      return null;
    }
    return (await resp.json()) as JiraCreateIssueResponse;
  };

  let created: JiraCreateIssueResponse | null = null;
  let createdAsSubtask = false;

  // Attempt 1: Sub-task under the incident when supported by project configuration
  if (subtaskType) {
    created = await postIssue(buildPayload(subtaskType.id, true, true));
    if (!created && assigneeAccountId) {
      // Retry sub-task without assignee if project restricts assignable users
      created = await postIssue(buildPayload(subtaskType.id, true, false));
    }
    if (created) {
      createdAsSubtask = true;
    }
  }

  // Attempt 2: Standard Task + explicit Jira Issue Link (universal across Jira Software / JSM / JWM)
  if (!created && standardType) {
    created = await postIssue(buildPayload(standardType.id, false, true));
    if (!created && assigneeAccountId) {
      created = await postIssue(buildPayload(standardType.id, false, false));
    }
  }

  if (!created) {
    throw new Error(
      `Impossible de créer le ticket de vérification dans le projet Jira ${parentIssue.projectKey}. Vérifiez vos permissions de création de ticket.`
    );
  }

  if (!createdAsSubtask) {
    await linkVerificationIssue(parentIssue.key, created.key);
  }

  const origin =
    params.siteBaseUrl ?? parentIssue.siteBaseUrl ?? extractOrigin(created.self) ?? '';

  return {
    evidenceId: params.evidence.evidenceId,
    nodeId: params.evidence.nodeId,
    issueKey: created.key,
    issueUrl: origin ? `${origin}/browse/${created.key}` : `/browse/${created.key}`,
    summary,
    assigneeName: params.owner.displayName,
    assigneeAccountId,
    createdAt: new Date().toISOString(),
    status: 'To Do',
  };
}

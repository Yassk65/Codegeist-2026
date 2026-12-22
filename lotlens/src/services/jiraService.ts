import api, { route } from '@forge/api';
import {
  InvestigationResult,
  JiraProjectOption,
  OwnerInfo,
  QualityDecisionRecord,
  QualityDecisionType,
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

interface JiraCommentResponse {
  id: string;
}

interface JiraServerInfoResponse {
  baseUrl?: string;
}

/** Jira answered that the issue does not exist or that the current user may not view it. */
export class JiraIssueAccessError extends Error {
  constructor(issueKey: string) {
    super(`Jira issue ${issueKey} does not exist or you do not have permission to view it.`);
    this.name = 'JiraIssueAccessError';
  }
}

export function extractSiteOrigin(url?: string): string | undefined {
  if (!url) {
    return undefined;
  }
  try {
    const parsed = new URL(url);
    if (parsed.hostname.toLowerCase() === 'api.atlassian.com') {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

export function normalizeJiraIssueUrl(
  issueKey: string,
  storedUrl: string | undefined,
  siteBaseUrl?: string
): string {
  const cleanOrigin = extractSiteOrigin(siteBaseUrl) ?? extractSiteOrigin(storedUrl);
  if (cleanOrigin) {
    return `${cleanOrigin}/browse/${issueKey}`;
  }
  if (storedUrl && !storedUrl.includes('api.atlassian.com')) {
    return storedUrl;
  }
  return `/browse/${issueKey}`;
}

/**
 * Resolves the real customer-facing Atlassian Cloud site origin (e.g., https://lotlens.atlassian.net),
 * never returning Forge's internal https://api.atlassian.com gateway origin.
 *
 * Do not cache the result in a module-level variable: Forge reuses the same warm process for
 * several customer sites, so one customer's address would end up in another customer's links.
 */
export async function resolveSiteBaseUrl(preferredSiteUrl?: string): Promise<string | undefined> {
  const preferredOrigin = extractSiteOrigin(preferredSiteUrl);
  if (preferredOrigin) {
    return preferredOrigin;
  }
  try {
    const resp = await api.asUser().requestJira(route`/rest/api/3/serverInfo`, {
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const info = (await resp.json()) as JiraServerInfoResponse;
      return extractSiteOrigin(info.baseUrl);
    }
  } catch {
    // Non-fatal fallback
  }
  return undefined;
}

function buildAdfParagraph(text: string): Record<string, unknown> {
  return {
    type: 'paragraph',
    content: [{ type: 'text', text }],
  };
}

function buildAdfHeading(text: string, level = 3): Record<string, unknown> {
  return {
    type: 'heading',
    attrs: { level },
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
      { type: 'text', text: `${label}: ` },
      {
        type: 'text',
        text: url,
        marks: [{ type: 'link', attrs: { href: url } }],
      },
    ],
  };
}

function fmtUsd(amount: number): string {
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function getDecisionLabel(decision: QualityDecisionType): string {
  switch (decision) {
    case 'TARGETED_RECALL_APPROVED':
      return 'Targeted Recall Approved (Release Cleared Pallets)';
    case 'FULL_CONTAINMENT_HOLD':
      return 'Full Containment Hold (Freeze Confirmed + Uncertain Scope)';
    default:
      return 'Hold for Verification (Await Missing Proofs)';
  }
}

/**
 * Fetches the currently authenticated Jira user. Use resolveSiteBaseUrl for the site address.
 */
export async function getCurrentJiraUser(): Promise<JiraUserSummary> {
  const response = await api.asUser().requestJira(route`/rest/api/3/myself`, {
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Unable to load current Jira user (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as JiraMyselfResponse;
  return {
    accountId: data.accountId,
    displayName: data.displayName,
    emailAddress: data.emailAddress,
    siteBaseUrl: extractSiteOrigin(data.self),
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
    siteBaseUrl: extractSiteOrigin(data.self),
  };
}

/**
 * Lists Jira projects accessible by the current user.
 */
export async function listJiraProjects(): Promise<JiraProjectOption[]> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/project/search?maxResults=25`, {
      headers: { Accept: 'application/json' },
    });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Unable to list Jira projects (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await response.json()) as JiraProjectSearchResponse;
  return (data.values ?? []).map((p) => ({
    id: p.id,
    key: p.key,
    name: p.name,
  }));
}

/**
 * Reads a Jira issue's key metadata (id, project, assignee, reporter, summary, status).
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

  if (response.status === 401 || response.status === 403 || response.status === 404) {
    throw new JiraIssueAccessError(issueKey);
  }
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Unable to load Jira issue ${issueKey} (${response.status}): ${errText.slice(0, 200)}`);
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
    siteBaseUrl: extractSiteOrigin(data.self),
  };
}

/**
 * Returns which of the given issues the current user may view, as upper-case keys.
 * Jira silently leaves out issues hidden by project permissions or issue-level security.
 */
export async function listViewableIssueKeys(issueKeys: string[]): Promise<Set<string>> {
  if (issueKeys.length === 0) {
    return new Set();
  }

  // LotLens tracks at most 50 incidents, below the 100-issue limit of this endpoint
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/bulkfetch`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ issueIdsOrKeys: issueKeys, fields: ['summary'] }),
  });
  if (response.ok) {
    const data = (await response.json()) as { issues?: Array<{ key: string }> };
    return new Set((data.issues ?? []).map((issue) => issue.key.toUpperCase()));
  }

  // Bulk endpoint unavailable: ask issue by issue. Only a clear "no access" answer hides an
  // incident; any other failure is thrown so the caller never mistakes it for permission.
  console.warn(`[LotLens] Jira bulkfetch returned HTTP ${response.status}; checking issues one by one`);
  const viewable = await Promise.all(
    issueKeys.map(async (key) => {
      try {
        await getJiraIssue(key);
        return key.toUpperCase();
      } catch (err) {
        if (err instanceof JiraIssueAccessError) {
          return null;
        }
        throw err;
      }
    })
  );
  return new Set(viewable.filter((key): key is string => key !== null));
}

/**
 * Dynamically inspects a Jira project's available issue types so creation works
 * seamlessly across Jira Software, Jira Work Management, and Jira Service Management.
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
    const metaJson = (await metaResp.json()) as {
      issueTypes?: JiraIssueTypeItem[];
      values?: JiraIssueTypeItem[];
    };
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

  const preferredOrder = ['task', 'incident', 'service request', 'story', 'bug'];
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
 * Creates the parent Quality Incident ticket in Jira.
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
      `No standard issue type available in Jira project "${params.projectKey}".`
    );
  }

  const descriptionAdf = {
    version: 1,
    type: 'doc',
    content: [
      buildAdfParagraph(
        `Supplier quality alert (${params.supplierName}): confirmed defect reported on incoming lot ${params.defectiveLotCode}.`
      ),
      buildAdfBulletList([
        `Facility: ${params.factoryName}`,
        `Product: ${params.productName}`,
        `Next step: open the LotLens panel below to rank the highest-VOI missing proof before making any recall decision.`,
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
      `Failed to create Jira incident in ${params.projectKey} (${response.status}): ${errText.slice(0, 260)}`
    );
  }

  const created = (await response.json()) as JiraCreateIssueResponse;
  const origin = await resolveSiteBaseUrl(params.siteBaseUrl ?? created.self);
  return {
    issueId: created.id,
    issueKey: created.key,
    issueUrl: normalizeJiraIssueUrl(created.key, undefined, origin),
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
    const preferred = types.find((t) => /relat|block/i.test(t.name)) ?? types[0];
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
      `[LotLens] Could not link ${verificationIssueKey} to ${parentIssueKey} (HTTP ${linkResp.status})`
    );
  }
}

/**
 * Creates a real Jira verification ticket (sub-task when supported by project configuration,
 * otherwise standard task linked via Jira Issue Link) assigned to the discovered proof owner
 * with a direct link to the incomplete Confluence production log.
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
  const summary = `[LotLens] Verify Priority #${params.evidence.rank} Proof (${params.evidence.nodeCode}) — ${params.evidence.fieldKey}`;

  const contentBlocks: Array<Record<string, unknown>> = [
    buildAdfParagraph(
      `Automated proof verification request created by LotLens for incident ${params.parentIssueKey}. ` +
        `This missing log is ranked #${params.evidence.rank} by Urgency-Weighted Value of Information (VOI = ${params.evidence.voiScore.toLocaleString('en-US')}).`
    ),
    buildAdfBulletList([
      `Production Run: ${params.evidence.nodeCode} (${params.evidence.nodeLabel})`,
      `Missing Field to Verify: ${params.evidence.fieldKey} (replace the missing or unclear value with one verified plant lot code)`,
      `Expected Uncertainty Reduction: ${params.evidence.expectedResolvedBottles.toLocaleString('en-US')} expected bottles (up to ${params.evidence.maxResolvedBottles.toLocaleString('en-US')} btl) · Up to ${fmtUsd(params.evidence.maxAvoidableRecallCostUsd)} avoidable recall exposure`,
      `Dependent Pallets: ${params.evidence.affectedPalletCodes.join(', ') || 'None'} (max urgency: ${params.evidence.maxUrgency})`,
      `Identified Owner (${params.owner.source}): ${params.owner.displayName} — ${params.owner.rationale}`,
    ]),
  ];

  if (params.evidence.confluencePageUrl) {
    contentBlocks.push(
      buildAdfLinkParagraph(
        'Confluence Production Log to Update',
        params.evidence.confluencePageUrl
      )
    );
  }

  contentBlocks.push(
    buildAdfParagraph(
      'After updating and publishing the Confluence page, return to the parent incident and click "Re-analyze" in LotLens to immediately recalculate the recall scope.'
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
      console.warn(`[LotLens] Jira issue creation attempt returned ${resp.status}: ${txt.slice(0, 220)}`);
      return null;
    }
    return (await resp.json()) as JiraCreateIssueResponse;
  };

  let created: JiraCreateIssueResponse | null = null;
  let createdAsSubtask = false;

  if (subtaskType) {
    created = await postIssue(buildPayload(subtaskType.id, true, true));
    if (!created && assigneeAccountId) {
      created = await postIssue(buildPayload(subtaskType.id, true, false));
    }
    if (created) {
      createdAsSubtask = true;
    }
  }

  if (!created && standardType) {
    created = await postIssue(buildPayload(standardType.id, false, true));
    if (!created && assigneeAccountId) {
      created = await postIssue(buildPayload(standardType.id, false, false));
    }
  }

  if (!created) {
    throw new Error(
      `Unable to create verification ticket in Jira project ${parentIssue.projectKey}. Verify issue creation permissions.`
    );
  }

  if (!createdAsSubtask) {
    await linkVerificationIssue(parentIssue.key, created.key);
  }

  const origin = await resolveSiteBaseUrl(
    params.siteBaseUrl ?? parentIssue.siteBaseUrl ?? created.self
  );

  return {
    evidenceId: params.evidence.evidenceId,
    nodeId: params.evidence.nodeId,
    issueKey: created.key,
    issueUrl: normalizeJiraIssueUrl(created.key, undefined, origin),
    summary,
    assigneeName: params.owner.displayName,
    assigneeAccountId,
    createdAt: new Date().toISOString(),
    status: 'To Do',
  };
}

/**
 * Posts a structured human-in-the-loop Quality Decision Audit Report directly as a Jira comment
 * on the parent incident ticket so compliance teams retain a permanent auditable trail.
 */
export async function postQualityDecisionAuditComment(params: {
  issueKey: string;
  investigation: InvestigationResult;
  decisionRecord: QualityDecisionRecord;
}): Promise<string | undefined> {
  const { investigation, decisionRecord } = params;
  const m = investigation.metrics;

  const confirmedPallets = investigation.palletEvaluations
    .filter((p) => p.status === 'CONFIRMED')
    .map((p) => `${p.node.code} (${p.node.quantity.toLocaleString('en-US')} btl)`);
  const uncertainPallets = investigation.palletEvaluations
    .filter((p) => p.status === 'UNCERTAIN')
    .map((p) => `${p.node.code} (${p.node.quantity.toLocaleString('en-US')} btl)`);
  const clearedPallets = investigation.palletEvaluations
    .filter((p) => p.status === 'CLEARED')
    .map((p) => `${p.node.code} (${p.node.quantity.toLocaleString('en-US')} btl)`);

  const bodyAdf = {
    version: 1,
    type: 'doc',
    content: [
      buildAdfHeading(`LotLens Quality Decision Sign-Off — ${decisionRecord.label}`, 3),
      buildAdfParagraph(
        `Signed off by ${decisionRecord.decidedByName} at ${decisionRecord.decidedAt} for ${investigation.factoryName} (${investigation.productName}, defective lot ${investigation.defectiveLotCode}).`
      ),
      buildAdfBulletList([
        `Decision: ${decisionRecord.label}`,
        `Quality Manager Rationale: ${decisionRecord.rationale || 'Verified against live Confluence traceability logs.'}`,
        `Confirmed Recall Scope: ${m.confirmedBottles.toLocaleString('en-US')} bottles (${fmtUsd(m.confirmedRecallCostUsd)}) — Pallets: ${confirmedPallets.join(', ') || 'None'}`,
        `Uncertain / Pending Scope: ${m.uncertainBottles.toLocaleString('en-US')} bottles (${fmtUsd(m.avoidableRecallCostUsd)} avoidable exposure) — Pallets: ${uncertainPallets.join(', ') || 'None'}`,
        `Cleared / Safe to Ship: ${m.clearedBottles.toLocaleString('en-US')} bottles (${fmtUsd(m.alreadySavedCostUsd)} saved vs. ${fmtUsd(m.blanketRecallCostUsd)} blanket recall) — Pallets: ${clearedPallets.join(', ') || 'None'}`,
        `Confluence Log Completeness: ${m.completeRecordsCount}/${m.totalRecordsCount} production logs verified`,
      ]),
    ],
  };

  const resp = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${params.issueKey}/comment`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ body: bodyAdf }),
    });

  if (!resp.ok) {
    console.warn(`[LotLens] Failed to post audit comment on ${params.issueKey} (HTTP ${resp.status})`);
    return undefined;
  }

  const data = (await resp.json()) as JiraCommentResponse;
  return data.id;
}

/**
 * Fetches live Jira statuses for all linked verification tickets in parallel so proof cards
 * always reflect real shop-floor progress (e.g., To Do -> In Progress -> Done).
 */
export async function fetchLiveVerificationTasks(
  storedTasks: Record<string, VerificationTaskRef> | undefined,
  siteBaseUrl?: string
): Promise<Record<string, VerificationTaskRef>> {
  if (!storedTasks) {
    return {};
  }
  const entries = Object.entries(storedTasks);
  if (entries.length === 0) {
    return {};
  }

  const refreshed = await Promise.all(
    entries.map(async ([evidenceId, task]) => {
      const healedUrl = normalizeJiraIssueUrl(task.issueKey, task.issueUrl, siteBaseUrl);
      try {
        const liveIssue = await getJiraIssue(task.issueKey);
        return [
          evidenceId,
          {
            ...task,
            issueUrl: healedUrl,
            status: liveIssue.statusName ?? task.status ?? 'Open',
            assigneeName: liveIssue.assignee?.displayName ?? task.assigneeName,
            assigneeAccountId: liveIssue.assignee?.accountId ?? task.assigneeAccountId,
          },
        ] as const;
      } catch {
        return [evidenceId, { ...task, issueUrl: healedUrl }] as const;
      }
    })
  );

  return Object.fromEntries(refreshed);
}

/**
 * Posts a concise structured ADF comment on the Jira incident linking directly to the
 * published official Confluence Recall & Warehouse Quarantine Audit Report.
 */
export async function postAuditReportLinkComment(params: {
  issueKey: string;
  reportTitle: string;
  reportUrl: string;
  publishedByName: string;
  investigation: InvestigationResult;
}): Promise<string | undefined> {
  const m = params.investigation.metrics;
  const bodyAdf = {
    version: 1,
    type: 'doc',
    content: [
      buildAdfHeading('Official Recall & Quarantine Audit Report Published (Confluence)', 3),
      buildAdfParagraph(
        `Published by ${params.publishedByName} for ${params.investigation.factoryName} (${params.investigation.productName}, defective lot ${params.investigation.defectiveLotCode}).`
      ),
      buildAdfBulletList([
        `Report Title: ${params.reportTitle}`,
        `Scope Snapshot: ${m.confirmedBottles.toLocaleString('en-US')} confirmed (${fmtUsd(m.confirmedRecallCostUsd)}) · ${m.uncertainBottles.toLocaleString('en-US')} uncertain · ${m.clearedBottles.toLocaleString('en-US')} cleared (${fmtUsd(m.alreadySavedCostUsd)} saved)`,
      ]),
      buildAdfLinkParagraph('Open Official Confluence Audit Dossier', params.reportUrl),
    ],
  };

  const resp = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${params.issueKey}/comment`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ body: bodyAdf }),
    });

  if (!resp.ok) {
    console.warn(`[LotLens] Failed to post audit report link comment on ${params.issueKey} (HTTP ${resp.status})`);
    return undefined;
  }

  const data = (await resp.json()) as JiraCommentResponse;
  return data.id;
}

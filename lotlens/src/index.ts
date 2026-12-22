import Resolver from '@forge/resolver';
import { NeedsAuthenticationError } from '@forge/api';
import {
  ConfluencePageOption,
  ConfluenceSpaceOption,
  CustomInvestigationInput,
  IncidentSummaryItem,
  InvestigationResult,
  JiraProjectOption,
  PublishedAuditReportRef,
  QualityDecisionRecord,
  QualityDecisionType,
  SeedDemoInput,
  SeedDemoResult,
  SimulationResult,
  VerificationTaskRef,
} from './types/graph';
import {
  listConfluencePagesInSpace,
  listConfluenceSpaces,
} from './services/confluenceService';
import {
  createCustomInvestigation,
  seedDemoScenario,
} from './services/demoSeeder';
import {
  extractSiteOrigin,
  getCurrentJiraUser,
  getJiraIssue,
  listJiraProjects,
  resolveSiteBaseUrl,
} from './services/jiraService';
import { IncidentNotConfiguredError, listVisibleIncidents } from './services/incidentAccess';
import { deleteIncidentTopology } from './services/storageService';
import {
  analyzeGraphAction,
  createVerificationTaskAction,
  executeCounterfactualSimulation,
  executeCreateVerificationTask,
  executeLiveInvestigation,
  executePublishAuditReport,
  executeRecordQualityDecision,
  executeRecordVerifiedProof,
  executeUpdateEconomics,
  findProofOwnerAction,
  simulateResolutionAction,
} from './rovo/actions';

const resolver = new Resolver();

export interface BootstrapOptionsResponse {
  projects: JiraProjectOption[];
  spaces: ConfluenceSpaceOption[];
  currentUserName?: string;
  siteBaseUrl?: string;
  activeIssueKey?: string;
  incidents: IncidentSummaryItem[];
  warnings: string[];
}

export interface IssueInvestigationResponse {
  configured: boolean;
  issueKey: string;
  siteBaseUrl?: string;
  investigation?: InvestigationResult;
  incidents?: IncidentSummaryItem[];
  activeIncidentKey?: string;
  spaces?: ConfluenceSpaceOption[];
}

interface ResolverContextShape {
  cloudId?: string;
  siteUrl?: string;
  extension?: {
    issue?: {
      key?: string;
    };
  };
}

function getContextIssueKey(context: unknown): string | undefined {
  const ctx = context as ResolverContextShape | undefined;
  return ctx?.extension?.issue?.key;
}

function getContextCloudId(context: unknown): string | undefined {
  const ctx = context as ResolverContextShape | undefined;
  return ctx?.cloudId;
}

function getContextSiteUrl(context: unknown): string | undefined {
  const ctx = context as ResolverContextShape | undefined;
  return extractSiteOrigin(ctx?.siteUrl);
}

function isNeedsAuthenticationError(err: unknown): boolean {
  if (err instanceof NeedsAuthenticationError) {
    return true;
  }
  if (err && typeof err === 'object') {
    const rec = err as { name?: string; code?: string; message?: string };
    if (
      rec.name === 'NEEDS_AUTHENTICATION_ERR' ||
      rec.code === 'NEEDS_AUTHENTICATION_ERR' ||
      (typeof rec.message === 'string' && rec.message.includes('NEEDS_AUTHENTICATION_ERR'))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Loads Jira projects, Confluence spaces, and tracked LotLens incidents for the Global Page
 * and Investigation Builder controls.
 */
resolver.define<void, BootstrapOptionsResponse>('getBootstrapOptions', async ({ context }) => {
  const contextSiteUrl = getContextSiteUrl(context);
  console.log('[LotLens] getBootstrapOptions invoked');
  const warnings: string[] = [];

  const [projectsResult, spacesResult, userResult, indexResult] = await Promise.allSettled([
    listJiraProjects(),
    listConfluenceSpaces(),
    getCurrentJiraUser(),
    listVisibleIncidents(),
  ]);

  // Re-throw NeedsAuthenticationError so Jira immediately displays the native "Allow access" OAuth consent prompt
  for (const r of [projectsResult, spacesResult, userResult, indexResult]) {
    if (r.status === 'rejected' && isNeedsAuthenticationError(r.reason)) {
      console.log('[LotLens] Propagating NeedsAuthenticationError for user consent');
      throw r.reason;
    }
  }

  const projects = projectsResult.status === 'fulfilled' ? projectsResult.value : [];
  if (projectsResult.status === 'rejected') {
    console.warn('[LotLens] listJiraProjects rejected:', projectsResult.reason);
    warnings.push(
      `Jira projects: ${projectsResult.reason instanceof Error ? projectsResult.reason.message : String(projectsResult.reason)}`
    );
  }

  const spaces = spacesResult.status === 'fulfilled' ? spacesResult.value.spaces : [];
  if (spacesResult.status === 'rejected') {
    console.warn('[LotLens] listConfluenceSpaces rejected:', spacesResult.reason);
    warnings.push(
      `Confluence spaces: ${spacesResult.reason instanceof Error ? spacesResult.reason.message : String(spacesResult.reason)}`
    );
  }

  const currentUser = userResult.status === 'fulfilled' ? userResult.value : undefined;
  const index = indexResult.status === 'fulfilled' ? indexResult.value : { incidents: [] };
  if (indexResult.status === 'rejected') {
    console.warn('[LotLens] listVisibleIncidents rejected:', indexResult.reason);
    warnings.push(
      `LotLens incidents: ${indexResult.reason instanceof Error ? indexResult.reason.message : String(indexResult.reason)}`
    );
  }
  const confluenceOrigin =
    spacesResult.status === 'fulfilled'
      ? extractSiteOrigin(spacesResult.value.confluenceBaseUrl)
      : undefined;
  const resolvedSiteBaseUrl =
    contextSiteUrl ?? confluenceOrigin ?? (await resolveSiteBaseUrl());

  console.log(
    `[LotLens] getBootstrapOptions returning ${projects.length} projects, ${spaces.length} spaces, ${index.incidents.length} incidents`
  );

  return {
    projects,
    spaces,
    currentUserName: currentUser?.displayName,
    siteBaseUrl: resolvedSiteBaseUrl,
    activeIssueKey: index.activeIssueKey,
    incidents: index.incidents,
    warnings,
  };
});

/**
 * Lists existing pages inside a Confluence space so judges and users can link
 * their own real Confluence pages into a custom production DAG.
 */
resolver.define<{ spaceId: string }, { pages: ConfluencePageOption[] }>(
  'listSpacePages',
  async ({ payload, context }) => {
    if (!payload?.spaceId) {
      return { pages: [] };
    }
    const siteBaseUrl = await resolveSiteBaseUrl(getContextSiteUrl(context));
    const pages = await listConfluencePagesInSpace(payload.spaceId, siteBaseUrl);
    return { pages };
  }
);

/**
 * Runs a live investigation for the current Jira Issue Panel (or selected Global Page incident).
 * Returns updated `incidents` in the same payload to avoid redundant Forge invocations.
 */
resolver.define<{ issueKey?: string }, IssueInvestigationResponse>(
  'getInvestigation',
  async ({ payload, context }) => {
    const issueKey = payload?.issueKey ?? getContextIssueKey(context) ?? '';
    const cloudId = getContextCloudId(context);
    const siteUrl = getContextSiteUrl(context);
    console.log(`[LotLens] getInvestigation invoked for issueKey="${issueKey}"`);

    try {
      const { investigation, incidents, siteBaseUrl } = await executeLiveInvestigation({
        issueKey: issueKey || undefined,
        cloudId,
        siteUrl,
      });

      return {
        configured: true,
        issueKey: investigation.incidentIssueKey,
        siteBaseUrl,
        investigation,
        incidents,
      };
    } catch (err) {
      if (isNeedsAuthenticationError(err)) {
        throw err;
      }
      if (err instanceof IncidentNotConfiguredError) {
        const [spacesRes, indexRes] = await Promise.allSettled([
          listConfluenceSpaces(),
          listVisibleIncidents(),
        ]);
        for (const r of [spacesRes, indexRes]) {
          if (r.status === 'rejected' && isNeedsAuthenticationError(r.reason)) {
            throw r.reason;
          }
        }

        return {
          configured: false,
          issueKey,
          siteBaseUrl:
            siteUrl ??
            (spacesRes.status === 'fulfilled'
              ? extractSiteOrigin(spacesRes.value.confluenceBaseUrl)
              : undefined) ??
            (await resolveSiteBaseUrl()),
          activeIncidentKey:
            indexRes.status === 'fulfilled' ? indexRes.value.activeIssueKey : undefined,
          incidents: indexRes.status === 'fulfilled' ? indexRes.value.incidents : [],
          spaces: spacesRes.status === 'fulfilled' ? spacesRes.value.spaces : [],
        };
      }
      throw err;
    }
  }
);

/**
 * One-Click Demo Seeder (SunPeak Beverages — Plant #04, Lot B17):
 * Creates a real Jira incident + 4 real Confluence v2 production log pages + KVS topology,
 * then immediately returns the live investigation and updated incident index.
 */
resolver.define<
  SeedDemoInput,
  { seed: SeedDemoResult; investigation: InvestigationResult; incidents: IncidentSummaryItem[] }
>('seedDemoScenario', async ({ payload, context }) => {
  const cloudId = getContextCloudId(context);
  const siteUrl = getContextSiteUrl(context);
  const seed = await seedDemoScenario({
    projectKey: payload?.projectKey,
    spaceId: payload?.spaceId,
    existingIssueKey: payload?.existingIssueKey,
    siteUrl,
  });

  const { investigation, incidents } = await executeLiveInvestigation({
    issueKey: seed.incidentIssueKey,
    cloudId,
    siteUrl,
  });

  return { seed, investigation, incidents };
});

/**
 * Custom Quality Investigation Builder:
 * Supports any facility, product, supplier, defective/clean lot codes, custom recall unit cost,
 * and either tailored Confluence log generation OR linking existing real Confluence pages.
 */
resolver.define<
  CustomInvestigationInput,
  { seed: SeedDemoResult; investigation: InvestigationResult; incidents: IncidentSummaryItem[] }
>('createCustomInvestigation', async ({ payload, context }) => {
  const cloudId = getContextCloudId(context);
  const siteUrl = getContextSiteUrl(context);
  const seed = await createCustomInvestigation({ ...payload, siteUrl });

  const { investigation, incidents } = await executeLiveInvestigation({
    issueKey: seed.incidentIssueKey,
    cloudId,
    siteUrl,
  });

  return { seed, investigation, incidents };
});

/**
 * Updates recall unit cost (USD) or prior defect probability on an active investigation
 * and recalculates VOI + financial exposure live.
 */
resolver.define<
  { issueKey: string; unitRecallCostUsd?: number; priorDefectProbability?: number },
  { investigation: InvestigationResult; incidents: IncidentSummaryItem[] }
>('updateEconomics', async ({ payload, context }) => {
  const cloudId = getContextCloudId(context);
  const issueKey = payload?.issueKey ?? getContextIssueKey(context) ?? '';
  if (!issueKey) {
    throw new Error('Incident issueKey is required to update recall parameters.');
  }
  return executeUpdateEconomics({
    issueKey,
    unitRecallCostUsd: payload.unitRecallCostUsd,
    priorDefectProbability: payload.priorDefectProbability,
    cloudId,
    siteUrl: getContextSiteUrl(context),
  });
});

/**
 * Interactive counterfactual What-If simulator: tests hypothetical lot outcomes
 * without writing to Confluence or Jira.
 */
resolver.define<
  { issueKey: string; evidenceId: string; candidateLot: string },
  SimulationResult
>('simulateResolution', async ({ payload, context }) => {
  if (!payload?.evidenceId || !payload?.candidateLot) {
    throw new Error('Both `evidenceId` and `candidateLot` are required to run a simulation.');
  }
  return executeCounterfactualSimulation({
    issueKey: payload.issueKey,
    evidenceId: payload.evidenceId,
    candidateLot: payload.candidateLot,
    siteUrl: getContextSiteUrl(context),
  });
});

/**
 * Creates a real linked Jira verification ticket assigned to the discovered proof owner
 * with a direct link to the incomplete Confluence page.
 */
resolver.define<
  { issueKey: string; evidenceId: string; assigneeAccountId?: string },
  { alreadyExists: boolean; task: VerificationTaskRef }
>('createVerificationTask', async ({ payload, context }) => {
  const cloudId = getContextCloudId(context);
  const siteUrl = getContextSiteUrl(context);
  const issueKey = payload?.issueKey ?? getContextIssueKey(context);
  const result = await executeCreateVerificationTask({
    issueKey,
    evidenceId: payload?.evidenceId,
    assigneeAccountId: payload?.assigneeAccountId,
    cloudId,
    siteUrl,
  });
  return {
    alreadyExists: result.alreadyExists,
    task: result.task,
  };
});

/**
 * Records an explicit human-in-the-loop Quality Manager sign-off decision and optionally posts
 * a permanent structured ADF Audit Report comment onto the Jira incident.
 */
resolver.define<
  {
    issueKey: string;
    decision: QualityDecisionType;
    rationale: string;
    postJiraComment: boolean;
  },
  {
    decisionRecord: QualityDecisionRecord;
    investigation: InvestigationResult;
    incidents: IncidentSummaryItem[];
  }
>('recordQualityDecision', async ({ payload, context }) => {
  const cloudId = getContextCloudId(context);
  const issueKey = payload?.issueKey ?? getContextIssueKey(context) ?? '';
  if (!issueKey || !payload?.decision) {
    throw new Error('Both `issueKey` and `decision` are required for Quality Sign-Off.');
  }
  return executeRecordQualityDecision({
    issueKey,
    decision: payload.decision,
    rationale: payload.rationale ?? '',
    postJiraComment: payload.postJiraComment !== false,
    cloudId,
    siteUrl: getContextSiteUrl(context),
  });
});

/**
 * Writes a verified shop-floor lot code back to the real Confluence shift log page (v2 PUT)
 * and immediately re-analyzes the production DAG live.
 */
resolver.define<
  {
    issueKey?: string;
    nodeId: string;
    verifiedLotCode: string;
    verificationNote?: string;
  },
  {
    updatedPage: { pageId: string; title: string; url: string; versionNumber: number };
    verifiedLotCode: string;
    investigation: InvestigationResult;
    incidents: IncidentSummaryItem[];
  }
>('recordVerifiedProof', async ({ payload, context }) => {
  const cloudId = getContextCloudId(context);
  const siteUrl = getContextSiteUrl(context);
  const issueKey = payload?.issueKey ?? getContextIssueKey(context) ?? '';
  if (!issueKey || !payload?.nodeId || !payload?.verifiedLotCode) {
    throw new Error('`issueKey`, `nodeId`, and `verifiedLotCode` are required to record proof.');
  }
  return executeRecordVerifiedProof({
    issueKey,
    nodeId: payload.nodeId,
    verifiedLotCode: payload.verifiedLotCode,
    verificationNote: payload.verificationNote,
    cloudId,
    siteUrl,
  });
});

/**
 * Publishes an official compliance-ready Recall & Warehouse Quarantine Audit Report page
 * directly to Confluence (v2) and links it in a Jira comment on the incident.
 */
resolver.define<
  { issueKey?: string },
  {
    auditReport: PublishedAuditReportRef;
    investigation: InvestigationResult;
    incidents: IncidentSummaryItem[];
  }
>('publishAuditReport', async ({ payload, context }) => {
  const cloudId = getContextCloudId(context);
  const siteUrl = getContextSiteUrl(context);
  const issueKey = payload?.issueKey ?? getContextIssueKey(context) ?? '';
  if (!issueKey) {
    throw new Error('`issueKey` is required to publish the Confluence audit report.');
  }
  return executePublishAuditReport({
    issueKey,
    cloudId,
    siteUrl,
  });
});

/**
 * Deletes an incident topology from Forge Storage and returns the updated index.
 */
resolver.define<{ issueKey: string }, { activeIssueKey?: string; incidents: IncidentSummaryItem[] }>(
  'deleteIncident',
  async ({ payload }) => {
    if (payload?.issueKey) {
      // Throws when the current user may not view the Jira issue
      await getJiraIssue(payload.issueKey);
      await deleteIncidentTopology(payload.issueKey);
    }
    return listVisibleIncidents();
  }
);

/**
 * Lists all tracked LotLens incidents for the multi-incident dashboard.
 */
resolver.define<void, { activeIssueKey?: string; incidents: IncidentSummaryItem[] }>(
  'listIncidents',
  async () => listVisibleIncidents()
);

// Export UI Kit resolver handler and Rovo Agent / Atlassian MCP action handlers referenced in manifest.yml
export const handler = resolver.getDefinitions();
export {
  analyzeGraphAction,
  findProofOwnerAction,
  simulateResolutionAction,
  createVerificationTaskAction,
};

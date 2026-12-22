import Resolver from '@forge/resolver';
import {
  ConfluenceSpaceOption,
  IncidentSummaryItem,
  InvestigationResult,
  JiraProjectOption,
  SeedDemoInput,
  SeedDemoResult,
  SimulationResult,
  VerificationTaskRef,
} from './types/graph';
import { listConfluenceSpaces } from './services/confluenceService';
import { seedFasoMangueDemo } from './services/demoSeeder';
import { getCurrentJiraUser, listJiraProjects } from './services/jiraService';
import { listIncidentSummaries } from './services/storageService';
import {
  analyzeGraphAction,
  createVerificationTaskAction,
  executeCounterfactualSimulation,
  executeCreateVerificationTask,
  executeLiveInvestigation,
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
  activeIncidentKey?: string;
  spaces?: ConfluenceSpaceOption[];
}

interface ResolverContextShape {
  cloudId?: string;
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

/**
 * Loads Jira projects, Confluence spaces, and tracked LotLens incidents for the Global Page
 * and Demo Seeder configuration controls.
 */
resolver.define<void, BootstrapOptionsResponse>('getBootstrapOptions', async () => {
  const warnings: string[] = [];

  const [projectsResult, spacesResult, userResult, indexResult] = await Promise.allSettled([
    listJiraProjects(),
    listConfluenceSpaces(),
    getCurrentJiraUser(),
    listIncidentSummaries(),
  ]);

  const projects = projectsResult.status === 'fulfilled' ? projectsResult.value : [];
  if (projectsResult.status === 'rejected') {
    warnings.push(`Projets Jira : ${projectsResult.reason instanceof Error ? projectsResult.reason.message : String(projectsResult.reason)}`);
  }

  const spaces = spacesResult.status === 'fulfilled' ? spacesResult.value.spaces : [];
  if (spacesResult.status === 'rejected') {
    warnings.push(`Espaces Confluence : ${spacesResult.reason instanceof Error ? spacesResult.reason.message : String(spacesResult.reason)}`);
  }

  const currentUser = userResult.status === 'fulfilled' ? userResult.value : undefined;
  const index =
    indexResult.status === 'fulfilled' ? indexResult.value : { incidents: [] };

  return {
    projects,
    spaces,
    currentUserName: currentUser?.displayName,
    siteBaseUrl: currentUser?.siteBaseUrl,
    activeIssueKey: index.activeIssueKey,
    incidents: index.incidents,
    warnings,
  };
});

/**
 * Runs a live investigation for the current Jira Issue Panel (or a specific incident selected on Global Page).
 * Reads real Confluence v2 pages, propagates tri-state statuses, ranks missing evidence by VOI,
 * and queries Atlassian Teamwork Graph for proof owners.
 */
resolver.define<{ issueKey?: string; strictIssueMatch?: boolean }, IssueInvestigationResponse>(
  'getInvestigation',
  async ({ payload, context }) => {
    const issueKey = payload?.issueKey ?? getContextIssueKey(context) ?? '';
    const cloudId = getContextCloudId(context);
    const strictIssueMatch = payload?.strictIssueMatch ?? Boolean(getContextIssueKey(context));

    try {
      const { investigation, siteBaseUrl } = await executeLiveInvestigation({
        issueKey: issueKey || undefined,
        cloudId,
        strictIssueMatch,
      });

      return {
        configured: true,
        issueKey: investigation.incidentIssueKey,
        siteBaseUrl,
        investigation,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.startsWith('NOT_CONFIGURED:') || message.includes('Aucun incident LotLens configuré')) {
        const [spacesRes, indexRes, userRes] = await Promise.allSettled([
          listConfluenceSpaces(),
          listIncidentSummaries(),
          getCurrentJiraUser(),
        ]);

        return {
          configured: false,
          issueKey,
          siteBaseUrl: userRes.status === 'fulfilled' ? userRes.value.siteBaseUrl : undefined,
          activeIncidentKey:
            indexRes.status === 'fulfilled' ? indexRes.value.activeIssueKey : undefined,
          spaces: spacesRes.status === 'fulfilled' ? spacesRes.value.spaces : [],
        };
      }
      throw err;
    }
  }
);

/**
 * One-Click Demo Seeder (FasoMangue Bobo-Dioulasso — Lot B17):
 * Creates the real Jira incident (or attaches to current issue) + 4 real Confluence v2 pages
 * + saves DAG topology in Forge KVS, then immediately returns the live investigation.
 */
resolver.define<
  SeedDemoInput,
  { seed: SeedDemoResult; investigation: InvestigationResult }
>('seedDemoScenario', async ({ payload, context }) => {
  const cloudId = getContextCloudId(context);
  const existingIssueKey = payload?.existingIssueKey;
  const seed = await seedFasoMangueDemo({
    projectKey: payload?.projectKey,
    spaceId: payload?.spaceId,
    existingIssueKey,
  });

  const { investigation } = await executeLiveInvestigation({
    issueKey: seed.incidentIssueKey,
    cloudId,
    strictIssueMatch: true,
  });

  return { seed, investigation };
});

/**
 * Interactive counterfactual What-If simulator: tests hypothetical B16 vs B17 outcomes
 * without writing to Confluence or Jira.
 */
resolver.define<
  { issueKey: string; evidenceId: string; candidateLot: string },
  SimulationResult
>('simulateResolution', async ({ payload }) => {
  if (!payload?.evidenceId || !payload?.candidateLot) {
    throw new Error('Paramètres `evidenceId` et `candidateLot` requis pour la simulation.');
  }
  return executeCounterfactualSimulation({
    issueKey: payload.issueKey,
    evidenceId: payload.evidenceId,
    candidateLot: payload.candidateLot,
  });
});

/**
 * Creates a real linked Jira verification ticket assigned to the Teamwork Graph owner
 * with direct link to the incomplete Confluence page.
 */
resolver.define<
  { issueKey: string; evidenceId: string; assigneeAccountId?: string },
  { alreadyExists: boolean; task: VerificationTaskRef }
>('createVerificationTask', async ({ payload, context }) => {
  const cloudId = getContextCloudId(context);
  const issueKey = payload?.issueKey ?? getContextIssueKey(context);
  const result = await executeCreateVerificationTask({
    issueKey,
    evidenceId: payload?.evidenceId,
    assigneeAccountId: payload?.assigneeAccountId,
    cloudId,
  });
  return {
    alreadyExists: result.alreadyExists,
    task: result.task,
  };
});

/**
 * Lists all tracked LotLens incidents for the multi-incident dashboard.
 */
resolver.define<void, { activeIssueKey?: string; incidents: IncidentSummaryItem[] }>(
  'listIncidents',
  async () => listIncidentSummaries()
);

// Export UI Kit resolver handler and Rovo Agent / MCP action handlers referenced in manifest.yml
export const handler = resolver.getDefinitions();
export {
  analyzeGraphAction,
  findProofOwnerAction,
  simulateResolutionAction,
  createVerificationTaskAction,
};

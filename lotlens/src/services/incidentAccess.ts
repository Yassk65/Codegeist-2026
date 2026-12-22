import { IncidentTopology } from '../types/graph';
import { getJiraIssue, JiraIssueSummary, listViewableIssueKeys } from './jiraService';
import {
  getIncidentTopology,
  IncidentIndexRecord,
  listIncidentSummaries,
} from './storageService';

/**
 * Forge Storage is shared by the whole installation and knows nothing about Jira permissions.
 * Everything LotLens stores about an incident (plant, product, lots, decisions) must therefore
 * be read through this module, which first asks Jira, as the current user, whether that user
 * may view the incident issue.
 */

/** The user may look, but there is no LotLens investigation to show. */
export class IncidentNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IncidentNotConfiguredError';
  }
}

export interface LoadedIncident {
  topology: IncidentTopology;
  /** The Jira issue when it was already fetched for the permission check. */
  issue?: JiraIssueSummary;
}

/** Drops every incident whose Jira issue the current user cannot view. */
export async function filterVisibleIncidents(
  index: IncidentIndexRecord
): Promise<IncidentIndexRecord> {
  const viewable = await listViewableIssueKeys(index.incidents.map((i) => i.incidentIssueKey));
  const incidents = index.incidents.filter((i) =>
    viewable.has(i.incidentIssueKey.toUpperCase())
  );
  const isActiveVisible =
    index.activeIssueKey !== undefined && viewable.has(index.activeIssueKey.toUpperCase());
  return {
    activeIssueKey: isActiveVisible ? index.activeIssueKey : incidents[0]?.incidentIssueKey,
    incidents,
  };
}

export async function listVisibleIncidents(): Promise<IncidentIndexRecord> {
  return filterVisibleIncidents(await listIncidentSummaries());
}

/**
 * Loads the incident a request is about, after checking the user's Jira access.
 *
 * - `issueKey` was asked for explicitly: use exactly that incident or fail. Falling back to
 *   another incident could show, or worse modify, the wrong recall.
 * - `contextIssueKey` is only the Jira issue the user happens to have open (Rovo chat): use it
 *   when it has an investigation, otherwise continue with the latest active incident.
 */
export async function loadIncident(target: {
  issueKey?: string;
  contextIssueKey?: string;
}): Promise<LoadedIncident> {
  if (target.issueKey) {
    // Permission first, so that the answer never reveals which restricted issues are tracked
    const issue = await getJiraIssue(target.issueKey);
    const topology = await getIncidentTopology(target.issueKey);
    if (!topology) {
      throw new IncidentNotConfiguredError(
        `Jira issue ${target.issueKey} has no LotLens investigation. Check the issue key, or attach a production lineage to it in Jira first.`
      );
    }
    return { topology, issue };
  }

  if (target.contextIssueKey) {
    const topology = await getIncidentTopology(target.contextIssueKey);
    if (topology) {
      return { topology, issue: await getJiraIssue(target.contextIssueKey) };
    }
  }

  const index = await listVisibleIncidents();
  const candidateKeys = new Set([
    ...(index.activeIssueKey ? [index.activeIssueKey] : []),
    ...index.incidents.map((i) => i.incidentIssueKey),
  ]);
  for (const key of candidateKeys) {
    const topology = await getIncidentTopology(key);
    if (topology) {
      return { topology };
    }
  }
  throw new IncidentNotConfiguredError(
    'No LotLens incident is available to you on this site yet. Load the sample scenario or create an investigation in Jira.'
  );
}

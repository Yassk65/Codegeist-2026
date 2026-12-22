import api from '@forge/api';
import {
  GraphNode,
  IncidentTopology,
  OwnerInfo,
  ParsedConfluenceRecord,
  RankedMissingEvidence,
} from '../types/graph';
import { getConfluencePageVersions } from './confluenceService';
import {
  getCurrentJiraUser,
  getJiraIssue,
  getJiraUserByAccountId,
  JiraIssueSummary,
  JiraUserSummary,
} from './jiraService';

interface GraphQLPayload {
  data?: Record<string, unknown> | null;
  errors?: Array<{ message?: string }>;
}

interface TwgUserContentEdge {
  node?: {
    __typename?: string;
    id?: string;
    title?: string;
  } | null;
}

interface TwgTeamEdge {
  node?: {
    id?: string;
    displayName?: string;
    name?: string;
  } | null;
}

interface TwgProbeResult {
  executed: boolean;
  matchedOnPage: boolean;
  matchedOnSpaceTeam: boolean;
  teamName?: string;
  signals: string[];
  fallbackReason?: string;
}

/**
 * Executes real Atlassian Teamwork Graph GraphQL curated queries via
 * `api.asUser().requestTeamworkGraph(...)`.
 *
 * Uses official curated queries (`atlassianUserContent` and `atlassianTeamsBySpace`)
 * to verify user-to-Confluence-page ownership/activity and team ownership in the graph.
 * Fails gracefully with an explicit diagnostic reason when TWG Preview is disabled,
 * permissions are not granted, or newly created pages have not yet been indexed.
 */
async function queryTeamworkGraphSignals(params: {
  candidateAccountId?: string;
  pageId?: string;
  spaceId?: string;
  cloudId?: string;
}): Promise<TwgProbeResult> {
  const signals: string[] = [];
  let executed = false;
  let matchedOnPage = false;
  let matchedOnSpaceTeam = false;
  let teamName: string | undefined;
  const failureNotes: string[] = [];

  // 1. Curated Query: atlassianUserContent (checks recent CREATED / WATCHED / MENTIONED Confluence pages)
  if (params.candidateAccountId) {
    const userAri = `ari:cloud:identity::user/${params.candidateAccountId}`;
    const userContentQuery = `
      query LotLensUserContent($userId: ID!, $since: String!) {
        atlassianUserContent(
          userId: $userId
          roles: [CREATED, WATCHED, MENTIONED]
          since: $since
          first: 25
        ) {
          edges {
            node {
              __typename
              ... on ConfluencePage {
                id
                title
              }
            }
          }
        }
      }
    `;

    try {
      executed = true;
      const resp = await api.asUser().requestTeamworkGraph(userContentQuery, {
        userId: userAri,
        since: 'P30D',
      });

      if (resp.ok) {
        const payload = (await resp.json()) as GraphQLPayload;
        if (payload.errors && payload.errors.length > 0) {
          failureNotes.push(
            `TWG atlassianUserContent: ${payload.errors[0].message ?? 'erreur GraphQL'}`
          );
        } else {
          const connection = payload.data?.atlassianUserContent as
            | { edges?: TwgUserContentEdge[] }
            | undefined;
          const edges = connection?.edges ?? [];
          const matchingEdge = edges.find((edge) => {
            const nodeId = edge.node?.id ?? '';
            return Boolean(params.pageId && nodeId.endsWith(`/${params.pageId}`));
          });
          if (matchingEdge?.node) {
            matchedOnPage = true;
            signals.push(
              `Teamwork Graph (atlassianUserContent) confirme la relation active avec la page Confluence « ${matchingEdge.node.title ?? params.pageId} ».`
            );
          } else if (edges.length > 0) {
            signals.push(
              `Teamwork Graph interrogé (${edges.length} contenus récents analysés ; page ${params.pageId ?? 'n/a'} non encore indexée).`
            );
            failureNotes.push(
              'Page Confluence créée récemment, en attente d’indexation asynchrone dans Teamwork Graph.'
            );
          } else {
            failureNotes.push(
              'Aucun lien utilisateur-page retourné par atlassianUserContent (indexation en cours ou périmètre restreint).'
            );
          }
        }
      } else {
        failureNotes.push(`Teamwork Graph HTTP ${resp.status} sur atlassianUserContent.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failureNotes.push(`Teamwork Graph indisponible (${msg.slice(0, 120)}).`);
    }
  }

  // 2. Curated Query: atlassianTeamsBySpace (discovers owning Atlassian Team linked to the Confluence space)
  if (params.cloudId && params.spaceId) {
    const spaceAri = `ari:cloud:confluence:${params.cloudId}:space/${params.spaceId}`;
    const teamsBySpaceQuery = `
      query LotLensTeamsBySpace($spaceAri: ID!) {
        atlassianTeamsBySpace(spaceAri: $spaceAri, first: 5) {
          edges {
            node {
              id
              displayName
            }
          }
        }
      }
    `;

    try {
      executed = true;
      const resp = await api.asUser().requestTeamworkGraph(teamsBySpaceQuery, {
        spaceAri,
      });
      if (resp.ok) {
        const payload = (await resp.json()) as GraphQLPayload;
        if (!payload.errors?.length) {
          const connection = payload.data?.atlassianTeamsBySpace as
            | { edges?: TwgTeamEdge[] }
            | undefined;
          const firstTeam = connection?.edges?.find((e) => e.node?.displayName)?.node;
          if (firstTeam?.displayName) {
            matchedOnSpaceTeam = true;
            teamName = firstTeam.displayName;
            signals.push(
              `Teamwork Graph (atlassianTeamsBySpace) rattache l'espace Confluence à l'équipe « ${firstTeam.displayName} ».`
            );
          }
        }
      }
    } catch {
      // Non-blocking secondary enrichment query
    }
  }

  return {
    executed,
    matchedOnPage,
    matchedOnSpaceTeam,
    teamName,
    signals,
    fallbackReason: failureNotes.length > 0 ? failureNotes.join(' ') : undefined,
  };
}

/**
 * Resolves the most credible owner of a missing production proof by combining:
 * 1. Real Atlassian Teamwork Graph GraphQL queries (`atlassianUserContent` + `atlassianTeamsBySpace`),
 * 2. Confluence REST API v2 page version history & author metadata (documented fallback),
 * 3. Jira incident assignee / reporter context (secondary fallback),
 * 4. Operator hint extracted from the Confluence production log (tertiary fallback).
 */
export async function resolveProofOwner(params: {
  topology: IncidentTopology;
  node: GraphNode;
  record?: ParsedConfluenceRecord;
  cloudId?: string;
  cachedIssue?: JiraIssueSummary;
  cachedCurrentUser?: JiraUserSummary;
}): Promise<OwnerInfo> {
  const { topology, node, record, cloudId } = params;

  // Gather candidate Atlassian accountId from Confluence page version / author metadata first
  let primaryAccountId = record?.lastUpdatedByAccountId ?? record?.authorAccountId;
  const versionSignals: string[] = [];

  if (record?.pageId) {
    try {
      const versions = await getConfluencePageVersions(record.pageId);
      if (versions.length > 0) {
        const latest = versions[0];
        if (!primaryAccountId && latest.authorId) {
          primaryAccountId = latest.authorId;
        }
        versionSignals.push(
          `Dernière version Confluence v${latest.number}${latest.createdAt ? ` (${latest.createdAt.slice(0, 16).replace('T', ' ')} UTC)` : ''}.`
        );
      }
    } catch {
      // Proceed with available metadata
    }
  }

  let issueContext = params.cachedIssue;
  if (!issueContext) {
    try {
      issueContext = await getJiraIssue(topology.incidentIssueKey);
    } catch {
      // Optional context
    }
  }

  let currentUser = params.cachedCurrentUser;
  if (!currentUser) {
    try {
      currentUser = await getCurrentJiraUser();
    } catch {
      // Optional context
    }
  }

  const candidateAccountId =
    primaryAccountId ??
    issueContext?.assignee?.accountId ??
    issueContext?.reporter?.accountId ??
    currentUser?.accountId;

  // Step 1: Execute real Teamwork Graph GraphQL query
  const twg = await queryTeamworkGraphSignals({
    candidateAccountId,
    pageId: record?.pageId ?? node.confluencePageId,
    spaceId: topology.confluenceSpaceId,
    cloudId,
  });

  // Resolve display profile for the candidate Atlassian account
  let resolvedUser: JiraUserSummary | null = null;
  if (candidateAccountId) {
    if (currentUser && currentUser.accountId === candidateAccountId) {
      resolvedUser = currentUser;
    } else if (issueContext?.assignee?.accountId === candidateAccountId) {
      resolvedUser = {
        accountId: issueContext.assignee.accountId,
        displayName: issueContext.assignee.displayName,
        emailAddress: issueContext.assignee.emailAddress,
      };
    } else if (issueContext?.reporter?.accountId === candidateAccountId) {
      resolvedUser = {
        accountId: issueContext.reporter.accountId,
        displayName: issueContext.reporter.displayName,
        emailAddress: issueContext.reporter.emailAddress,
      };
    } else {
      resolvedUser = await getJiraUserByAccountId(candidateAccountId);
    }
  }

  const operatorRole =
    record?.operatorMention ??
    (node.ownerHint ? `${node.ownerHint.role} (${node.ownerHint.department})` : undefined);

  // Case A: Direct match confirmed in Atlassian Teamwork Graph
  if ((twg.matchedOnPage || twg.matchedOnSpaceTeam) && resolvedUser) {
    return {
      accountId: resolvedUser.accountId,
      displayName: resolvedUser.displayName,
      email: resolvedUser.emailAddress,
      role: twg.teamName
        ? `${twg.teamName}${operatorRole ? ` · ${operatorRole}` : ''}`
        : operatorRole,
      source: 'TEAMWORK_GRAPH',
      confidence: twg.matchedOnPage ? 'HIGH' : 'MEDIUM',
      rationale: twg.matchedOnPage
        ? `Confirmé via Atlassian Teamwork Graph comme contributeur actif du registre ${node.code}.`
        : `Identifié via Atlassian Teamwork Graph (équipe « ${twg.teamName} » liée à l'espace Confluence).`,
      signals: [...twg.signals, ...versionSignals],
      twgQueryExecuted: true,
    };
  }

  // Case B: Graceful Fallback #1 — Confluence page author / last editor metadata
  if (primaryAccountId && resolvedUser) {
    return {
      accountId: resolvedUser.accountId,
      displayName: resolvedUser.displayName,
      email: resolvedUser.emailAddress,
      role: operatorRole,
      source: 'CONFLUENCE_FALLBACK',
      confidence: 'HIGH',
      rationale: `Dernier éditeur / auteur du registre Confluence ${node.code} (fallback documenté après requête Teamwork Graph).`,
      signals: [
        ...twg.signals,
        ...versionSignals,
        ...(operatorRole ? [`Rôle atelier indiqué dans le registre : ${operatorRole}.`] : []),
      ],
      twgQueryExecuted: twg.executed,
      twgFallbackReason:
        twg.fallbackReason ??
        'Requête Teamwork Graph exécutée sans liaison indexée ; fallback sur les métadonnées Confluence v2.',
    };
  }

  // Case C: Graceful Fallback #2 — Jira incident assignee / reporter / current user
  if (resolvedUser) {
    return {
      accountId: resolvedUser.accountId,
      displayName: resolvedUser.displayName,
      email: resolvedUser.emailAddress,
      role: operatorRole,
      source: 'JIRA_FALLBACK',
      confidence: 'MEDIUM',
      rationale: `Responsable Jira lié à l'incident ${topology.incidentIssueKey} (fallback après Teamwork Graph et Confluence).`,
      signals: [
        ...twg.signals,
        `Ticket Jira parent ${topology.incidentIssueKey} utilisé comme contexte d'assignation.`,
        ...(operatorRole ? [`Contact atelier indiqué dans le registre : ${operatorRole}.`] : []),
      ],
      twgQueryExecuted: twg.executed,
      twgFallbackReason: twg.fallbackReason,
    };
  }

  // Case D: Graceful Fallback #3 — Operator hint from Confluence log or topology
  return {
    displayName: record?.operatorMention ?? node.ownerHint?.fallbackName ?? 'Responsable Ligne Production',
    role: node.ownerHint ? `${node.ownerHint.role} — ${node.ownerHint.department}` : undefined,
    source: 'RECORD_HINT',
    confidence: 'LOW',
    rationale: 'Identifié à partir du champ opérateur du registre de production.',
    signals: [...twg.signals, 'Aucun accountId Atlassian résolu : assignation manuelle possible.'],
    twgQueryExecuted: twg.executed,
    twgFallbackReason: twg.fallbackReason,
  };
}

/**
 * Resolves owners for all ranked missing evidence items in parallel while sharing
 * Jira issue & current user lookups to avoid redundant API calls.
 */
export async function resolveOwnersForEvidenceList(params: {
  topology: IncidentTopology;
  rankedEvidence: RankedMissingEvidence[];
  recordsByNodeId: Record<string, ParsedConfluenceRecord>;
  cloudId?: string;
}): Promise<Record<string, OwnerInfo>> {
  const { topology, rankedEvidence, recordsByNodeId, cloudId } = params;
  if (rankedEvidence.length === 0) {
    return {};
  }

  const [cachedIssue, cachedCurrentUser] = await Promise.all([
    getJiraIssue(topology.incidentIssueKey).catch(() => undefined),
    getCurrentJiraUser().catch(() => undefined),
  ]);

  const nodeById = new Map(topology.nodes.map((n) => [n.id, n]));

  const entries = await Promise.all(
    rankedEvidence.map(async (ev) => {
      const node = nodeById.get(ev.nodeId);
      if (!node) {
        return null;
      }
      const owner = await resolveProofOwner({
        topology,
        node,
        record: recordsByNodeId[ev.nodeId],
        cloudId,
        cachedIssue,
        cachedCurrentUser,
      });
      return [ev.evidenceId, owner] as const;
    })
  );

  const result: Record<string, OwnerInfo> = {};
  for (const entry of entries) {
    if (entry) {
      result[entry[0]] = entry[1];
    }
  }
  return result;
}

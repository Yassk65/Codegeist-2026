import { beforeEach, describe, expect, it, vi } from 'vitest';

/** In-memory Forge Storage and a fake Jira/Confluence site, controlled by each test. */
const fake = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  viewableIssues: new Set<string>(),
  serverBaseUrl: 'https://site-a.atlassian.net',
  isBulkFetchAvailable: true,
  writes: [] as string[],
}));

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (key: string) => fake.store.get(key),
    set: async (key: string, value: unknown) => void fake.store.set(key, value),
    delete: async (key: string) => void fake.store.delete(key),
  },
}));

vi.mock('@forge/api', () => {
  const respond = (body: unknown, status = 200) => ({
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  });
  const requestJira = async (path: string, options?: { method?: string; body?: string }) => {
    if (path.includes('/serverInfo')) {
      return respond({ baseUrl: fake.serverBaseUrl });
    }
    if (path.includes('/myself')) {
      return respond({ accountId: 'u1', displayName: 'User' });
    }
    if (path.includes('/issue/bulkfetch')) {
      if (!fake.isBulkFetchAvailable) {
        return respond({}, 500);
      }
      const { issueIdsOrKeys } = JSON.parse(options?.body ?? '{}') as { issueIdsOrKeys: string[] };
      return respond({
        issues: issueIdsOrKeys.filter((k) => fake.viewableIssues.has(k)).map((key) => ({ key })),
      });
    }
    if (options?.method === 'POST') {
      fake.writes.push(`POST ${path}`);
      return respond({ id: '1', key: 'NEW-1' });
    }
    const issueKey = path.match(/\/issue\/([A-Z]+-\d+)\?/)?.[1];
    if (issueKey) {
      return fake.viewableIssues.has(issueKey)
        ? respond({ id: '1', key: issueKey, fields: { summary: 's', project: { id: '1', key: 'P' } } })
        : respond({}, 404);
    }
    return respond({ issueTypes: [{ id: '10', name: 'Task' }] });
  };
  const requestConfluence = async (path: string, options?: { method?: string }) => {
    if (options?.method) {
      fake.writes.push(`${options.method} ${path}`);
    }
    return respond({
      id: '9',
      title: 'Log',
      version: { number: 1 },
      body: { storage: { value: '<table><tr><td>Cap Lot</td><td>[MISSING]</td></tr></table>' } },
      _links: { webui: '/spaces/Q/pages/9' },
    });
  };
  return {
    default: {
      asUser: () => ({
        requestJira,
        requestConfluence,
        requestTeamworkGraph: async () => respond({ data: {} }),
      }),
    },
    route: (parts: TemplateStringsArray, ...values: string[]) =>
      parts.reduce((path, part, i) => path + part + (values[i] ?? ''), ''),
    NeedsAuthenticationError: class extends Error {},
  };
});

import { handler } from '../src/index';
import { buildCsvManifestTopology, parseBatchManifestCsv } from '../src/engine/csvManifest';
import {
  analyzeGraphAction,
  createVerificationTaskAction,
  executeLiveInvestigation,
  executeRecordVerifiedProof,
  executeUpdateEconomics,
} from '../src/rovo/actions';
import { listVisibleIncidents } from '../src/services/incidentAccess';
import { resolveSiteBaseUrl } from '../src/services/jiraService';
import { getIncidentTopology, saveIncidentTopology } from '../src/services/storageService';

async function trackIncident(issueKey: string) {
  await saveIncidentTopology(
    buildCsvManifestTopology({
      manifest: parseBatchManifestCsv('R1,P1,100,Dock,LOW,[MISSING],Op'),
      incidentIssueKey: issueKey,
      incidentTitle: `Secret recall ${issueKey}`,
      factoryName: `Plant of ${issueKey}`,
      productName: 'Product',
      supplierName: 'Supplier',
      defectiveLotCode: 'B17',
      cleanLotCode: 'B16',
      fieldKey: 'Cap Lot',
      unitRecallCostUsd: 1,
      confluenceSpaceId: '1',
      pagesByRunCode: { R1: { pageId: '9', title: 'Log', url: '' } },
    })
  );
}

const callResolver = (functionKey: string, payload: unknown) =>
  (handler as unknown as (req: unknown, ctx: unknown) => Promise<unknown>)(
    { call: { functionKey, payload }, context: {} },
    {}
  );

beforeEach(async () => {
  fake.store.clear();
  fake.writes.length = 0;
  fake.isBulkFetchAvailable = true;
  fake.serverBaseUrl = 'https://site-a.atlassian.net';
  fake.viewableIssues = new Set(['OPEN-1', 'OTHER-42']);
  await trackIncident('OPEN-1');
  await trackIncident('SECRET-1'); // saved last, so this is the active incident
});

describe('An explicit issue key never falls back to another incident', () => {
  it('refuses to read or write when the requested issue has no investigation', async () => {
    await expect(executeLiveInvestigation({ issueKey: 'OTHER-42' })).rejects.toThrow(
      /OTHER-42 has no LotLens investigation/
    );
    await expect(
      executeRecordVerifiedProof({ issueKey: 'OTHER-42', nodeId: 'R1', verifiedLotCode: 'B16' })
    ).rejects.toThrow(/OTHER-42/);
    const task = await createVerificationTaskAction({ payload: { issueKey: 'OTHER-42' } });
    expect(task.success).toBe(false);
    expect(fake.writes).toEqual([]);
  });

  it('uses the open Jira issue as a hint for reading, but not as a licence to write elsewhere', async () => {
    const context = { jira: { issueKey: 'OTHER-42' } };
    const analysis = await analyzeGraphAction({}, context);
    expect(analysis).toMatchObject({ success: true, incidentIssueKey: 'OPEN-1' });

    const task = await createVerificationTaskAction({}, context);
    expect(task.success).toBe(false);
    expect(fake.writes).toEqual([]);
  });

  it('refuses to record a proof that does not name one single lot', async () => {
    await expect(
      executeRecordVerifiedProof({ issueKey: 'OPEN-1', nodeId: 'R1', verifiedLotCode: 'B16 / B17' })
    ).rejects.toThrow(/one single verified lot code/);
    expect(fake.writes).toEqual([]);
  });

  it('still creates a ticket for the requested incident', async () => {
    const task = await createVerificationTaskAction({ payload: { issueKey: 'OPEN-1' } });
    expect(task).toMatchObject({ success: true, verificationTask: { issueKey: 'NEW-1' } });
  });
});

describe('Stored incidents follow the Jira permissions of the current user', () => {
  it('does not show, change or delete an incident the user cannot view', async () => {
    const denied = /do not have permission/;
    await expect(executeLiveInvestigation({ issueKey: 'SECRET-1' })).rejects.toThrow(denied);
    await expect(
      executeUpdateEconomics({ issueKey: 'SECRET-1', unitRecallCostUsd: 99 })
    ).rejects.toThrow(denied);
    await expect(callResolver('deleteIncident', { issueKey: 'SECRET-1' })).rejects.toThrow(denied);
    expect((await getIncidentTopology('SECRET-1'))?.unitRecallCostUsd).toBe(1);
  });

  it('gives the same answer for a hidden issue whether or not it is tracked', async () => {
    const messageFor = async (issueKey: string) =>
      ((await analyzeGraphAction({ payload: { issueKey } })).error as string).replace(issueKey, 'X');
    expect(await messageFor('SECRET-1')).toBe(await messageFor('SECRET-2'));
  });

  it.each([true, false])('filters every incident list (bulk endpoint available: %s)', async (bulk) => {
    fake.isBulkFetchAvailable = bulk;
    const lists = [
      await listVisibleIncidents(),
      await callResolver('listIncidents', undefined),
      await callResolver('getBootstrapOptions', undefined),
      await callResolver('getInvestigation', { issueKey: 'OPEN-1' }),
      await callResolver('getInvestigation', { issueKey: 'OTHER-42' }),
    ];
    for (const list of lists) {
      expect(JSON.stringify(list)).toContain('OPEN-1');
      expect(JSON.stringify(list)).not.toContain('SECRET-1');
    }
  });

  it('lets a user who can view the issue delete its tracking', async () => {
    await callResolver('deleteIncident', { issueKey: 'OPEN-1' });
    expect(await getIncidentTopology('OPEN-1')).toBeNull();
  });
});

describe('Site address', () => {
  it('is never remembered from one customer site to the next', async () => {
    expect(await resolveSiteBaseUrl('https://site-a.atlassian.net')).toBe('https://site-a.atlassian.net');
    fake.serverBaseUrl = 'https://site-b.atlassian.net';
    expect(await resolveSiteBaseUrl()).toBe('https://site-b.atlassian.net');
    const { siteBaseUrl } = await executeLiveInvestigation({ issueKey: 'OPEN-1' });
    expect(siteBaseUrl).toBe('https://site-b.atlassian.net');
  });
});

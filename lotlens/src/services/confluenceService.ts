import api, { route } from '@forge/api';
import {
  ConfluencePageOption,
  ConfluenceSpaceOption,
  GraphNode,
  IncidentTopology,
  InvestigationResult,
  ParsedConfluenceRecord,
  RecordReadError,
} from '../types/graph';
import { normalizeLotCode } from '../engine/propagator';

interface ConfluenceSpacesApiResponse {
  results?: Array<{
    id: string;
    key: string;
    name: string;
    type?: string;
    status?: string;
  }>;
  _links?: {
    base?: string;
  };
}

interface ConfluencePagesListApiResponse {
  results?: Array<{
    id: string;
    title: string;
    spaceId?: string;
    version?: {
      number: number;
    };
    _links?: {
      webui?: string;
      base?: string;
    };
  }>;
  _links?: {
    base?: string;
  };
}

interface ConfluencePageApiResponse {
  id: string;
  title: string;
  spaceId?: string;
  status?: string;
  authorId?: string;
  createdAt?: string;
  version?: {
    number: number;
    authorId?: string;
    createdAt?: string;
    message?: string;
  };
  body?: {
    storage?: {
      value?: string;
    };
  };
  _links?: {
    webui?: string;
    editui?: string;
    base?: string;
  };
}

interface ConfluenceVersionsApiResponse {
  results?: Array<{
    number: number;
    authorId?: string;
    createdAt?: string;
    message?: string;
  }>;
}

export interface ConfluencePageVersionInfo {
  number: number;
  authorId?: string;
  createdAt?: string;
  message?: string;
}

export interface CreatedConfluencePage {
  pageId: string;
  title: string;
  spaceId: string;
  url: string;
  versionNumber: number;
}

interface ResponseLike {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&bull;/gi, '•')
    .replace(/&times;/gi, '×')
    .replace(/&euro;/gi, '€')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) ? String.fromCharCode(n) : '';
    })
    .replace(/&#(\d+);/g, (_m, code: string) => {
      const n = Number.parseInt(code, 10);
      return Number.isFinite(n) ? String.fromCharCode(n) : '';
    });
}

function stripStorageHtml(html: string): string {
  // Preserve Confluence Status macro title so users inserting Status lozenges parse cleanly
  const withMacros = html.replace(
    /<ac:structured-macro[^>]*ac:name="status"[^>]*>[\s\S]*?<ac:parameter[^>]*ac:name="title"[^>]*>([\s\S]*?)<\/ac:parameter>[\s\S]*?<\/ac:structured-macro>/gi,
    ' $1 '
  );
  const withBreaks = withMacros
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n');
  const withoutTags = withBreaks.replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withoutTags)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .trim();
}

function normalizeFieldKey(key: string): string {
  return key
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Extracts a structured lot code from a parsed field value.
 * Handles direct codes ("B16", "B17"), prefixed forms ("Lot B16", "B17 (verified)"),
 * and missing markers ("[MISSING]", "TBD", "UNKNOWN", empty).
 */
export function extractLotCodeFromFieldValue(rawValue: string | undefined): string | null {
  if (!rawValue) {
    return null;
  }
  const direct = normalizeLotCode(rawValue);
  if (!direct) {
    return null;
  }

  if (/^[A-Z0-9][A-Z0-9_-]{1,20}$/.test(direct)) {
    return direct;
  }

  if (/\[?\s*(MISSING|MANQUANT|TO\s*VERIFY|UNVERIFIED|UNKNOWN|TBD|PENDING)\s*\]?/i.test(rawValue)) {
    return null;
  }

  const lotMatch = direct.match(/\b(?:LOT\s*|BATCH\s*)?([A-Z]{1,4}[-_]?\d{1,6}[A-Z0-9-]*)\b/);
  if (lotMatch && lotMatch[1]) {
    return normalizeLotCode(lotMatch[1]);
  }

  return direct;
}

/**
 * Parses a Confluence Storage Format (XHTML) production log page into key-value fields
 * and resolves the critical traceability lot code.
 */
export function parseProductionRecordHtml(
  storageHtml: string,
  expectedFieldKey = 'Cap Lot'
): {
  rawFields: Record<string, string>;
  resolvedLotCode: string | null;
  isMissing: boolean;
  parseStatus: 'PARSED_OK' | 'MISSING_VALUE' | 'PARSE_ERROR';
  operatorMention?: string;
  shiftLabel?: string;
} {
  const rawFields: Record<string, string> = {};

  // 1. Parse HTML table rows (<tr><td>Field</td><td>Value</td></tr>)
  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null = rowRegex.exec(storageHtml);
  while (rowMatch !== null) {
    const rowHtml = rowMatch[1];
    const cellRegex = /<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi;
    const cells: string[] = [];
    let cellMatch: RegExpExecArray | null = cellRegex.exec(rowHtml);
    while (cellMatch !== null) {
      cells.push(stripStorageHtml(cellMatch[1]).replace(/\n+/g, ' ').trim());
      cellMatch = cellRegex.exec(rowHtml);
    }
    if (cells.length >= 2) {
      const key = cells[0].replace(/:\s*$/, '').trim();
      const val = cells[1].trim();
      const normalizedKey = normalizeFieldKey(key);
      if (
        key &&
        normalizedKey !== 'field' &&
        normalizedKey !== 'parameter' &&
        normalizedKey !== 'champ'
      ) {
        rawFields[key] = val;
      }
    }
    rowMatch = rowRegex.exec(storageHtml);
  }

  // 2. Fallback: parse plain lines "Field: Value" in case user edited outside the table
  const plainText = stripStorageHtml(storageHtml);
  for (const line of plainText.split('\n')) {
    const colonMatch = line.match(/^([^:]{2,50})\s*:\s*(.+)$/);
    if (colonMatch) {
      const k = colonMatch[1].trim();
      const v = colonMatch[2].trim();
      const normK = normalizeFieldKey(k);
      const alreadyPresent = Object.keys(rawFields).some(
        (existingKey) => normalizeFieldKey(existingKey) === normK
      );
      if (!alreadyPresent) {
        rawFields[k] = v;
      }
    }
  }

  const targetNormalized = normalizeFieldKey(expectedFieldKey);
  const candidateFieldAliases = new Set([
    targetNormalized,
    'cap lot',
    'cap batch',
    'bottle cap lot',
    'component lot',
    'input lot',
    'supplier lot',
    'lot code',
    'lot bouchons',
    'lot bouchon',
  ]);

  let matchedValue: string | undefined;
  let operatorMention: string | undefined;
  let shiftLabel: string | undefined;

  for (const [k, v] of Object.entries(rawFields)) {
    const norm = normalizeFieldKey(k);
    if (matchedValue === undefined && candidateFieldAliases.has(norm)) {
      matchedValue = v;
    }
    if (
      !operatorMention &&
      (norm.includes('operator') ||
        norm.includes('supervisor') ||
        norm.includes('lead') ||
        norm.includes('owner') ||
        norm.includes('operateur'))
    ) {
      operatorMention = v;
    }
    if (!shiftLabel && (norm.includes('shift') || norm.includes('team') || norm.includes('equipe'))) {
      shiftLabel = v;
    }
  }

  if (matchedValue === undefined) {
    return {
      rawFields,
      resolvedLotCode: null,
      isMissing: true,
      parseStatus: 'PARSE_ERROR',
      operatorMention,
      shiftLabel,
    };
  }

  const resolvedLotCode = extractLotCodeFromFieldValue(matchedValue);
  return {
    rawFields,
    resolvedLotCode,
    isMissing: resolvedLotCode === null,
    parseStatus: resolvedLotCode === null ? 'MISSING_VALUE' : 'PARSED_OK',
    operatorMention,
    shiftLabel,
  };
}

function buildAbsoluteConfluenceUrl(
  siteBaseUrl: string | undefined,
  links?: { webui?: string; base?: string }
): string {
  const webui = links?.webui ?? '';
  if (links?.base && !links.base.includes('api.atlassian.com') && webui) {
    return `${links.base.replace(/\/$/, '')}${webui}`;
  }
  if (siteBaseUrl && !siteBaseUrl.includes('api.atlassian.com') && webui) {
    const normalizedBase = siteBaseUrl.replace(/\/$/, '');
    const prefix = webui.startsWith('/wiki') ? '' : '/wiki';
    return `${normalizedBase}${prefix}${webui.startsWith('/') ? webui : `/${webui}`}`;
  }
  return webui ? `/wiki${webui.startsWith('/') ? webui : `/${webui}`}` : '';
}

/**
 * Lists accessible Confluence spaces (global spaces first, falling back to all active spaces).
 */
export async function listConfluenceSpaces(): Promise<{
  spaces: ConfluenceSpaceOption[];
  confluenceBaseUrl?: string;
}> {
  const globalResp = await api
    .asUser()
    .requestConfluence(route`/wiki/api/v2/spaces?limit=25&type=global&status=current`, {
      headers: { Accept: 'application/json' },
    });

  if (!globalResp.ok) {
    const errText = await globalResp.text();
    throw new Error(
      `Unable to list Confluence spaces (${globalResp.status}): ${errText.slice(0, 240)}`
    );
  }

  const globalData = (await globalResp.json()) as ConfluenceSpacesApiResponse;
  let results = globalData.results ?? [];
  let confluenceBaseUrl = globalData._links?.base;

  if (results.length === 0) {
    const allResp = await api
      .asUser()
      .requestConfluence(route`/wiki/api/v2/spaces?limit=25&status=current`, {
        headers: { Accept: 'application/json' },
      });
    if (allResp.ok) {
      const allData = (await allResp.json()) as ConfluenceSpacesApiResponse;
      results = allData.results ?? [];
      confluenceBaseUrl = confluenceBaseUrl ?? allData._links?.base;
    }
  }

  return {
    spaces: results.map((s) => ({
      id: s.id,
      key: s.key,
      name: s.name,
    })),
    confluenceBaseUrl,
  };
}

/**
 * Lists existing pages inside a Confluence space so users can link their own real Confluence
 * production logs in Custom Investigation mode.
 */
export async function listConfluencePagesInSpace(
  spaceId: string,
  siteBaseUrl?: string
): Promise<ConfluencePageOption[]> {
  if (!spaceId) {
    return [];
  }
  const resp = await api
    .asUser()
    .requestConfluence(route`/wiki/api/v2/spaces/${spaceId}/pages?limit=25&status=current&sort=-modified-date`, {
      headers: { Accept: 'application/json' },
    });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(
      `Unable to list Confluence pages in space ${spaceId} (${resp.status}): ${errText.slice(0, 200)}`
    );
  }

  const data = (await resp.json()) as ConfluencePagesListApiResponse;
  const baseUrl = data._links?.base ?? siteBaseUrl;

  return (data.results ?? []).map((p) => ({
    id: p.id,
    title: p.title,
    url: buildAbsoluteConfluenceUrl(baseUrl, { webui: p._links?.webui, base: data._links?.base }),
    versionNumber: p.version?.number ?? 1,
  }));
}

/**
 * Creates a real Confluence page via Confluence REST API v2 (`/wiki/api/v2/pages`).
 * Automatically appends a short unique suffix if a page with the exact same title already exists.
 */
export async function createConfluencePage(params: {
  spaceId: string;
  title: string;
  storageHtml: string;
  siteBaseUrl?: string;
}): Promise<CreatedConfluencePage> {
  const attemptCreate = async (title: string): Promise<ResponseLike> => {
    const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        spaceId: params.spaceId,
        status: 'current',
        title,
        body: {
          representation: 'storage',
          value: params.storageHtml,
        },
      }),
    });
    return response;
  };

  let response = await attemptCreate(params.title);

  if (response.status === 400) {
    const text = await response.text();
    if (/already exists/i.test(text)) {
      const suffix = new Date().toISOString().slice(11, 19).replace(/:/g, '');
      response = await attemptCreate(`${params.title} (${suffix})`);
    } else {
      throw new Error(`Failed to create Confluence page (${response.status}): ${text.slice(0, 260)}`);
    }
  }

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(
      `Failed to create Confluence page "${params.title}" (${response.status}): ${errText.slice(0, 260)}`
    );
  }

  const data = (await response.json()) as ConfluencePageApiResponse;
  return {
    pageId: data.id,
    title: data.title,
    spaceId: data.spaceId ?? params.spaceId,
    url: buildAbsoluteConfluenceUrl(params.siteBaseUrl, data._links),
    versionNumber: data.version?.number ?? 1,
  };
}

/**
 * Reads a single Confluence production log page in Storage Format and parses its traceability fields.
 */
export async function readConfluenceProductionRecord(
  node: GraphNode,
  siteBaseUrl?: string
): Promise<ParsedConfluenceRecord> {
  if (!node.confluencePageId) {
    return {
      nodeId: node.id,
      pageId: '',
      pageTitle: node.confluencePageTitle ?? node.label,
      pageUrl: node.confluencePageUrl ?? '',
      versionNumber: 0,
      rawFields: {},
      resolvedLotCode: null,
      isMissing: true,
      parseStatus: 'PAGE_UNREACHABLE',
      parseWarning: 'No Confluence page is linked to this production run.',
    };
  }

  const pageId = node.confluencePageId;
  const response = await api
    .asUser()
    .requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`, {
      headers: { Accept: 'application/json' },
    });

  if (!response.ok) {
    const errText = await response.text();
    return {
      nodeId: node.id,
      pageId,
      pageTitle: node.confluencePageTitle ?? node.label,
      pageUrl: node.confluencePageUrl ?? '',
      versionNumber: 0,
      rawFields: {},
      resolvedLotCode: null,
      isMissing: true,
      parseStatus: 'PAGE_UNREACHABLE',
      parseWarning: `HTTP ${response.status} reading Confluence page (${errText.slice(0, 140)}).`,
    };
  }

  const page = (await response.json()) as ConfluencePageApiResponse;
  const storageHtml = page.body?.storage?.value ?? '';
  const parsed = parseProductionRecordHtml(storageHtml, node.expectedFieldKey ?? 'Cap Lot');
  const computedUrl =
    buildAbsoluteConfluenceUrl(siteBaseUrl, page._links) || node.confluencePageUrl || '';

  return {
    nodeId: node.id,
    pageId: page.id,
    pageTitle: page.title ?? node.confluencePageTitle ?? node.label,
    pageUrl: computedUrl,
    versionNumber: page.version?.number ?? 1,
    lastUpdatedAt: page.version?.createdAt ?? page.createdAt,
    lastUpdatedByAccountId: page.version?.authorId ?? page.authorId,
    authorAccountId: page.authorId,
    rawFields: parsed.rawFields,
    resolvedLotCode: parsed.resolvedLotCode,
    isMissing: parsed.isMissing,
    parseStatus: parsed.parseStatus,
    parseWarning:
      parsed.parseStatus === 'PARSE_ERROR'
        ? `Field "${node.expectedFieldKey ?? 'Cap Lot'}" was not found on this Confluence page. Add a table row or line "${node.expectedFieldKey ?? 'Cap Lot'}: <LOT_CODE>".`
        : undefined,
    operatorMention: parsed.operatorMention,
    shiftLabel: parsed.shiftLabel,
  };
}

/**
 * Reads all Confluence production log pages associated with an incident topology in parallel.
 */
export async function fetchAllProductionRecords(
  topology: IncidentTopology,
  siteBaseUrl?: string
): Promise<{
  records: ParsedConfluenceRecord[];
  errors: RecordReadError[];
}> {
  const runNodes = topology.nodes.filter((n) => n.kind === 'PRODUCTION_RUN');

  const records = await Promise.all(
    runNodes.map(async (node) => {
      try {
        return await readConfluenceProductionRecord(node, siteBaseUrl);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          nodeId: node.id,
          pageId: node.confluencePageId ?? '',
          pageTitle: node.confluencePageTitle ?? node.label,
          pageUrl: node.confluencePageUrl ?? '',
          versionNumber: 0,
          rawFields: {},
          resolvedLotCode: null,
          isMissing: true,
          parseStatus: 'PAGE_UNREACHABLE' as const,
          parseWarning: message,
        };
      }
    })
  );

  const errors: RecordReadError[] = records
    .filter((r) => r.parseStatus === 'PAGE_UNREACHABLE' || r.parseStatus === 'PARSE_ERROR')
    .map((r) => ({
      nodeId: r.nodeId,
      pageId: r.pageId || undefined,
      message: r.parseWarning ?? 'Error reading linked Confluence production log.',
    }));

  return { records, errors };
}

/**
 * Fetches recent version history of a Confluence page via REST API v2
 * (used as structured fallback when Teamwork Graph has not yet indexed a freshly created page).
 */
export async function getConfluencePageVersions(
  pageId: string
): Promise<ConfluencePageVersionInfo[]> {
  const response = await api
    .asUser()
    .requestConfluence(route`/wiki/api/v2/pages/${pageId}/versions?limit=5`, {
      headers: { Accept: 'application/json' },
    });

  if (!response.ok) {
    return [];
  }

  const data = (await response.json()) as ConfluenceVersionsApiResponse;
  return (data.results ?? []).map((v) => ({
    number: v.number,
    authorId: v.authorId,
    createdAt: v.createdAt,
    message: v.message,
  }));
}

function escapeStorageXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Pure XHTML updater for recording a verified lot code directly inside a Confluence Storage Format
 * production log page, while appending a transparent timestamped LotLens verification audit block.
 */
export function applyVerifiedLotToStorageHtml(params: {
  storageHtml: string;
  fieldKey: string;
  verifiedLotCode: string;
  verifiedByName: string;
  verificationNote?: string;
  verifiedAtIso?: string;
}): string {
  const { storageHtml, fieldKey, verifiedLotCode, verifiedByName, verificationNote } = params;
  const verifiedAt = (params.verifiedAtIso ?? new Date().toISOString())
    .slice(0, 19)
    .replace('T', ' ');
  const normalizedTarget = normalizeFieldKey(fieldKey);
  const candidateAliases = new Set([
    normalizedTarget,
    'cap lot',
    'cap batch',
    'bottle cap lot',
    'component lot',
    'input lot',
    'supplier lot',
    'lot code',
    'lot bouchons',
    'lot bouchon',
  ]);

  let replaced = false;
  const updatedHtml = storageHtml.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (fullRow, inner) => {
    if (replaced) {
      return fullRow;
    }
    const cellRegex = /(<t[hd]\b[^>]*>)([\s\S]*?)(<\/t[hd]>)/gi;
    const matches: Array<{ full: string; open: string; body: string; close: string; index: number }> = [];
    let m: RegExpExecArray | null = cellRegex.exec(inner);
    while (m !== null) {
      matches.push({
        full: m[0],
        open: m[1],
        body: m[2],
        close: m[3],
        index: m.index,
      });
      m = cellRegex.exec(inner);
    }

    if (matches.length >= 2) {
      const firstKey = normalizeFieldKey(stripStorageHtml(matches[0].body).replace(/:\s*$/, ''));
      if (candidateAliases.has(firstKey)) {
        replaced = true;
        const second = matches[1];
        const nextSecondCell = `${second.open}<code>${escapeStorageXml(verifiedLotCode)}</code>${second.close}`;
        const updatedInner =
          inner.slice(0, second.index) +
          nextSecondCell +
          inner.slice(second.index + second.full.length);
        return fullRow.replace(inner, updatedInner);
      }
    }
    return fullRow;
  });

  const auditMacro = `<ac:structured-macro ac:name="info"><ac:rich-text-body><p><strong>LotLens Shop-Floor Verification Recorded</strong> — <strong>${escapeStorageXml(fieldKey)}:</strong> <code>${escapeStorageXml(verifiedLotCode)}</code> · Verified by ${escapeStorageXml(verifiedByName)} at ${escapeStorageXml(verifiedAt)} UTC${verificationNote ? ` · Note: ${escapeStorageXml(verificationNote)}` : ''}.</p></ac:rich-text-body></ac:structured-macro>`;

  if (replaced) {
    return `${updatedHtml}${auditMacro}`;
  }

  // Fallback for free-form Confluence pages that did not contain a structured table row
  const appendedTable = `<table><tbody><tr><th>Field</th><th>Value</th></tr><tr><td><strong>${escapeStorageXml(fieldKey)}</strong></td><td><code>${escapeStorageXml(verifiedLotCode)}</code></td></tr></tbody></table>`;
  return `${updatedHtml}${appendedTable}${auditMacro}`;
}

/**
 * Updates a real Confluence production log page via REST API v2 (`PUT /wiki/api/v2/pages/{id}`),
 * writing the verified supplier lot code directly into the page and incrementing its Confluence version.
 */
export async function updateConfluenceProductionLot(params: {
  pageId: string;
  fieldKey: string;
  verifiedLotCode: string;
  verifiedByName: string;
  verificationNote?: string;
  siteBaseUrl?: string;
}): Promise<{ pageId: string; title: string; url: string; versionNumber: number }> {
  const getResp = await api
    .asUser()
    .requestConfluence(route`/wiki/api/v2/pages/${params.pageId}?body-format=storage`, {
      headers: { Accept: 'application/json' },
    });

  if (!getResp.ok) {
    const errText = await getResp.text();
    throw new Error(
      `Unable to read Confluence page ${params.pageId} before update (${getResp.status}): ${errText.slice(0, 220)}`
    );
  }

  const currentPage = (await getResp.json()) as ConfluencePageApiResponse;
  const currentVersion = currentPage.version?.number ?? 1;
  const currentHtml = currentPage.body?.storage?.value ?? '';

  const nextHtml = applyVerifiedLotToStorageHtml({
    storageHtml: currentHtml,
    fieldKey: params.fieldKey,
    verifiedLotCode: params.verifiedLotCode,
    verifiedByName: params.verifiedByName,
    verificationNote: params.verificationNote,
  });

  const putResp = await api
    .asUser()
    .requestConfluence(route`/wiki/api/v2/pages/${params.pageId}`, {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: currentPage.id,
        status: 'current',
        title: currentPage.title,
        body: {
          representation: 'storage',
          value: nextHtml,
        },
        version: {
          number: currentVersion + 1,
          message: `LotLens: Verified ${params.fieldKey} = ${params.verifiedLotCode} (${params.verifiedByName})`,
        },
      }),
    });

  if (!putResp.ok) {
    const errText = await putResp.text();
    throw new Error(
      `Failed to update Confluence page ${params.pageId} (${putResp.status}): ${errText.slice(0, 260)}`
    );
  }

  const updated = (await putResp.json()) as ConfluencePageApiResponse;
  return {
    pageId: updated.id,
    title: updated.title,
    url: buildAbsoluteConfluenceUrl(params.siteBaseUrl, updated._links),
    versionNumber: updated.version?.number ?? currentVersion + 1,
  };
}

/**
 * Generates an official, compliance-ready Recall & Warehouse Quarantine Audit Report in
 * Confluence Storage Format (ISO 22000 / FDA / HACCP traceability dossier).
 */
export function buildOfficialAuditReportHtml(params: {
  investigation: InvestigationResult;
  publishedByName: string;
  publishedAtIso?: string;
}): string {
  const { investigation, publishedByName } = params;
  const m = investigation.metrics;
  const publishedAt = (params.publishedAtIso ?? new Date().toISOString())
    .slice(0, 19)
    .replace('T', ' ');
  const fmtN = (n: number) => (Number.isFinite(n) ? n.toLocaleString('en-US') : '0');
  const fmtMoney = (n: number) =>
    `$${(Number.isFinite(n) ? n : 0).toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })}`;

  const palletAction = (status: string): string => {
    if (status === 'CONFIRMED') {
      return 'QUARANTINE & RECALL IMMEDIATELY';
    }
    if (status === 'UNCERTAIN') {
      return 'HOLD PENDING LOG VERIFICATION';
    }
    return 'CLEARED — SAFE TO SHIP';
  };

  const palletRowsHtml = investigation.palletEvaluations
    .map((p) => {
      const mixedLabel = p.node.isMixedPallet ? ' (Mixed Pallet)' : '';
      return `<tr><td><code>${escapeStorageXml(p.node.code)}</code>${mixedLabel}</td><td><strong>${escapeStorageXml(p.status)}</strong></td><td>${escapeStorageXml(palletAction(p.status))}</td><td>${fmtN(p.node.quantity)} units</td><td>${escapeStorageXml(p.node.urgency ?? 'LOW')}</td><td>${escapeStorageXml(p.node.destination ?? 'Warehouse')}</td></tr>`;
    })
    .join('');

  const runRowsHtml = investigation.runEvaluations
    .map((r) => {
      const lotText = r.resolvedLotCode ? `<code>${escapeStorageXml(r.resolvedLotCode)}</code>` : '<strong>[MISSING]</strong>';
      const versionText = r.record?.versionNumber ? `v${r.record.versionNumber}` : '—';
      const linkHtml =
        r.record?.pageUrl || r.node.confluencePageUrl
          ? `<a href="${escapeStorageXml(r.record?.pageUrl || r.node.confluencePageUrl || '')}">${escapeStorageXml(r.record?.pageTitle || r.node.code)}</a>`
          : escapeStorageXml(r.node.code);
      return `<tr><td><code>${escapeStorageXml(r.node.code)}</code></td><td>${lotText}</td><td>${escapeStorageXml(r.status)}</td><td>${fmtN(r.node.quantity)} units</td><td>${versionText}</td><td>${linkHtml}</td></tr>`;
    })
    .join('');

  const decisionsHtml =
    investigation.decisions.length > 0
      ? `<table><tbody><tr><th>Decision</th><th>Signed By</th><th>Timestamp (UTC)</th><th>Rationale</th></tr>${investigation.decisions
          .map(
            (d) =>
              `<tr><td><strong>${escapeStorageXml(d.label)}</strong></td><td>${escapeStorageXml(d.decidedByName)}</td><td>${escapeStorageXml(d.decidedAt.slice(0, 19).replace('T', ' '))}</td><td>${escapeStorageXml(d.rationale || 'Verified against live Confluence logs.')}</td></tr>`
          )
          .join('')}</tbody></table>`
      : `<p><em>No formal Quality Manager decision signed off yet. Complete verification and record sign-off in LotLens.</em></p>`;

  return [
    `<ac:structured-macro ac:name="${m.missingEvidenceCount === 0 ? 'info' : 'warning'}"><ac:rich-text-body><p><strong>LotLens Official Traceability &amp; Warehouse Quarantine Dossier</strong> — Jira Incident <code>${escapeStorageXml(investigation.incidentIssueKey)}</code> · Generated by ${escapeStorageXml(publishedByName)} at ${escapeStorageXml(publishedAt)} UTC.</p></ac:rich-text-body></ac:structured-macro>`,
    `<h2>1. Incident &amp; Recall Scope Summary</h2>`,
    `<table><tbody>`,
    `<tr><th>Parameter</th><th>Value</th></tr>`,
    `<tr><td>Facility / Plant</td><td>${escapeStorageXml(investigation.factoryName)}</td></tr>`,
    `<tr><td>Product</td><td>${escapeStorageXml(investigation.productName)}</td></tr>`,
    `<tr><td>Supplier &amp; Defective Lot</td><td>${escapeStorageXml(investigation.supplierName)} — <code>${escapeStorageXml(investigation.defectiveLotCode)}</code></td></tr>`,
    `<tr><td>Confirmed Recall Scope</td><td><strong>${fmtN(m.confirmedBottles)} units</strong> (${m.confirmedPallets} pallets) · Recall cost: <strong>${fmtMoney(m.confirmedRecallCostUsd)}</strong></td></tr>`,
    `<tr><td>Uncertain / On Hold Scope</td><td><strong>${fmtN(m.uncertainBottles)} units</strong> (${m.uncertainPallets} pallets) · Avoidable exposure: <strong>${fmtMoney(m.avoidableRecallCostUsd)}</strong></td></tr>`,
    `<tr><td>Cleared / Safe to Release</td><td><strong>${fmtN(m.clearedBottles)} units</strong> (${m.clearedPallets} pallets) · Recall savings: <strong>${fmtMoney(m.alreadySavedCostUsd)}</strong> vs. ${fmtMoney(m.blanketRecallCostUsd)} blanket recall</td></tr>`,
    `<tr><td>Confluence Log Completeness</td><td>${m.completeRecordsCount}/${m.totalRecordsCount} production logs verified</td></tr>`,
    `</tbody></table>`,
    `<h2>2. Warehouse Quarantine &amp; Dispatch Action Order</h2>`,
    `<table><tbody><tr><th>Pallet</th><th>Status</th><th>Warehouse Instruction</th><th>Volume</th><th>Urgency</th><th>Destination</th></tr>${palletRowsHtml}</tbody></table>`,
    `<h2>3. Production Shift Evidence Audit Trail</h2>`,
    `<table><tbody><tr><th>Run</th><th>Verified Lot</th><th>Status</th><th>Volume</th><th>Log Version</th><th>Source Record</th></tr>${runRowsHtml}</tbody></table>`,
    `<h2>4. Quality Manager Human-in-the-Loop Sign-Offs</h2>`,
    decisionsHtml,
  ].join('');
}

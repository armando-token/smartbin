// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { Buffer } from 'node:buffer';
import process from 'node:process';
import { createHash } from 'node:crypto';
import {
  normalizeRunProfile,
  VeriWasteError,
  type CustomerClass,
  type MunicipalTariffSnapshot,
  type RunProfile,
} from '../../contracts/index.ts';

export const DEFAULT_ALLOWED_PUBLIC_HOSTS = [
  'www.recology.com',
  'www.sfenvironment.org',
] as const;

export const ALLOWED_SOURCE_HOSTS = DEFAULT_ALLOWED_PUBLIC_HOSTS;

const PRIVATE_OR_METADATA_HOST_PATTERNS: readonly RegExp[] = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(?:1[6-9]|2\d|3[01])\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^\[::1\]$/,
  /^fc00:/i,
  /^fe80:/i,
];

export function validateAllowedPublicUrl(
  rawUrl: string,
  allowedHosts: readonly string[] = DEFAULT_ALLOWED_PUBLIC_HOSTS,
  options?: { readonly allowHttpLocalhostInTest?: boolean }
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new VeriWasteError('VW_VALIDATION_ERROR', `Invalid URL: "${rawUrl}"`);
  }

  const host = parsed.hostname.toLowerCase();
  const normalizedAllowed = new Set(allowedHosts.map((h) => h.toLowerCase().trim()).filter(Boolean));

  const isPrivate = PRIVATE_OR_METADATA_HOST_PATTERNS.some((p) => p.test(host));
  if (isPrivate && !options?.allowHttpLocalhostInTest) {
    throw new VeriWasteError(
      'VW_FORBIDDEN',
      `Blocked private/metadata host "${host}" on public tariff fetch`
    );
  }

  if (parsed.protocol !== 'https:' && !(options?.allowHttpLocalhostInTest && parsed.protocol === 'http:')) {
    throw new VeriWasteError(
      'VW_FORBIDDEN',
      `Only HTTPS URLs are allowed for public tariff sync (got ${parsed.protocol})`
    );
  }

  if (!normalizedAllowed.has(host)) {
    throw new VeriWasteError(
      'VW_FORBIDDEN',
      `Host "${host}" is not in ALLOWED_PUBLIC_HOSTS (${[...normalizedAllowed].join(', ')})`
    );
  }

  return parsed;
}

export interface McpFetchOutput {
  readonly finalUrl: string;
  readonly statusCode: number;
  readonly contentType: string;
  readonly body: string;
  readonly redirectChain?: readonly string[];
}

export type ApifyMcpRunner = (params: {
  readonly url: string;
  readonly tool: 'rag-web-browser' | 'web-fetch';
  readonly maxBytes: number;
  readonly timeoutMs: number;
}) => Promise<McpFetchOutput>;

export interface TariffSyncFetchParams {
  readonly source_id: string;
  readonly jurisdiction: string;
  readonly customer_class: CustomerClass;
  readonly url: string;
  readonly parser_version: string;
  readonly effective_from: string;
  readonly effective_to?: string | null;
  readonly allowedHosts?: readonly string[];
  readonly runProfile?: RunProfile;
  readonly replayMode?: boolean;
  readonly archivedSnapshot?: MunicipalTariffSnapshot | null;
  readonly existingApprovedSnapshot?: MunicipalTariffSnapshot | null;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly mcpRunner?: ApifyMcpRunner;
  readonly parseRules?: (body: string, finalUrl: string) => Record<string, unknown>;
}

export interface TariffDiffFromPrior {
  readonly prior_snapshot_id: string | null;
  readonly prior_sha256: string | null;
  readonly new_sha256: string;
  readonly changed_keys: readonly string[];
  readonly added_keys: readonly string[];
  readonly removed_keys: readonly string[];
}

export interface TariffSyncFetchResult {
  readonly status: 'unchanged' | 'candidate_created' | 'upstream_error_preserved';
  readonly is_live: boolean;
  readonly is_replay: boolean;
  readonly preserve_published: boolean;
  readonly candidate_snapshot: MunicipalTariffSnapshot | null;
  readonly diff_from_prior: TariffDiffFromPrior | null;
  readonly diff_summary: Record<string, unknown> | null;
  readonly message: string;
}

export interface ApifyMcpRunnerOptions {
  readonly apifyToken?: string | null;
  readonly runProfile?: RunProfile;
  readonly replayMode?: boolean;
  readonly allowedHosts?: readonly string[];
  readonly mcpEndpointUrl?: string;
  readonly timeoutMs?: number;
  readonly fetchFn?: typeof fetch;
}

export function createApifyMcpRunner(options: ApifyMcpRunnerOptions = {}): ApifyMcpRunner {
  const normalized = normalizeRunProfile(
    options.runProfile ?? process.env.RUN_PROFILE,
    options.replayMode ?? process.env.REPLAY_MODE === 'true'
  );
  const token = options.apifyToken ?? (process.env.APIFY_TOKEN?.trim() || null);
  const allowedHosts = options.allowedHosts ?? ALLOWED_SOURCE_HOSTS;
  const endpointUrl = options.mcpEndpointUrl ?? 'https://mcp.apify.com';
  const fetchFn = options.fetchFn ?? fetch;

  return async (params): Promise<McpFetchOutput> => {
    // 1. Validate URL against ALLOWED_SOURCE_HOSTS before any network call
    validateAllowedPublicUrl(params.url, allowedHosts);

    // 2. Enforce offline/replay isolation
    if (normalized.is_replay || normalized.canonical_profile === 'synthetic_local') {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        `Apify MCP live fetch blocked under run_profile=${normalized.canonical_profile}`
      );
    }

    if (!token) {
      throw new VeriWasteError(
        'VW_FORBIDDEN',
        'APIFY_TOKEN is not configured for live Apify MCP fetch'
      );
    }

    const timeoutMs = params.timeoutMs ?? options.timeoutMs ?? 8000;
    const response = await fetchFn(endpointUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `tariff-fetch-${Date.now()}`,
        method: 'tools/call',
        params: {
          name: params.tool,
          arguments: {
            url: params.url,
            maxBytes: params.maxBytes,
          },
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const rawText = await response.text();
    if (!response.ok) {
      return {
        finalUrl: params.url,
        statusCode: response.status,
        contentType: response.headers.get('content-type') ?? 'text/plain',
        body: rawText,
      };
    }

    let finalUrl = params.url;
    let statusCode = response.status;
    let contentType = response.headers.get('content-type') ?? 'text/html';
    let body = rawText;
    let redirectChain: string[] | undefined;

    try {
      const json = JSON.parse(rawText) as Record<string, unknown>;
      const result = (json.result ?? json) as Record<string, unknown>;
      if (typeof result.body === 'string') {
        body = result.body;
        if (typeof result.finalUrl === 'string') finalUrl = result.finalUrl;
        if (typeof result.statusCode === 'number') statusCode = result.statusCode;
        if (typeof result.contentType === 'string') contentType = result.contentType;
        if (Array.isArray(result.redirectChain)) {
          redirectChain = result.redirectChain.filter((x): x is string => typeof x === 'string');
        }
      } else if (Array.isArray(result.content)) {
        const textBlock = result.content.find(
          (c): c is { text: string } =>
            Boolean(c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string')
        );
        if (textBlock) {
          body = textBlock.text;
        }
      }
    } catch {
      // Non-JSON upstream body -> preserve rawText as body
    }

    return {
      finalUrl,
      statusCode,
      contentType,
      body,
      redirectChain,
    };
  };
}

export function computeTariffDiffFromPrior(params: {
  readonly existingApprovedSnapshot?: MunicipalTariffSnapshot | null;
  readonly newParsedRules: Record<string, unknown>;
  readonly newSha256: string;
}): TariffDiffFromPrior {
  const prior = params.existingApprovedSnapshot ?? null;
  const priorRules = prior?.parsed_rules ?? {};
  const nextRules = params.newParsedRules;

  const priorKeys = new Set(Object.keys(priorRules));
  const nextKeys = new Set(Object.keys(nextRules));

  const addedKeys: string[] = [];
  const removedKeys: string[] = [];
  const changedKeys: string[] = [];

  for (const k of nextKeys) {
    if (!priorKeys.has(k)) {
      addedKeys.push(k);
    } else if (JSON.stringify(priorRules[k]) !== JSON.stringify(nextRules[k])) {
      changedKeys.push(k);
    }
  }
  for (const k of priorKeys) {
    if (!nextKeys.has(k)) {
      removedKeys.push(k);
    }
  }

  return {
    prior_snapshot_id: prior?.id ?? null,
    prior_sha256: prior?.raw_object_sha256 ?? null,
    new_sha256: params.newSha256,
    changed_keys: changedKeys.sort(),
    added_keys: addedKeys.sort(),
    removed_keys: removedKeys.sort(),
  };
}

export function loadArchivedTariffSnapshot(
  snapshot: MunicipalTariffSnapshot
): MunicipalTariffSnapshot {
  // Replay/archived snapshots MUST NEVER be tagged is_live: true
  return {
    ...snapshot,
    is_live: false,
    is_replay: true,
  };
}

function defaultTariffRuleParser(body: string, finalUrl: string): Record<string, unknown> {
  return {
    source_url: finalUrl,
    content_length: body.length,
    extracted_at_parser: 'default_tariff_text_parser_v1',
    excerpt: body.slice(0, 500),
  };
}

export async function fetchPublicTariffViaMcp(
  params: TariffSyncFetchParams
): Promise<TariffSyncFetchResult> {
  const allowedHosts = params.allowedHosts ?? DEFAULT_ALLOWED_PUBLIC_HOSTS;
  validateAllowedPublicUrl(params.url, allowedHosts);

  const normalized = normalizeRunProfile(
    params.runProfile ?? process.env.RUN_PROFILE,
    params.replayMode ?? process.env.REPLAY_MODE === 'true'
  );
  const maxBytes = params.maxBytes ?? 2 * 1024 * 1024;
  const timeoutMs = params.timeoutMs ?? 8000;

  // Offline / Replay mode: zero network calls, use archived snapshot if present
  if (normalized.is_replay || normalized.canonical_profile === 'synthetic_local') {
    if (params.archivedSnapshot) {
      const archived = loadArchivedTariffSnapshot(params.archivedSnapshot);
      const unchanged =
        params.existingApprovedSnapshot &&
        params.existingApprovedSnapshot.raw_object_sha256 === archived.raw_object_sha256;
      const diffFromPrior = unchanged
        ? null
        : computeTariffDiffFromPrior({
            existingApprovedSnapshot: params.existingApprovedSnapshot,
            newParsedRules: archived.parsed_rules,
            newSha256: archived.raw_object_sha256,
          });
      return {
        status: unchanged ? 'unchanged' : 'candidate_created',
        is_live: false,
        is_replay: true,
        preserve_published: true,
        candidate_snapshot: unchanged ? null : archived,
        diff_from_prior: diffFromPrior,
        diff_summary: unchanged
          ? null
          : {
              source: 'archived_replay_snapshot',
              raw_object_sha256: archived.raw_object_sha256,
              diff_from_prior: diffFromPrior,
            },
        message: unchanged
          ? 'Replay tariff matches existing approved snapshot'
          : 'Loaded archived tariff snapshot in offline/replay mode (is_replay=true)',
      };
    }
    return {
      status: 'upstream_error_preserved',
      is_live: false,
      is_replay: true,
      preserve_published: true,
      candidate_snapshot: null,
      diff_from_prior: null,
      diff_summary: null,
      message: 'Offline/replay mode active and no archived snapshot provided; published tariff preserved',
    };
  }

  if (!params.mcpRunner) {
    return {
      status: 'upstream_error_preserved',
      is_live: false,
      is_replay: false,
      preserve_published: true,
      candidate_snapshot: null,
      diff_from_prior: null,
      diff_summary: null,
      message: 'Apify MCP runner not configured; published tariff preserved intact',
    };
  }

  let output: McpFetchOutput;
  try {
    output = await params.mcpRunner({
      url: params.url,
      tool: 'web-fetch',
      maxBytes,
      timeoutMs,
    });
  } catch (err) {
    return {
      status: 'upstream_error_preserved',
      is_live: true,
      is_replay: false,
      preserve_published: true,
      candidate_snapshot: null,
      diff_from_prior: null,
      diff_summary: { error: (err as Error).message },
      message: `Upstream Apify MCP fetch failed (${(err as Error).message}); published tariff preserved`,
    };
  }

  // Validate redirect chain & final URL against allowlist
  try {
    for (const hop of output.redirectChain ?? []) {
      validateAllowedPublicUrl(hop, allowedHosts);
    }
    validateAllowedPublicUrl(output.finalUrl, allowedHosts);
  } catch (err) {
    return {
      status: 'upstream_error_preserved',
      is_live: true,
      is_replay: false,
      preserve_published: true,
      candidate_snapshot: null,
      diff_from_prior: null,
      diff_summary: { redirect_blocked: (err as Error).message },
      message: `Blocked redirect outside ALLOWED_PUBLIC_HOSTS; published tariff preserved`,
    };
  }

  // Empty page or HTTP error MUST preserve published snapshots intact (E11)
  if (output.statusCode >= 400 || output.body.trim().length === 0) {
    return {
      status: 'upstream_error_preserved',
      is_live: true,
      is_replay: false,
      preserve_published: true,
      candidate_snapshot: null,
      diff_from_prior: null,
      diff_summary: {
        status_code: output.statusCode,
        empty_body: output.body.trim().length === 0,
      },
      message: `Upstream returned status ${output.statusCode} or empty page; published tariff preserved`,
    };
  }

  if (Buffer.byteLength(output.body, 'utf8') > maxBytes) {
    return {
      status: 'upstream_error_preserved',
      is_live: true,
      is_replay: false,
      preserve_published: true,
      candidate_snapshot: null,
      diff_from_prior: null,
      diff_summary: { byte_limit_exceeded: maxBytes },
      message: 'Upstream response exceeded maxBytes; published tariff preserved',
    };
  }

  const sha256 = createHash('sha256').update(output.body, 'utf8').digest('hex');
  if (
    params.existingApprovedSnapshot &&
    params.existingApprovedSnapshot.raw_object_sha256 === sha256
  ) {
    return {
      status: 'unchanged',
      is_live: true,
      is_replay: false,
      preserve_published: true,
      candidate_snapshot: null,
      diff_from_prior: null,
      diff_summary: null,
      message: 'Tariff content unchanged; updated check timestamp only',
    };
  }

  let parsedRules: Record<string, unknown>;
  try {
    parsedRules = params.parseRules
      ? params.parseRules(output.body, output.finalUrl)
      : defaultTariffRuleParser(output.body, output.finalUrl);
    if (!parsedRules || typeof parsedRules !== 'object' || Object.keys(parsedRules).length === 0) {
      throw new Error('Parsed tariff rules object is empty');
    }
  } catch (err) {
    return {
      status: 'upstream_error_preserved',
      is_live: true,
      is_replay: false,
      preserve_published: true,
      candidate_snapshot: null,
      diff_from_prior: null,
      diff_summary: {
        altered_format: true,
        error: (err as Error).message,
      },
      message: `Upstream tariff format altered or unparseable (${(err as Error).message}); published tariff preserved`,
    };
  }

  const diffFromPrior = computeTariffDiffFromPrior({
    existingApprovedSnapshot: params.existingApprovedSnapshot,
    newParsedRules: parsedRules,
    newSha256: sha256,
  });

  const nowIso = new Date().toISOString();
  const candidate: MunicipalTariffSnapshot = {
    id: crypto.randomUUID(),
    org_id: null,
    source_id: params.source_id,
    jurisdiction: params.jurisdiction,
    source_url: output.finalUrl,
    customer_class: params.customer_class,
    fetched_at: nowIso,
    effective_from: params.effective_from,
    effective_to: params.effective_to ?? null,
    raw_object_sha256: sha256,
    parser_version: params.parser_version,
    parsed_rules: parsedRules,
    raw_content_ref: `tariffs/raw/${sha256}.txt`,
    is_live: true,
    is_replay: false,
    status: 'candidate',
    reviewed_by: null,
    reviewed_at: null,
    created_at: nowIso,
  };

  return {
    status: 'candidate_created',
    is_live: true,
    is_replay: false,
    preserve_published: true,
    candidate_snapshot: candidate,
    diff_from_prior: diffFromPrior,
    diff_summary: {
      prior_sha256: params.existingApprovedSnapshot?.raw_object_sha256 ?? null,
      new_sha256: sha256,
      final_url: output.finalUrl,
      diff_from_prior: diffFromPrior,
    },
    message: 'Candidate tariff snapshot created for independent review',
  };
}

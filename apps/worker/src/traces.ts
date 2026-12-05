import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { TraceDecision } from '@veriwaste/contracts';
import type { OperationalAgentRole } from '@veriwaste/factory';

const FORBIDDEN_KEY_PATTERN =
  /^(?:raw_text|raw_pdf|raw_body|raw_response|pdf_text|pdf_bytes|media_bytes|audio_bytes|video_bytes|image_bytes|base64|image_base64|data_url|password|password_hash|secret|secret_key|api_key|access_key|aws_access_key_id|aws_secret_access_key|aws_session_token|apify_token|private_key|token|csrf_token|upload_token|authorization|cookie|signed_url|storage_rel_path|sanitized_rel_path|absolute_path|file_path|bank_account|bank_account_fingerprint|bank_routing_last4|routing_number|ssn|email|phone|remit_to_name|remit_to_address|support_snippet|clause_text|transcript|voice_transcript|ocr_text|invoice_number)$/i;

const SENSITIVE_VALUE_REGEX =
  /(?:[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|\b\d{9,17}\b|\bAKIA[0-9A-Z]{16}\b|\bASIA[0-9A-Z]{16}\b|\bBearer\s+[A-Za-z0-9._-]{8,}\b|\bapify_api_[A-Za-z0-9_-]+\b|\bpostgres(?:ql)?:\/\/\S+|\/Users\/|\/var\/|\/tmp\/|data:(?:image|audio|video)\/)/g;

export function scrubWorkerTraceMetadata(
  input: Record<string, unknown> | null | undefined,
  depth = 0
): Record<string, unknown> {
  if (!input || depth > 4) return {};
  const out: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(input)) {
    if (FORBIDDEN_KEY_PATTERN.test(key)) {
      continue;
    }
    if (val === null || typeof val === 'number' || typeof val === 'boolean') {
      out[key] = val;
    } else if (typeof val === 'string') {
      out[key] = val.replace(SENSITIVE_VALUE_REGEX, '[REDACTED]').slice(0, 240);
    } else if (Array.isArray(val)) {
      out[key] = val.slice(0, 25).map((item) => {
        if (item === null || typeof item === 'number' || typeof item === 'boolean') return item;
        if (typeof item === 'string') {
          return item.replace(SENSITIVE_VALUE_REGEX, '[REDACTED]').slice(0, 240);
        }
        if (typeof item === 'object') {
          return scrubWorkerTraceMetadata(item as Record<string, unknown>, depth + 1);
        }
        return null;
      });
    } else if (typeof val === 'object') {
      out[key] = scrubWorkerTraceMetadata(val as Record<string, unknown>, depth + 1);
    }
  }
  return out;
}

export async function getOrgDailySpendUsd(
  client: PoolClient,
  orgId: string
): Promise<number> {
  const res = await client.query<{ spent: string | null }>(
    `SELECT COALESCE(SUM(cost_usd), 0)::text AS spent
     FROM agent_trace_logs
     WHERE org_id = $1
       AND created_at >= date_trunc('day', now() AT TIME ZONE 'America/Los_Angeles') AT TIME ZONE 'America/Los_Angeles'`,
    [orgId]
  );
  const val = Number(res.rows[0]?.spent ?? 0);
  return Number.isFinite(val) ? val : 0;
}

export async function emitWorkerTraceSpan(
  client: PoolClient,
  params: {
    readonly orgId: string;
    readonly siteId?: string | null;
    readonly traceId: string;
    readonly parentSpanId?: string | null;
    readonly jobId?: string | null;
    readonly runId?: string | null;
    readonly actorRole: string;
    readonly agentName: OperationalAgentRole;
    readonly toolName?: string | null;
    readonly promptVersion?: string | null;
    readonly modelId?: string | null;
    readonly modelVersion?: string | null;
    readonly latencyMs?: number;
    readonly tokensIn?: number | null;
    readonly tokensCached?: number | null;
    readonly tokensOut?: number | null;
    readonly costUsd?: number | null;
    readonly costIsEstimated?: boolean;
    readonly decision: TraceDecision;
    readonly reasonCode?: string | null;
    readonly metadata?: Record<string, unknown>;
    readonly isReplay?: boolean;
  }
): Promise<string> {
  const spanId = randomUUID();
  const scrubbed = scrubWorkerTraceMetadata(params.metadata);
  await client.query(
    `INSERT INTO agent_trace_logs (
       id, org_id, site_id, trace_id, span_id, parent_span_id, job_id, run_id,
       actor_role, agent_name, tool_name, prompt_version, model_id, model_version,
       latency_ms, tokens_in, tokens_cached, tokens_out, cost_usd, cost_is_estimated,
       decision, reason_code, metadata_scrubbed, is_replay
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8,
       $9, $10, $11, $12, $13, $14,
       $15, $16, $17, $18, $19, $20,
       $21, $22, $23, $24
     )`,
    [
      randomUUID(),
      params.orgId,
      params.siteId ?? null,
      params.traceId,
      spanId,
      params.parentSpanId ?? null,
      params.jobId ?? null,
      params.runId ?? null,
      params.actorRole,
      params.agentName,
      params.toolName ?? null,
      params.promptVersion ?? '1.0.0',
      params.modelId ?? 'deterministic',
      params.modelVersion ?? '1.0',
      Math.max(0, Math.round(params.latencyMs ?? 0)),
      params.tokensIn ?? null,
      params.tokensCached ?? null,
      params.tokensOut ?? null,
      params.costUsd ?? 0,
      params.costIsEstimated ?? false,
      params.decision,
      params.reasonCode ?? null,
      JSON.stringify(scrubbed),
      params.isReplay ?? false,
    ]
  );
  return spanId;
}

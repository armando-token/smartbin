import { createHash, createHmac, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  normalizeRunProfile,
  VeriWasteError,
  type CanonicalRunProfile,
  type RunProfile,
} from '@veriwaste/contracts';

export interface AwsCredentials {
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
}

export interface BedrockProviderRunTelemetry {
  readonly id: string;
  readonly run_profile: CanonicalRunProfile;
  readonly provider_type: 'bedrock';
  readonly model_or_actor_id: string;
  readonly replay_key: string | null;
  readonly is_replay: boolean;
  readonly status: 'ok' | 'error' | 'blocked_budget' | 'blocked_policy' | 'replay_hit';
  readonly latency_ms: number;
  readonly tokens_in: number | null;
  readonly tokens_out: number | null;
  readonly cost_usd: number | null;
  readonly cost_display: string;
  readonly rejected_fields: readonly string[];
  readonly request_digest: string;
  readonly response_digest: string | null;
  readonly auto_confirm_allowed: false;
  readonly created_at: string;
}

export interface BedrockReplayEntry {
  readonly model_id: string;
  readonly raw_text: string;
  readonly tokens_in?: number | null;
  readonly tokens_out?: number | null;
  readonly cost_usd?: number | null;
}

export interface BedrockSemanticCheckResult {
  readonly valid: boolean;
  readonly rejected_fields: readonly string[];
  readonly reason?: string;
}

export interface BedrockRunnerOptions {
  readonly runProfile?: RunProfile;
  readonly replayMode?: boolean;
  readonly bedrockEnabled?: boolean;
  readonly awsRegion?: string;
  readonly modelId?: string;
  readonly credentials?: AwsCredentials | null;
  readonly maxJobCostUsd?: number;
  readonly orgDailyBudgetUsd?: number;
  readonly orgDailySpentUsd?: number;
  readonly costPer1kInputTokensUsd?: number | null;
  readonly costPer1kOutputTokensUsd?: number | null;
  readonly timeoutMs?: number;
  readonly replayArchive?:
    | ReadonlyMap<string, BedrockReplayEntry>
    | Readonly<Record<string, BedrockReplayEntry>>;
  readonly onTelemetry?: (telemetry: BedrockProviderRunTelemetry) => void | Promise<void>;
  readonly fetchFn?: typeof fetch;
}

export interface BedrockStructuredRequest<TOutput> {
  readonly prompt: string;
  readonly systemPrompt?: string;
  readonly imageBytes?: Uint8Array;
  readonly imageFormat?: 'png' | 'jpeg' | 'webp';
  readonly replayKey?: string;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly estimatedCostUsd?: number;
  readonly outputSchema: z.ZodType<TOutput>;
  readonly semanticValidator?: (parsed: TOutput) => BedrockSemanticCheckResult;
}

export interface BedrockStructuredResponse<TOutput> {
  readonly ok: boolean;
  readonly status: 'proposed' | 'needs_review';
  readonly auto_confirmed: false;
  readonly output: TOutput | null;
  readonly raw_text: string | null;
  readonly rejected_fields: readonly string[];
  readonly error_code: string | null;
  readonly telemetry: BedrockProviderRunTelemetry;
  readonly replay_entry: BedrockReplayEntry | null;
}

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function awsRfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

export function signAwsSigV4Request(params: {
  readonly method: string;
  readonly url: string;
  readonly region: string;
  readonly service: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly credentials: AwsCredentials;
  readonly now?: Date;
}): Record<string, string> {
  const parsedUrl = new URL(params.url);
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const normalizedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(params.headers)) {
    normalizedHeaders[k.toLowerCase()] = v.trim();
  }
  normalizedHeaders['host'] = parsedUrl.host;
  normalizedHeaders['x-amz-date'] = amzDate;
  if (params.credentials.sessionToken) {
    normalizedHeaders['x-amz-security-token'] = params.credentials.sessionToken;
  }

  const sortedHeaderKeys = Object.keys(normalizedHeaders).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((k) => `${k}:${normalizedHeaders[k]}\n`)
    .join('');
  const signedHeaders = sortedHeaderKeys.join(';');
  const payloadHash = sha256Hex(params.body);

  // URI-encode path segments per AWS SigV4 spec:
  // Non-S3 services require double-URI-encoding on CanonicalURI (e.g. ':' -> '%253A').
  const canonicalUri = parsedUrl.pathname
    .split('/')
    .map((seg) => {
      const once = awsRfc3986Encode(decodeURIComponent(seg));
      return params.service === 's3' ? once : awsRfc3986Encode(once);
    })
    .join('/');

  const canonicalQuery = [...parsedUrl.searchParams.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalRequest = [
    params.method.toUpperCase(),
    canonicalUri || '/',
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${params.region}/${params.service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.credentials.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, params.service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const outHeaders: Record<string, string> = {
    ...params.headers,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.credentials.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.credentials.sessionToken) {
    outHeaders['x-amz-security-token'] = params.credentials.sessionToken;
  }
  return outHeaders;
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenceMatch?.[1]?.trim() ?? trimmed;
}

function parseBedrockConverseText(bodyJson: unknown): {
  text: string;
  tokensIn: number | null;
  tokensOut: number | null;
} {
  if (!bodyJson || typeof bodyJson !== 'object') {
    throw new Error('Empty or non-object Bedrock response');
  }
  const obj = bodyJson as Record<string, unknown>;
  const output = obj.output as Record<string, unknown> | undefined;
  const message = output?.message as Record<string, unknown> | undefined;
  const content = Array.isArray(message?.content) ? message.content : [];
  const textPart = content.find(
    (c): c is { text: string } =>
      Boolean(c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string')
  );
  if (!textPart) {
    throw new Error('Bedrock Converse response missing output.message.content[].text');
  }

  const usage = obj.usage as Record<string, unknown> | undefined;
  const tokensIn = typeof usage?.inputTokens === 'number' ? usage.inputTokens : null;
  const tokensOut = typeof usage?.outputTokens === 'number' ? usage.outputTokens : null;

  return { text: textPart.text, tokensIn, tokensOut };
}

export class BedrockModelRunner {
  private readonly canonicalProfile: CanonicalRunProfile;
  private readonly isReplay: boolean;
  private readonly bedrockEnabled: boolean;
  private readonly awsRegion: string;
  private readonly modelId: string;
  private readonly credentials: AwsCredentials | null;
  private readonly maxJobCostUsd: number;
  private readonly orgDailyBudgetUsd: number;
  private orgDailySpentUsd: number;
  private readonly costPer1kIn: number | null;
  private readonly costPer1kOut: number | null;
  private readonly timeoutMs: number;
  private readonly replayMap = new Map<string, BedrockReplayEntry>();
  private readonly onTelemetry?: (telemetry: BedrockProviderRunTelemetry) => void | Promise<void>;
  private readonly fetchFn: typeof fetch;

  constructor(options: BedrockRunnerOptions = {}) {
    const normalized = normalizeRunProfile(options.runProfile, Boolean(options.replayMode));
    this.canonicalProfile = normalized.canonical_profile;
    this.isReplay = normalized.is_replay;
    this.bedrockEnabled =
      options.bedrockEnabled ?? process.env.BEDROCK_ENABLED === 'true';
    this.awsRegion = options.awsRegion ?? (process.env.AWS_REGION?.trim() || 'us-west-2');
    this.modelId =
      options.modelId ??
      (process.env.BEDROCK_MODEL_ID?.trim() || 'anthropic.claude-3-haiku-20240307-v1:0');

    if (options.credentials !== undefined) {
      this.credentials = options.credentials;
    } else {
      const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim() || '';
      const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim() || '';
      const sessionToken = process.env.AWS_SESSION_TOKEN?.trim() || undefined;
      this.credentials =
        accessKeyId && secretAccessKey
          ? { accessKeyId, secretAccessKey, sessionToken }
          : null;
    }

    this.maxJobCostUsd = options.maxJobCostUsd ?? 0.5;
    this.orgDailyBudgetUsd = options.orgDailyBudgetUsd ?? 10.0;
    this.orgDailySpentUsd = options.orgDailySpentUsd ?? 0;
    this.costPer1kIn = options.costPer1kInputTokensUsd ?? null;
    this.costPer1kOut = options.costPer1kOutputTokensUsd ?? null;
    this.timeoutMs = options.timeoutMs ?? 15_000;

    if (options.replayArchive instanceof Map) {
      for (const [k, v] of options.replayArchive.entries()) {
        this.replayMap.set(k, v);
      }
    } else if (options.replayArchive) {
      for (const [k, v] of Object.entries(options.replayArchive)) {
        this.replayMap.set(k, v);
      }
    }

    this.onTelemetry = options.onTelemetry;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  public getFrozenReplayArchive(): Record<string, BedrockReplayEntry> {
    return Object.fromEntries(this.replayMap.entries());
  }

  private computeCostUsd(tokensIn: number | null, tokensOut: number | null): number | null {
    if (
      this.costPer1kIn === null ||
      this.costPer1kOut === null ||
      tokensIn === null ||
      tokensOut === null
    ) {
      return null;
    }
    return Number(
      ((tokensIn / 1000) * this.costPer1kIn + (tokensOut / 1000) * this.costPer1kOut).toFixed(6)
    );
  }

  private async emitTelemetry(t: BedrockProviderRunTelemetry): Promise<void> {
    if (this.onTelemetry) {
      await this.onTelemetry(t);
    }
  }

  public async invokeStructured<TOutput>(
    req: BedrockStructuredRequest<TOutput>
  ): Promise<BedrockStructuredResponse<TOutput>> {
    const requestDigest = sha256Hex(
      JSON.stringify({
        modelId: this.modelId,
        prompt: req.prompt,
        systemPrompt: req.systemPrompt ?? null,
        imageSha: req.imageBytes ? sha256Hex(req.imageBytes) : null,
      })
    );
    const replayKey = req.replayKey ?? `bedrock:${requestDigest}`;
    const startMs = Date.now();

    const validateParsed = (
      rawText: string
    ): {
      ok: boolean;
      output: TOutput | null;
      rejected_fields: string[];
      error_code: string | null;
    } => {
      let jsonVal: unknown;
      try {
        jsonVal = JSON.parse(stripJsonFence(rawText));
      } catch {
        return {
          ok: false,
          output: null,
          rejected_fields: ['__json_parse__'],
          error_code: 'BEDROCK_INVALID_JSON',
        };
      }

      const zodRes = req.outputSchema.safeParse(jsonVal);
      if (!zodRes.success) {
        const rejected = zodRes.error.issues.map((i) =>
          i.path.length > 0 ? i.path.join('.') : '__root__'
        );
        return {
          ok: false,
          output: null,
          rejected_fields: rejected,
          error_code: 'BEDROCK_SCHEMA_VALIDATION_FAILED',
        };
      }

      if (req.semanticValidator) {
        const sem = req.semanticValidator(zodRes.data);
        if (!sem.valid) {
          return {
            ok: false,
            output: null,
            rejected_fields: [...sem.rejected_fields],
            error_code: sem.reason ?? 'BEDROCK_SEMANTIC_VALIDATION_FAILED',
          };
        }
      }

      return {
        ok: true,
        output: zodRes.data,
        rejected_fields: [],
        error_code: null,
      };
    };

    // 1. Replay mode: ZERO network calls
    if (this.isReplay) {
      const archived = this.replayMap.get(replayKey);
      if (!archived) {
        const telemetry: BedrockProviderRunTelemetry = {
          id: randomUUID(),
          run_profile: this.canonicalProfile,
          provider_type: 'bedrock',
          model_or_actor_id: this.modelId,
          replay_key: replayKey,
          is_replay: true,
          status: 'error',
          latency_ms: 0,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_display: 'unknown',
          rejected_fields: [],
          request_digest: requestDigest,
          response_digest: null,
          auto_confirm_allowed: false,
          created_at: new Date().toISOString(),
        };
        await this.emitTelemetry(telemetry);
        return {
          ok: false,
          status: 'needs_review',
          auto_confirmed: false,
          output: null,
          raw_text: null,
          rejected_fields: [],
          error_code: 'REPLAY_ENTRY_MISSING',
          telemetry,
          replay_entry: null,
        };
      }

      const validated = validateParsed(archived.raw_text);
      const telemetry: BedrockProviderRunTelemetry = {
        id: randomUUID(),
        run_profile: this.canonicalProfile,
        provider_type: 'bedrock',
        model_or_actor_id: archived.model_id,
        replay_key: replayKey,
        is_replay: true,
        status: validated.ok ? 'replay_hit' : 'error',
        latency_ms: 0,
        tokens_in: archived.tokens_in ?? null,
        tokens_out: archived.tokens_out ?? null,
        cost_usd: archived.cost_usd ?? null,
        cost_display:
          archived.cost_usd !== undefined && archived.cost_usd !== null
            ? `$${archived.cost_usd.toFixed(6)}`
            : 'unknown',
        rejected_fields: validated.rejected_fields,
        request_digest: requestDigest,
        response_digest: sha256Hex(archived.raw_text),
        auto_confirm_allowed: false,
        created_at: new Date().toISOString(),
      };
      await this.emitTelemetry(telemetry);
      return {
        ok: validated.ok,
        status: validated.ok ? 'proposed' : 'needs_review',
        auto_confirmed: false,
        output: validated.output,
        raw_text: archived.raw_text,
        rejected_fields: validated.rejected_fields,
        error_code: validated.error_code,
        telemetry,
        replay_entry: archived,
      };
    }

    // 2. Policy isolation: synthetic_local or BEDROCK_ENABLED=false MUST NOT make outbound calls
    if (this.canonicalProfile === 'synthetic_local' || !this.bedrockEnabled) {
      const telemetry: BedrockProviderRunTelemetry = {
        id: randomUUID(),
        run_profile: this.canonicalProfile,
        provider_type: 'bedrock',
        model_or_actor_id: this.modelId,
        replay_key: replayKey,
        is_replay: false,
        status: 'blocked_policy',
        latency_ms: 0,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_display: 'unknown',
        rejected_fields: [],
        request_digest: requestDigest,
        response_digest: null,
        auto_confirm_allowed: false,
        created_at: new Date().toISOString(),
      };
      await this.emitTelemetry(telemetry);
      return {
        ok: false,
        status: 'needs_review',
        auto_confirmed: false,
        output: null,
        raw_text: null,
        rejected_fields: [],
        error_code: 'BEDROCK_DISABLED_FOR_PROFILE',
        telemetry,
        replay_entry: null,
      };
    }

    // 3. Budget check BEFORE network call
    const estCost = req.estimatedCostUsd ?? 0;
    if (
      estCost > this.maxJobCostUsd ||
      this.orgDailySpentUsd + estCost > this.orgDailyBudgetUsd ||
      this.orgDailySpentUsd >= this.orgDailyBudgetUsd
    ) {
      const telemetry: BedrockProviderRunTelemetry = {
        id: randomUUID(),
        run_profile: this.canonicalProfile,
        provider_type: 'bedrock',
        model_or_actor_id: this.modelId,
        replay_key: replayKey,
        is_replay: false,
        status: 'blocked_budget',
        latency_ms: 0,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_display: 'unknown',
        rejected_fields: [],
        request_digest: requestDigest,
        response_digest: null,
        auto_confirm_allowed: false,
        created_at: new Date().toISOString(),
      };
      await this.emitTelemetry(telemetry);
      throw new VeriWasteError(
        'VW_BUDGET_EXCEEDED',
        `Bedrock budget exceeded (daily_spent=${this.orgDailySpentUsd}, daily_budget=${this.orgDailyBudgetUsd}, max_job=${this.maxJobCostUsd})`
      );
    }

    // 4. Credentials check
    if (!this.credentials) {
      const telemetry: BedrockProviderRunTelemetry = {
        id: randomUUID(),
        run_profile: this.canonicalProfile,
        provider_type: 'bedrock',
        model_or_actor_id: this.modelId,
        replay_key: replayKey,
        is_replay: false,
        status: 'error',
        latency_ms: Date.now() - startMs,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_display: 'unknown',
        rejected_fields: [],
        request_digest: requestDigest,
        response_digest: null,
        auto_confirm_allowed: false,
        created_at: new Date().toISOString(),
      };
      await this.emitTelemetry(telemetry);
      return {
        ok: false,
        status: 'needs_review',
        auto_confirmed: false,
        output: null,
        raw_text: null,
        rejected_fields: [],
        error_code: 'BEDROCK_CREDENTIALS_ABSENT',
        telemetry,
        replay_entry: null,
      };
    }

    // 5. Invoke AWS Bedrock Converse API with SigV4
    const endpoint = `https://bedrock-runtime.${this.awsRegion}.amazonaws.com/model/${encodeURIComponent(this.modelId)}/converse`;
    const userContent: Array<Record<string, unknown>> = [{ text: req.prompt }];
    if (req.imageBytes) {
      userContent.push({
        image: {
          format: req.imageFormat ?? 'jpeg',
          source: { bytes: Buffer.from(req.imageBytes).toString('base64') },
        },
      });
    }

    const requestBody = JSON.stringify({
      ...(req.systemPrompt ? { system: [{ text: req.systemPrompt }] } : {}),
      messages: [{ role: 'user', content: userContent }],
      inferenceConfig: {
        maxTokens: req.maxTokens ?? 1024,
        temperature: req.temperature ?? 0,
      },
    });

    const signedHeaders = signAwsSigV4Request({
      method: 'POST',
      url: endpoint,
      region: this.awsRegion,
      service: 'bedrock',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: requestBody,
      credentials: this.credentials,
    });

    try {
      const response = await this.fetchFn(endpoint, {
        method: 'POST',
        headers: signedHeaders,
        body: requestBody,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      const latencyMs = Math.max(0, Date.now() - startMs);
      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        const telemetry: BedrockProviderRunTelemetry = {
          id: randomUUID(),
          run_profile: this.canonicalProfile,
          provider_type: 'bedrock',
          model_or_actor_id: this.modelId,
          replay_key: replayKey,
          is_replay: false,
          status: 'error',
          latency_ms: latencyMs,
          tokens_in: null,
          tokens_out: null,
          cost_usd: null,
          cost_display: 'unknown',
          rejected_fields: [],
          request_digest: requestDigest,
          response_digest: errBody ? sha256Hex(errBody) : null,
          auto_confirm_allowed: false,
          created_at: new Date().toISOString(),
        };
        await this.emitTelemetry(telemetry);
        return {
          ok: false,
          status: 'needs_review',
          auto_confirmed: false,
          output: null,
          raw_text: errBody || null,
          rejected_fields: [],
          error_code: `BEDROCK_HTTP_${response.status}`,
          telemetry,
          replay_entry: null,
        };
      }

      const bodyJson = (await response.json()) as unknown;
      const parsedResp = parseBedrockConverseText(bodyJson);
      const computedCost = this.computeCostUsd(parsedResp.tokensIn, parsedResp.tokensOut);

      if (computedCost !== null) {
        if (
          computedCost > this.maxJobCostUsd ||
          this.orgDailySpentUsd + computedCost > this.orgDailyBudgetUsd
        ) {
          const telemetry: BedrockProviderRunTelemetry = {
            id: randomUUID(),
            run_profile: this.canonicalProfile,
            provider_type: 'bedrock',
            model_or_actor_id: this.modelId,
            replay_key: replayKey,
            is_replay: false,
            status: 'blocked_budget',
            latency_ms: latencyMs,
            tokens_in: parsedResp.tokensIn,
            tokens_out: parsedResp.tokensOut,
            cost_usd: computedCost,
            cost_display: `$${computedCost.toFixed(6)}`,
            rejected_fields: [],
            request_digest: requestDigest,
            response_digest: sha256Hex(parsedResp.text),
            auto_confirm_allowed: false,
            created_at: new Date().toISOString(),
          };
          await this.emitTelemetry(telemetry);
          throw new VeriWasteError('VW_BUDGET_EXCEEDED', 'Bedrock invocation exceeded cost budget');
        }
        this.orgDailySpentUsd = Number((this.orgDailySpentUsd + computedCost).toFixed(6));
      }

      const validated = validateParsed(parsedResp.text);
      const replayEntry: BedrockReplayEntry = {
        model_id: this.modelId,
        raw_text: parsedResp.text,
        tokens_in: parsedResp.tokensIn,
        tokens_out: parsedResp.tokensOut,
        cost_usd: computedCost,
      };
      if (validated.ok) {
        this.replayMap.set(replayKey, replayEntry);
      }

      const telemetry: BedrockProviderRunTelemetry = {
        id: randomUUID(),
        run_profile: this.canonicalProfile,
        provider_type: 'bedrock',
        model_or_actor_id: this.modelId,
        replay_key: replayKey,
        is_replay: false,
        status: validated.ok ? 'ok' : 'error',
        latency_ms: latencyMs,
        tokens_in: parsedResp.tokensIn,
        tokens_out: parsedResp.tokensOut,
        cost_usd: computedCost,
        cost_display: computedCost !== null ? `$${computedCost.toFixed(6)}` : 'unknown',
        rejected_fields: validated.rejected_fields,
        request_digest: requestDigest,
        response_digest: sha256Hex(parsedResp.text),
        auto_confirm_allowed: false,
        created_at: new Date().toISOString(),
      };
      await this.emitTelemetry(telemetry);

      return {
        ok: validated.ok,
        status: validated.ok ? 'proposed' : 'needs_review',
        auto_confirmed: false,
        output: validated.output,
        raw_text: parsedResp.text,
        rejected_fields: validated.rejected_fields,
        error_code: validated.error_code,
        telemetry,
        replay_entry: replayEntry,
      };
    } catch (err) {
      if (err instanceof VeriWasteError) {
        throw err;
      }
      const latencyMs = Math.max(0, Date.now() - startMs);
      const isTimeout =
        err instanceof Error &&
        (err.name === 'TimeoutError' || err.name === 'AbortError' || /timeout/i.test(err.message));
      const telemetry: BedrockProviderRunTelemetry = {
        id: randomUUID(),
        run_profile: this.canonicalProfile,
        provider_type: 'bedrock',
        model_or_actor_id: this.modelId,
        replay_key: replayKey,
        is_replay: false,
        status: 'error',
        latency_ms: latencyMs,
        tokens_in: null,
        tokens_out: null,
        cost_usd: null,
        cost_display: 'unknown',
        rejected_fields: [],
        request_digest: requestDigest,
        response_digest: null,
        auto_confirm_allowed: false,
        created_at: new Date().toISOString(),
      };
      await this.emitTelemetry(telemetry);
      return {
        ok: false,
        status: 'needs_review',
        auto_confirmed: false,
        output: null,
        raw_text: null,
        rejected_fields: [],
        error_code: isTimeout ? 'BEDROCK_TIMEOUT' : 'BEDROCK_NETWORK_ERROR',
        telemetry,
        replay_entry: null,
      };
    }
  }

  /**
   * Adapts BedrockModelRunner to M1ModelRouter's `liveModelRunner` contract.
   */
  public createLiveModelRunner<TOutput>(params: {
    readonly buildRequest: (ctx: {
      readonly modelId: string;
      readonly effectiveImageDimensionPx: number;
      readonly effectiveContextWindow: number;
    }) => BedrockStructuredRequest<TOutput>;
  }) {
    return async (ctx: {
      readonly localModelUrl: string;
      readonly modelId: string;
      readonly effectiveImageDimensionPx: number;
      readonly effectiveContextWindow: number;
    }) => {
      const req = params.buildRequest({
        modelId: ctx.modelId || this.modelId,
        effectiveImageDimensionPx: ctx.effectiveImageDimensionPx,
        effectiveContextWindow: ctx.effectiveContextWindow,
      });
      const res = await this.invokeStructured(req);
      if (!res.ok || res.output === null) {
        throw new Error(res.error_code ?? 'BEDROCK_STRUCTURED_OUTPUT_FAILED');
      }
      return {
        output: res.output,
        latency_ms: res.telemetry.latency_ms,
        tokens_in: res.telemetry.tokens_in,
        tokens_out: res.telemetry.tokens_out,
      };
    };
  }
}

export function createBedrockModelRunner(options: BedrockRunnerOptions = {}): BedrockModelRunner {
  return new BedrockModelRunner(options);
}

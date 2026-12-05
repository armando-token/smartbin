import { normalizeRunProfile, VeriWasteError, type RunProfile } from '@veriwaste/contracts';
import {
  inspectMacMemoryPressure,
  loadLocalModelManifest,
  type LocalModelManifest,
  type MemoryPressureSnapshot,
  type VmStatRunner,
} from './memory.js';

export type ModelStatus = 'ok' | 'absent' | 'offline' | 'replay_only';

export interface RouterTaskRequest<TOutput = unknown> {
  readonly task_type: 'extract_pdf' | 'vision_bin' | 'draft_dispute' | 'guardian_review';
  readonly role: 'Extractor' | 'VisualAnalyst' | 'Drafter' | 'Guardian';
  readonly replay_key?: string;
  readonly page_count?: number;
  readonly image_count?: number;
  readonly image_dimension_px?: number;
  readonly context_tokens?: number;
  readonly site_cloud_authorized?: boolean;
  readonly deterministicFallback: () => Promise<TOutput>;
  readonly liveModelRunner?: (params: {
    readonly localModelUrl: string;
    readonly modelId: string;
    readonly effectiveImageDimensionPx: number;
    readonly effectiveContextWindow: number;
  }) => Promise<{
    readonly output: TOutput;
    readonly latency_ms: number;
    readonly tokens_in?: number | null;
    readonly tokens_out?: number | null;
  }>;
}

export interface RouterTaskResponse<TOutput = unknown> {
  readonly status: 'completed' | 'in_review';
  readonly decision: 'PASS' | 'COMPLETE' | 'REVIEW';
  readonly model_status: ModelStatus;
  readonly is_replay: boolean;
  readonly model_id: string | null;
  readonly latency_ms: number | null;
  readonly tokens_in: number | null;
  readonly tokens_out: number | null;
  readonly downgraded_resolution_px: number | null;
  readonly downgraded_context_window: number | null;
  readonly unloaded_model_after_task: boolean;
  readonly escalated_to_manual_review: boolean;
  readonly reason_code: string | null;
  readonly memory_snapshot: MemoryPressureSnapshot;
  readonly output: TOutput | null;
}

export interface ReplayArchiveEntry<TOutput = unknown> {
  readonly model_id: string;
  readonly output: TOutput;
  readonly tokens_in?: number | null;
  readonly tokens_out?: number | null;
}

export interface M1RouterOptions {
  readonly manifest?: LocalModelManifest;
  readonly localModelUrl?: string | null;
  readonly runProfile?: RunProfile;
  readonly replayMode?: boolean;
  readonly bedrockEnabled?: boolean;
  readonly cloudModelId?: string | null;
  readonly replayArchive?: ReadonlyMap<string, ReplayArchiveEntry> | Readonly<Record<string, ReplayArchiveEntry>>;
  readonly inferenceConcurrency?: number;
  readonly osFreememFn?: () => number;
  readonly osTotalmemFn?: () => number;
  readonly vmStatRunner?: VmStatRunner;
  readonly onUnloadModel?: (modelId: string) => Promise<void> | void;
}

class AsyncMutexQueue {
  private readonly maxConcurrency: number;
  private activeCount = 0;
  private readonly waiters: Array<() => void> = [];
  public peakConcurrent = 0;

  constructor(maxConcurrency = 1) {
    this.maxConcurrency = Math.max(1, maxConcurrency);
  }

  public async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.activeCount >= this.maxConcurrency) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
    }
    this.activeCount += 1;
    if (this.activeCount > this.peakConcurrent) {
      this.peakConcurrent = this.activeCount;
    }
    try {
      return await fn();
    } finally {
      this.activeCount -= 1;
      const next = this.waiters.shift();
      if (next) {
        next();
      }
    }
  }
}

export class M1ModelRouter {
  private readonly manifest: LocalModelManifest;
  private readonly localModelUrl: string | null;
  private readonly replayMode: boolean;
  private readonly bedrockEnabled: boolean;
  private readonly cloudModelId: string | null;
  private readonly replayMap: Map<string, ReplayArchiveEntry>;
  private readonly mutex: AsyncMutexQueue;
  private readonly osFreememFn?: () => number;
  private readonly osTotalmemFn?: () => number;
  private readonly vmStatRunner?: VmStatRunner;
  private readonly onUnloadModel?: (modelId: string) => Promise<void> | void;
  private consecutivePressureCount = 0;

  constructor(options: M1RouterOptions = {}) {
    this.manifest = options.manifest ?? loadLocalModelManifest();
    const rawUrl = options.localModelUrl ?? process.env.LOCAL_MODEL_URL ?? '';
    this.localModelUrl = rawUrl.trim().length > 0 ? rawUrl.trim() : null;
    const normalizedProfile = normalizeRunProfile(
      options.runProfile ?? process.env.RUN_PROFILE,
      options.replayMode ?? process.env.REPLAY_MODE === 'true'
    );
    this.replayMode = normalizedProfile.is_replay;
    this.bedrockEnabled =
      (options.bedrockEnabled ?? process.env.BEDROCK_ENABLED === 'true') &&
      !this.replayMode &&
      normalizedProfile.canonical_profile !== 'synthetic_local';
    this.cloudModelId = options.cloudModelId ?? (process.env.BEDROCK_MODEL_ID?.trim() || null);

    this.replayMap = new Map<string, ReplayArchiveEntry>();
    if (options.replayArchive instanceof Map) {
      for (const [k, v] of options.replayArchive.entries()) {
        this.replayMap.set(k, v);
      }
    } else if (options.replayArchive) {
      for (const [k, v] of Object.entries(options.replayArchive)) {
        this.replayMap.set(k, v);
      }
    }

    // M1 8 GB guardrail: force INFERENCE_CONCURRENCY=1 unless explicitly overridden
    const envConcurrency = process.env.INFERENCE_CONCURRENCY
      ? parseInt(process.env.INFERENCE_CONCURRENCY, 10)
      : this.manifest.runtime_guardrails.inference_concurrency;
    const concurrency = options.inferenceConcurrency ?? (Number.isFinite(envConcurrency) ? envConcurrency : 1);
    this.mutex = new AsyncMutexQueue(concurrency);
    this.osFreememFn = options.osFreememFn;
    this.osTotalmemFn = options.osTotalmemFn;
    this.vmStatRunner = options.vmStatRunner;
    this.onUnloadModel = options.onUnloadModel;
  }

  public getPeakConcurrencyObserved(): number {
    return this.mutex.peakConcurrent;
  }

  public getModelStatus(): ModelStatus {
    if (this.replayMode) return 'replay_only';
    if (!this.localModelUrl && !this.bedrockEnabled) return 'absent';
    return 'ok';
  }

  public async execute<TOutput>(
    request: RouterTaskRequest<TOutput>
  ): Promise<RouterTaskResponse<TOutput>> {
    // Enforce single-page OCR and single-image vision caps
    if (
      this.manifest.runtime_guardrails.single_page_ocr_cap &&
      request.task_type === 'extract_pdf' &&
      (request.page_count ?? 1) > 1
    ) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `M1 guardrail violation: single-page OCR cap allows at most 1 page per call (got ${request.page_count})`
      );
    }
    if (
      this.manifest.runtime_guardrails.single_image_vision_cap &&
      request.task_type === 'vision_bin' &&
      (request.image_count ?? 1) > 1
    ) {
      throw new VeriWasteError(
        'VW_VALIDATION_ERROR',
        `M1 guardrail violation: single-image vision cap allows at most 1 image per call (got ${request.image_count})`
      );
    }

    return this.mutex.runExclusive(async () => {
      const memSnapshot = await inspectMacMemoryPressure({
        thresholds: this.manifest.runtime_guardrails.memory_pressure,
        osFreememFn: this.osFreememFn,
        osTotalmemFn: this.osTotalmemFn,
        vmStatRunner: this.vmStatRunner,
      });

      // 1. REPLAY_MODE: zero network calls, canonical archived response tagged is_replay: true
      if (this.replayMode) {
        const archived = request.replay_key ? this.replayMap.get(request.replay_key) : undefined;
        if (archived) {
          return {
            status: 'completed',
            decision: 'COMPLETE',
            model_status: 'replay_only',
            is_replay: true,
            model_id: archived.model_id,
            latency_ms: null, // Never compare/fabricate replay latency against production
            tokens_in: archived.tokens_in ?? null,
            tokens_out: archived.tokens_out ?? null,
            downgraded_resolution_px: null,
            downgraded_context_window: null,
            unloaded_model_after_task: false,
            escalated_to_manual_review: false,
            reason_code: 'REPLAY_MODE_ARCHIVED_RESPONSE',
            memory_snapshot: memSnapshot,
            output: archived.output as TOutput,
          };
        }

        const fallbackOutput = await request.deterministicFallback();
        return {
          status: 'completed',
          decision: 'COMPLETE',
          model_status: 'replay_only',
          is_replay: true,
          model_id: 'veriwaste-deterministic-replay',
          latency_ms: null,
          tokens_in: null,
          tokens_out: null,
          downgraded_resolution_px: null,
          downgraded_context_window: null,
          unloaded_model_after_task: false,
          escalated_to_manual_review: false,
          reason_code: 'REPLAY_MODE_DETERMINISTIC_FALLBACK',
          memory_snapshot: memSnapshot,
          output: fallbackOutput,
        };
      }

      // 2. Resolve endpoint/profile availability first: if no live model will be invoked,
      // run deterministic fallback cleanly without incrementing/escalating LLM memory pressure.
      const profile = this.manifest.model_profiles.find(
        (p) =>
          p.role === request.role &&
          p.provider !== 'local_deterministic' &&
          (!p.requires_site_authorization || request.site_cloud_authorized)
      );
      const canUseBedrock = Boolean(this.bedrockEnabled && request.site_cloud_authorized);
      const hasEndpoint = Boolean(this.localModelUrl) || canUseBedrock;

      // If neither LOCAL_MODEL_URL nor authorized Bedrock is configured, or no liveModelRunner provided:
      // Report model_status: 'absent', NEVER fabricate LLM latency, run deterministic fallback.
      if (!hasEndpoint || !request.liveModelRunner || !profile) {
        const fallbackOutput = await request.deterministicFallback();
        return {
          status: 'completed',
          decision: 'COMPLETE',
          model_status: hasEndpoint ? 'ok' : 'absent',
          is_replay: false,
          model_id: null,
          latency_ms: null,
          tokens_in: null,
          tokens_out: null,
          downgraded_resolution_px: null,
          downgraded_context_window: null,
          unloaded_model_after_task: false,
          escalated_to_manual_review: false,
          reason_code: hasEndpoint
            ? 'DETERMINISTIC_FALLBACK_SELECTED'
            : 'LOCAL_MODEL_ABSENT_NO_FABRICATED_LATENCY',
          memory_snapshot: memSnapshot,
          output: fallbackOutput,
        };
      }

      // 3. Check memory pressure state before live model invocation
      if (memSnapshot.pressure_level === 'critical') {
        this.consecutivePressureCount += 1;
      } else if (memSnapshot.pressure_level === 'warning') {
        this.consecutivePressureCount += 1;
      } else {
        this.consecutivePressureCount = 0;
      }

      const sustainedLimit =
        this.manifest.runtime_guardrails.memory_pressure.sustained_pressure_checks;

      // Sustained critical memory pressure -> unload model and escalate to in_review rather than swapping/crashing
      if (
        memSnapshot.pressure_level === 'critical' &&
        this.consecutivePressureCount >= sustainedLimit
      ) {
        if (profile && this.onUnloadModel) {
          await this.onUnloadModel(profile.model_id);
        }
        return {
          status: 'in_review',
          decision: 'REVIEW',
          model_status: this.localModelUrl ? 'ok' : 'absent',
          is_replay: false,
          model_id: null,
          latency_ms: null,
          tokens_in: null,
          tokens_out: null,
          downgraded_resolution_px:
            this.manifest.runtime_guardrails.downgraded_image_dimension_px,
          downgraded_context_window: profile?.downgraded_context_window ?? null,
          unloaded_model_after_task: Boolean(profile),
          escalated_to_manual_review: true,
          reason_code: 'M1_SUSTAINED_MEMORY_PRESSURE',
          memory_snapshot: memSnapshot,
          output: null,
        };
      }

      // 4. Live model invocation with M1 pressure downgrading & post-task unload if under pressure
      const underPressure = memSnapshot.pressure_level !== 'normal';
      const effectiveDim = underPressure
        ? this.manifest.runtime_guardrails.downgraded_image_dimension_px
        : Math.min(
            request.image_dimension_px ??
              this.manifest.runtime_guardrails.max_image_dimension_px,
            this.manifest.runtime_guardrails.max_image_dimension_px
          );
      const effectiveContext = underPressure
        ? (profile.downgraded_context_window ?? profile.context_window ?? 2048)
        : (profile.context_window ?? 4096);
      const selectedModelId =
        canUseBedrock && !this.localModelUrl && this.cloudModelId
          ? this.cloudModelId
          : profile.model_id;

      try {
        const res = await request.liveModelRunner({
          localModelUrl: this.localModelUrl ?? 'bedrock://runtime',
          modelId: selectedModelId,
          effectiveImageDimensionPx: effectiveDim,
          effectiveContextWindow: effectiveContext,
        });

        let unloaded = false;
        if (underPressure && this.onUnloadModel) {
          await this.onUnloadModel(selectedModelId);
          unloaded = true;
        }

        return {
          status: 'completed',
          decision: 'COMPLETE',
          model_status: 'ok',
          is_replay: false,
          model_id: selectedModelId,
          latency_ms: res.latency_ms,
          tokens_in: res.tokens_in ?? null,
          tokens_out: res.tokens_out ?? null,
          downgraded_resolution_px: underPressure ? effectiveDim : null,
          downgraded_context_window: underPressure ? effectiveContext : null,
          unloaded_model_after_task: unloaded,
          escalated_to_manual_review: false,
          reason_code: underPressure ? 'M1_PRESSURE_DOWNGRADED_EXECUTION' : null,
          memory_snapshot: memSnapshot,
          output: res.output,
        };
      } catch (err) {
        if (
          err instanceof VeriWasteError &&
          (err.code === 'VW_BUDGET_EXCEEDED' || err.code === 'VW_PROMPT_INJECTION_BLOCKED')
        ) {
          return {
            status: 'in_review',
            decision: 'REVIEW',
            model_status: 'ok',
            is_replay: false,
            model_id: selectedModelId,
            latency_ms: null,
            tokens_in: null,
            tokens_out: null,
            downgraded_resolution_px: null,
            downgraded_context_window: null,
            unloaded_model_after_task: false,
            escalated_to_manual_review: true,
            reason_code: err.code,
            memory_snapshot: memSnapshot,
            output: null,
          };
        }
        // Model endpoint unreachable -> degrade cleanly to deterministic fallback / offline
        const fallbackOutput = await request.deterministicFallback();
        return {
          status: 'completed',
          decision: 'COMPLETE',
          model_status: 'offline',
          is_replay: false,
          model_id: null,
          latency_ms: null,
          tokens_in: null,
          tokens_out: null,
          downgraded_resolution_px: null,
          downgraded_context_window: null,
          unloaded_model_after_task: false,
          escalated_to_manual_review: false,
          reason_code: 'LOCAL_MODEL_OFFLINE_DETERMINISTIC_FALLBACK',
          memory_snapshot: memSnapshot,
          output: fallbackOutput,
        };
      }
    });
  }
}

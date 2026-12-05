import type { FrameQualityMetrics, FrameQualityStatus } from '@veriwaste/contracts';

export interface FrameBufferInput {
  /** Frame width in pixels */
  width: number;
  /** Frame height in pixels */
  height: number;
  /** Grayscale [0..255] or RGBA [r,g,b,a,...] buffer */
  data: Uint8Array | Uint8ClampedArray;
  /** 'grayscale' (1 byte/pixel) or 'rgba' (4 bytes/pixel) */
  format?: 'grayscale' | 'rgba';
  /** Monotonic device offset in milliseconds */
  monotonicOffsetMs: number;
  /** Optional raw encoded high-resolution still bytes (JPEG/PNG) */
  highResBytes?: Uint8Array;
  /** Optional explicit SHA-256 of highResBytes */
  byteSha256?: string;
  /** Optional active batch/event scope identifier (e.g., batch_ref or bin_id) */
  batchKey?: string;
  /** Optional camera device/facing identifier */
  cameraId?: string;
}

export interface FrameQualityThresholds {
  /** Sampling rate clamped to [2, 4] FPS (default: 3 FPS) */
  targetFps: number;
  /** Minimum Laplacian variance sharpness score (default: 35) */
  minSharpness: number;
  /** Minimum mean luminance 0..255 (default: 32) */
  minLuminance: number;
  /** Pixel intensity >= threshold counts as specular glare (default: 245) */
  glarePixelThreshold: number;
  /** Maximum allowed fraction of glare pixels 0..1 (default: 0.25) */
  maxGlareFraction: number;
  /** Minimum center-ROI edge density 0..1 (default: 0.035) */
  minCenterEdgeDensity: number;
  /** Maximum normalized mean absolute pixel delta between consecutive stable frames (default: 12) */
  maxMotionDelta: number;
  /** Required consecutive stable & quality-ok frames N before auto-capture (default: 3) */
  requiredStableFrames: number;
  /** Minimum fraction of center-ROI edge density to treat a target unit/display as framed (default: 0.05) */
  minUnitFramingDensity: number;
}

export const DEFAULT_FRAME_QUALITY_THRESHOLDS: FrameQualityThresholds = {
  targetFps: 3,
  minSharpness: 35,
  minLuminance: 32,
  glarePixelThreshold: 245,
  maxGlareFraction: 0.25,
  minCenterEdgeDensity: 0.035,
  maxMotionDelta: 12,
  requiredStableFrames: 3,
  minUnitFramingDensity: 0.05,
};

export interface FrameAnalysisResult {
  metrics: FrameQualityMetrics;
  unit_present: boolean;
  framing_hint: string;
  motion_delta: number | null;
  perceptual_digest: string;
}

export interface RetainedContextFrame {
  monotonic_offset_ms: number;
  perceptual_digest: string;
  width: number;
  height: number;
  high_res_bytes?: Uint8Array;
}

export interface WinningCaptureBundle {
  winner: RetainedContextFrame;
  prev_frame: RetainedContextFrame | null;
  next_frame: RetainedContextFrame | null;
  metrics: FrameQualityMetrics;
  framing_hint: string;
  byte_sha256: string;
  perceptual_digest: string;
  batch_key: string;
}

export interface FrameEvaluationOutcome {
  sampled: boolean;
  analysis: FrameAnalysisResult | null;
  selected_bundle: WinningCaptureBundle | null;
  completed_bundle: WinningCaptureBundle | null;
  suppressed_duplicate: boolean;
  suppression_reason: string | null;
}

export function clampSamplingFps(fps: number): number {
  if (!Number.isFinite(fps)) return 3;
  return Math.min(4, Math.max(2, fps));
}

export function toGrayscaleLuma(input: FrameBufferInput): Uint8Array {
  const expectedPixels = input.width * input.height;
  if (expectedPixels <= 0) {
    return new Uint8Array(0);
  }
  const isRgba =
    input.format === 'rgba' ||
    (input.format === undefined && input.data.length >= expectedPixels * 4);
  if (!isRgba) {
    return input.data instanceof Uint8Array
      ? input.data.subarray(0, expectedPixels)
      : new Uint8Array(input.data.buffer, input.data.byteOffset, Math.min(expectedPixels, input.data.length));
  }
  const gray = new Uint8Array(expectedPixels);
  for (let i = 0; i < expectedPixels; i += 1) {
    const base = i * 4;
    const r = input.data[base] ?? 0;
    const g = input.data[base + 1] ?? 0;
    const b = input.data[base + 2] ?? 0;
    // ITU-R BT.601 luma
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return gray;
}

export function computeMeanLuminance(gray: Uint8Array): number {
  if (gray.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < gray.length; i += 1) {
    sum += gray[i] ?? 0;
  }
  return Number((sum / gray.length).toFixed(3));
}

export function computeGlareFraction(gray: Uint8Array, threshold = 245): number {
  if (gray.length === 0) return 0;
  let bright = 0;
  for (let i = 0; i < gray.length; i += 1) {
    if ((gray[i] ?? 0) >= threshold) bright += 1;
  }
  return Number((bright / gray.length).toFixed(4));
}

export function computeLaplacianSharpness(
  gray: Uint8Array,
  width: number,
  height: number
): number {
  if (width < 3 || height < 3 || gray.length < width * height) return 0;
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = row + x;
      const center = gray[idx] ?? 0;
      const lap =
        (gray[idx - width] ?? 0) +
        (gray[idx + width] ?? 0) +
        (gray[idx - 1] ?? 0) +
        (gray[idx + 1] ?? 0) -
        4 * center;
      sum += lap;
      sumSq += lap * lap;
      count += 1;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  const variance = Math.max(0, sumSq / count - mean * mean);
  return Number(variance.toFixed(3));
}

export function computeCenterRoiEdgeDensity(
  gray: Uint8Array,
  width: number,
  height: number,
  edgeThreshold = 24
): number {
  if (width < 4 || height < 4 || gray.length < width * height) return 0;
  const x0 = Math.max(1, Math.floor(width * 0.25));
  const x1 = Math.min(width - 2, Math.ceil(width * 0.75));
  const y0 = Math.max(1, Math.floor(height * 0.25));
  const y1 = Math.min(height - 2, Math.ceil(height * 0.75));
  let edges = 0;
  let total = 0;
  for (let y = y0; y <= y1; y += 1) {
    const row = y * width;
    for (let x = x0; x <= x1; x += 1) {
      const idx = row + x;
      const gx = Math.abs((gray[idx + 1] ?? 0) - (gray[idx] ?? 0));
      const gy = Math.abs((gray[idx + width] ?? 0) - (gray[idx] ?? 0));
      if (gx + gy >= edgeThreshold) edges += 1;
      total += 1;
    }
  }
  if (total === 0) return 0;
  return Number((edges / total).toFixed(4));
}

export function computeFrameMotionDelta(prev: Uint8Array, curr: Uint8Array): number | null {
  if (prev.length === 0 || prev.length !== curr.length) return null;
  let diff = 0;
  for (let i = 0; i < curr.length; i += 1) {
    diff += Math.abs((curr[i] ?? 0) - (prev[i] ?? 0));
  }
  return Number((diff / curr.length).toFixed(3));
}

/**
 * Deterministic 64-char hex perceptual digest of an 8x8 downsampled grayscale grid
 * (plus byte hash prefix when raw bytes are passed) for intra-session duplicate suppression.
 */
export function computePerceptualFrameDigest(
  gray: Uint8Array,
  width: number,
  height: number
): string {
  if (width <= 0 || height <= 0 || gray.length === 0) {
    return '0'.repeat(64);
  }
  const buckets = new Uint8Array(64);
  const blockW = Math.max(1, Math.floor(width / 8));
  const blockH = Math.max(1, Math.floor(height / 8));
  for (let by = 0; by < 8; by += 1) {
    for (let bx = 0; bx < 8; bx += 1) {
      let sum = 0;
      let cnt = 0;
      const startY = Math.min(height - 1, by * blockH);
      const endY = by === 7 ? height : Math.min(height, (by + 1) * blockH);
      const startX = Math.min(width - 1, bx * blockW);
      const endX = bx === 7 ? width : Math.min(width, (bx + 1) * blockW);
      for (let y = startY; y < endY; y += 1) {
        const row = y * width;
        for (let x = startX; x < endX; x += 1) {
          sum += gray[row + x] ?? 0;
          cnt += 1;
        }
      }
      // Quantize to 16 levels (0..15) to tolerate minor sensor noise while catching static duplicates
      const avg = cnt > 0 ? sum / cnt : 0;
      buckets[by * 8 + bx] = Math.min(15, Math.floor(avg / 16));
    }
  }
  let hex = '';
  for (let i = 0; i < 64; i += 1) {
    hex += (buckets[i] ?? 0).toString(16);
  }
  return hex;
}

export function computeFnvShaLikeHex64(bytes: Uint8Array): string {
  // Deterministic synchronous 64-hex digest for fast frame/blob keying when WebCrypto async is not needed
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x243f6a88;
  let h4 = 0xb7e15162;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i] ?? 0;
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((b + i) & 0xff), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ ((b ^ (i >>> 3)) & 0xff), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ ((b + (i >>> 5)) & 0xff), 0x27d4eb2f) >>> 0;
  }
  return (
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    h3.toString(16).padStart(8, '0') +
    h4.toString(16).padStart(8, '0') +
    (h1 ^ h3).toString(16).padStart(8, '0') +
    (h2 ^ h4).toString(16).padStart(8, '0') +
    (h1 ^ h2).toString(16).padStart(8, '0') +
    (h3 ^ h4).toString(16).padStart(8, '0')
  );
}

export function analyzeGrayscaleFrame(
  gray: Uint8Array,
  width: number,
  height: number,
  prevGray: Uint8Array | null,
  prevStableCount: number,
  thresholds: FrameQualityThresholds = DEFAULT_FRAME_QUALITY_THRESHOLDS
): FrameAnalysisResult {
  const sharpness = computeLaplacianSharpness(gray, width, height);
  const meanLuminance = computeMeanLuminance(gray);
  const glareFraction = computeGlareFraction(gray, thresholds.glarePixelThreshold);
  const centerEdgeDensity = computeCenterRoiEdgeDensity(gray, width, height);
  const motionDelta = prevGray ? computeFrameMotionDelta(prevGray, gray) : null;
  const perceptualDigest = computePerceptualFrameDigest(gray, width, height);

  const rejectedReasons: string[] = [];
  if (meanLuminance < thresholds.minLuminance) rejectedReasons.push('dark');
  if (glareFraction > thresholds.maxGlareFraction) rejectedReasons.push('glare');
  if (centerEdgeDensity < thresholds.minCenterEdgeDensity) rejectedReasons.push('occluded');
  if (sharpness < thresholds.minSharpness) rejectedReasons.push('blurry');

  const motionStable = motionDelta === null || motionDelta <= thresholds.maxMotionDelta;
  if (!motionStable) rejectedReasons.push('unstable');

  let qualityStatus: FrameQualityStatus = 'ok';
  if (rejectedReasons.includes('dark')) qualityStatus = 'dark';
  else if (rejectedReasons.includes('glare')) qualityStatus = 'glare';
  else if (rejectedReasons.includes('occluded')) qualityStatus = 'occluded';
  else if (rejectedReasons.includes('blurry')) qualityStatus = 'blurry';
  else if (rejectedReasons.includes('unstable')) qualityStatus = 'unstable';

  const qualityOk = qualityStatus === 'ok';
  const nextStableCount = qualityOk ? prevStableCount + 1 : 0;
  const isStable = qualityOk && nextStableCount >= thresholds.requiredStableFrames;
  const unitPresent = centerEdgeDensity >= thresholds.minUnitFramingDensity;

  let framingHint = 'Hold steady — framing looks good';
  if (qualityStatus === 'dark') framingHint = 'Too dark — add light or move closer';
  else if (qualityStatus === 'glare') framingHint = 'Glare detected — tilt angle to avoid reflection';
  else if (qualityStatus === 'occluded') framingHint = 'Center view occluded or empty — center target in frame';
  else if (qualityStatus === 'blurry') framingHint = 'Blurry image — hold steady to focus';
  else if (!motionStable) framingHint = 'Camera moving — hold steady';
  else if (!unitPresent) framingHint = 'Center scale/bin/ticket inside target guide';
  else if (!isStable) {
    framingHint = `Hold steady (${nextStableCount}/${thresholds.requiredStableFrames} stable frames)`;
  }

  return {
    metrics: {
      sharpness_score: sharpness,
      mean_luminance: meanLuminance,
      glare_fraction: glareFraction,
      center_edge_density: centerEdgeDensity,
      stable_frame_count: nextStableCount,
      is_stable: isStable,
      quality_status: qualityStatus,
      rejected_reasons: rejectedReasons,
    },
    unit_present: unitPresent,
    framing_hint: framingHint,
    motion_delta: motionDelta,
    perceptual_digest: perceptualDigest,
  };
}

/**
 * Device-side frame selector sampling at 2-4 FPS, tracking consecutive stable frames,
 * retaining t-1/t/t+1 context, invalidating stability on camera switch or interruption,
 * and suppressing intra-session byte/frame duplicates without dropping distinct events
 * that happen to share identical weight readings (CAM-04, CAM-11, CAM-16).
 */
export class FrameQualitySelector {
  private readonly thresholds: FrameQualityThresholds;
  private readonly sampleIntervalMs: number;
  private lastSampledAtMs: number | null = null;
  private prevGray: Uint8Array | null = null;
  private prevContextFrame: RetainedContextFrame | null = null;
  private stableCount = 0;
  private activeCameraId: string | null = null;
  private pendingWinner: WinningCaptureBundle | null = null;

  /**
   * Seen byte/perceptual digests keyed by `${batchKey}:${digest}` so that:
   * - Identical re-captures in the SAME batch/event are suppressed as duplicates
   * - Two DISTINCT batches/events (even with identical weight readings) are NEVER suppressed
   */
  private readonly seenIntraSessionDigests = new Set<string>();
  private readonly seenByteSha256 = new Set<string>();

  constructor(partialThresholds: Partial<FrameQualityThresholds> = {}) {
    const merged: FrameQualityThresholds = {
      ...DEFAULT_FRAME_QUALITY_THRESHOLDS,
      ...partialThresholds,
      targetFps: clampSamplingFps(
        partialThresholds.targetFps ?? DEFAULT_FRAME_QUALITY_THRESHOLDS.targetFps
      ),
    };
    this.thresholds = merged;
    this.sampleIntervalMs = Math.round(1000 / merged.targetFps);
  }

  public getSampleIntervalMs(): number {
    return this.sampleIntervalMs;
  }

  public getStableCount(): number {
    return this.stableCount;
  }

  /**
   * Must be called whenever camera switches (e.g. environment <-> user or device change)
   * or when session is interrupted (visibility/blur/pagehide).
   * Invalidates consecutive stability counter and clears stale t-1 context.
   */
  public invalidateStability(reason: 'camera_switch' | 'interruption' | 'manual_reset'): void {
    this.stableCount = 0;
    this.prevGray = null;
    this.prevContextFrame = null;
    this.lastSampledAtMs = null;
    if (reason === 'interruption' && this.pendingWinner) {
      // Do not attach a post-interruption frame as t+1 context
      this.pendingWinner = null;
    }
  }

  public onCameraSwitch(nextCameraId: string): void {
    this.activeCameraId = nextCameraId;
    this.invalidateStability('camera_switch');
  }

  public onInterruption(): void {
    this.invalidateStability('interruption');
  }

  /**
   * Flush any pending winning capture that hasn't yet received a t+1 frame
   * (e.g. when finalizing or stopping camera right after capture).
   */
  public flushPendingWinner(): WinningCaptureBundle | null {
    const pending = this.pendingWinner;
    this.pendingWinner = null;
    return pending;
  }

  public evaluateFrame(input: FrameBufferInput): FrameEvaluationOutcome {
    if (input.cameraId && this.activeCameraId && input.cameraId !== this.activeCameraId) {
      this.onCameraSwitch(input.cameraId);
    } else if (input.cameraId && !this.activeCameraId) {
      this.activeCameraId = input.cameraId;
    }

    if (
      this.lastSampledAtMs !== null &&
      input.monotonicOffsetMs - this.lastSampledAtMs < this.sampleIntervalMs
    ) {
      return {
        sampled: false,
        analysis: null,
        selected_bundle: null,
        completed_bundle: null,
        suppressed_duplicate: false,
        suppression_reason: null,
      };
    }

    this.lastSampledAtMs = input.monotonicOffsetMs;
    const gray = toGrayscaleLuma(input);
    const analysis = analyzeGrayscaleFrame(
      gray,
      input.width,
      input.height,
      this.prevGray,
      this.stableCount,
      this.thresholds
    );

    const currentContext: RetainedContextFrame = {
      monotonic_offset_ms: input.monotonicOffsetMs,
      perceptual_digest: analysis.perceptual_digest,
      width: input.width,
      height: input.height,
      ...(input.highResBytes ? { high_res_bytes: input.highResBytes } : {}),
    };

    // Complete t+1 context on any previously selected winning capture
    let completedBundle: WinningCaptureBundle | null = null;
    if (this.pendingWinner) {
      completedBundle = {
        ...this.pendingWinner,
        next_frame: currentContext,
      };
      this.pendingWinner = null;
    }

    this.stableCount = analysis.metrics.stable_frame_count;
    this.prevGray = gray;

    let selectedBundle: WinningCaptureBundle | null = null;
    let suppressedDuplicate = false;
    let suppressionReason: string | null = null;

    if (analysis.metrics.is_stable) {
      const batchKey = input.batchKey?.trim() || 'default_batch';
      const byteSha =
        input.byteSha256 ??
        (input.highResBytes ? computeFnvShaLikeHex64(input.highResBytes) : analysis.perceptual_digest);
      const scopedByteKey = `${batchKey}:${byteSha}`;
      const scopedPerceptualKey = `${batchKey}:${analysis.perceptual_digest}`;

      if (input.byteSha256 && this.seenByteSha256.has(scopedByteKey)) {
        suppressedDuplicate = true;
        suppressionReason = 'intra_session_exact_byte_duplicate';
        this.stableCount = 0;
      } else if (this.seenIntraSessionDigests.has(scopedPerceptualKey)) {
        suppressedDuplicate = true;
        suppressionReason = 'intra_session_frame_duplicate';
        this.stableCount = 0;
      } else {
        if (input.byteSha256) {
          this.seenByteSha256.add(scopedByteKey);
        }
        this.seenIntraSessionDigests.add(scopedPerceptualKey);

        selectedBundle = {
          winner: currentContext,
          prev_frame: this.prevContextFrame,
          next_frame: null,
          metrics: analysis.metrics,
          framing_hint: analysis.framing_hint,
          byte_sha256: byteSha,
          perceptual_digest: analysis.perceptual_digest,
          batch_key: batchKey,
        };
        this.pendingWinner = selectedBundle;
        // Reset stability counter after winning capture so next capture requires fresh N frames
        this.stableCount = 0;
      }
    }

    this.prevContextFrame = currentContext;

    return {
      sampled: true,
      analysis,
      selected_bundle: selectedBundle,
      completed_bundle: completedBundle,
      suppressed_duplicate: suppressedDuplicate,
      suppression_reason: suppressionReason,
    };
  }
}

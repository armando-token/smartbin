import { describe, expect, it } from 'vitest';
import {
  FrameQualitySelector,
  type FrameBufferInput,
} from '../src/frameQuality.js';

function makeSharpTexturedFrame(
  width: number,
  height: number,
  monotonicOffsetMs: number,
  options: {
    baseLuma?: number;
    contrast?: number;
    glareFraction?: number;
    occludedCenter?: boolean;
    blurryGradient?: boolean;
    batchKey?: string;
    cameraId?: string;
    highResBytes?: Uint8Array;
    byteSha256?: string;
    shift?: number;
  } = {}
): FrameBufferInput {
  const base = options.baseLuma ?? 110;
  const contrast = options.contrast ?? 90;
  const shift = options.shift ?? 0;
  const data = new Uint8Array(width * height);
  const glareCount = Math.floor(width * height * (options.glareFraction ?? 0));

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (idx < glareCount) {
        data[idx] = 252;
        continue;
      }
      const inCenter =
        x >= Math.floor(width * 0.2) &&
        x <= Math.ceil(width * 0.8) &&
        y >= Math.floor(height * 0.2) &&
        y <= Math.ceil(height * 0.8);
      if (options.occludedCenter && inCenter) {
        data[idx] = base;
      } else if (options.blurryGradient) {
        // Smooth horizontal gradient ramp: has macro brightness variation in center ROI
        // (or soft step), wait: let's make 8px wide smooth ramp so Laplacian is near 0
        data[idx] = Math.min(230, Math.max(20, 60 + Math.floor((x / width) * 140)));
      } else {
        const checker = ((x + shift) + y) % 2 === 0 ? 1 : -1;
        data[idx] = Math.min(240, Math.max(0, base + checker * Math.floor(contrast / 2)));
      }
    }
  }

  return {
    width,
    height,
    data,
    format: 'grayscale',
    monotonicOffsetMs,
    batchKey: options.batchKey,
    cameraId: options.cameraId,
    highResBytes: options.highResBytes,
    byteSha256: options.byteSha256,
  };
}

describe('FrameQualitySelector (M02 CAM-04, CAM-11, CAM-16)', () => {
  it('samples at 2-4 FPS, detects blurry/dark/glare/occluded frames, and selects stable winner with t-1/t+1 context', () => {
    const selector = new FrameQualitySelector({
      targetFps: 3, // 333ms interval
      requiredStableFrames: 3,
    });
    expect(selector.getSampleIntervalMs()).toBe(333);

    // Dark frame rejected
    const darkRes = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 0, { baseLuma: 10, contrast: 12 })
    );
    expect(darkRes.sampled).toBe(true);
    expect(darkRes.analysis?.metrics.quality_status).toBe('dark');
    expect(darkRes.analysis?.metrics.stable_frame_count).toBe(0);

    // Sub-interval frame skipped by 3 FPS sampler
    const skipped = selector.evaluateFrame(makeSharpTexturedFrame(32, 32, 100));
    expect(skipped.sampled).toBe(false);

    // Glare frame rejected
    const glareRes = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 400, { glareFraction: 0.4 })
    );
    expect(glareRes.analysis?.metrics.quality_status).toBe('glare');

    // Blurry low-sharpness frame rejected (smooth ramp / low-pass frame with low Laplacian)
    const blurrySelector = new FrameQualitySelector({
      targetFps: 3,
      minCenterEdgeDensity: 0, // isolate sharpness check
    });
    const blurryRes = blurrySelector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 800, { blurryGradient: true })
    );
    expect(blurryRes.analysis?.metrics.quality_status).toBe('blurry');

    // Occluded center ROI rejected
    const occludedRes = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 1200, { occludedCenter: true })
    );
    expect(occludedRes.analysis?.metrics.quality_status).toBe('occluded');

    // Transition frame from occluded scene settles first
    const settle = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 1600, { batchKey: 'batch-1', highResBytes: new Uint8Array([1, 1]) })
    );
    expect(settle.analysis?.metrics.quality_status).toBe('unstable');

    // 3 consecutive sharp stable frames yield winning bundle with t-1 context
    const f1 = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 2000, { batchKey: 'batch-1', highResBytes: new Uint8Array([1, 2]) })
    );
    expect(f1.analysis?.metrics.quality_status).toBe('ok');
    expect(f1.analysis?.metrics.stable_frame_count).toBe(1);
    expect(f1.selected_bundle).toBeNull();

    const f2 = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 2400, { batchKey: 'batch-1', highResBytes: new Uint8Array([1, 3]) })
    );
    expect(f2.analysis?.metrics.stable_frame_count).toBe(2);

    const f3 = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 2800, { batchKey: 'batch-1', highResBytes: new Uint8Array([1, 4]) })
    );
    expect(f3.analysis?.metrics.is_stable).toBe(true);
    expect(f3.selected_bundle).not.toBeNull();
    expect(f3.selected_bundle?.prev_frame?.monotonic_offset_ms).toBe(2400);
    expect(f3.selected_bundle?.winner.monotonic_offset_ms).toBe(2800);

    // Next sampled frame completes t+1 context
    const f4 = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 3200, { batchKey: 'batch-1', highResBytes: new Uint8Array([1, 5]) })
    );
    expect(f4.completed_bundle?.next_frame?.monotonic_offset_ms).toBe(3200);
  });

  it('invalidates consecutive stability counter on camera switch and interruption (CAM-11)', () => {
    const selector = new FrameQualitySelector({ targetFps: 4, requiredStableFrames: 3 });

    selector.evaluateFrame(makeSharpTexturedFrame(32, 32, 0, { cameraId: 'env' }));
    const s2 = selector.evaluateFrame(makeSharpTexturedFrame(32, 32, 300, { cameraId: 'env' }));
    expect(s2.analysis?.metrics.stable_frame_count).toBe(2);

    // Switch camera resets stability counter
    const afterSwitch = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 600, { cameraId: 'user' })
    );
    expect(afterSwitch.analysis?.metrics.stable_frame_count).toBe(1);

    // Interruption resets stability counter to 0
    selector.onInterruption();
    expect(selector.getStableCount()).toBe(0);
    const afterResume = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 900, { cameraId: 'user' })
    );
    expect(afterResume.analysis?.metrics.stable_frame_count).toBe(1);
  });

  it('suppresses intra-session duplicates within same batch while preserving distinct events with identical readings (CAM-04, CAM-16)', () => {
    const selector = new FrameQualitySelector({ targetFps: 4, requiredStableFrames: 2 });
    const sharedSha = 'a'.repeat(64);

    // Capture 1 in batch-A
    selector.evaluateFrame(makeSharpTexturedFrame(32, 32, 0, { batchKey: 'batch-A' }));
    const winA = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 300, { batchKey: 'batch-A', byteSha256: sharedSha })
    );
    expect(winA.selected_bundle).not.toBeNull();

    // Duplicate frame in SAME batch-A is suppressed
    selector.evaluateFrame(makeSharpTexturedFrame(32, 32, 600, { batchKey: 'batch-A' }));
    const dupA = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 900, { batchKey: 'batch-A', byteSha256: sharedSha })
    );
    expect(dupA.suppressed_duplicate).toBe(true);
    expect(dupA.selected_bundle).toBeNull();

    // Distinct event batch-B with identical visual weight/frame is NOT dropped (CAM-16)
    selector.evaluateFrame(makeSharpTexturedFrame(32, 32, 1200, { batchKey: 'batch-B' }));
    const winB = selector.evaluateFrame(
      makeSharpTexturedFrame(32, 32, 1500, { batchKey: 'batch-B', byteSha256: sharedSha })
    );
    expect(winB.suppressed_duplicate).toBe(false);
    expect(winB.selected_bundle).not.toBeNull();
  });
});

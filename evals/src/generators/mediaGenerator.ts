import { generateValidJpeg, generateValidPng } from './imageGenerator.js';

/**
 * Deterministic ISO BMFF MP4 container bytes passing `detectMagicMimeType(..., 'video/mp4')`.
 */
export function generateSyntheticMp4Clip(params: {
  readonly seed: number;
  readonly durationMs: number;
  readonly label: string;
}): Buffer {
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x14, // box size = 20
    0x66, 0x74, 0x79, 0x70, // 'ftyp'
    0x69, 0x73, 0x6f, 0x6d, // 'isom'
    0x00, 0x00, 0x02, 0x00, // minor version
    0x69, 0x73, 0x6f, 0x6d, // compatible brand
  ]);
  const payloadText = `VW_SYNTHETIC_MP4|seed=${params.seed}|duration_ms=${params.durationMs}|label=${params.label}`;
  const payload = Buffer.from(payloadText, 'utf8');
  const mdatSize = 8 + payload.length;
  const mdatHeader = Buffer.alloc(8);
  mdatHeader.writeUInt32BE(mdatSize, 0);
  mdatHeader.write('mdat', 4, 'ascii');
  return Buffer.concat([ftyp, mdatHeader, payload]);
}

/**
 * Deterministic EBML WebM container bytes passing `detectMagicMimeType(..., 'video/webm')`.
 */
export function generateSyntheticWebmClip(params: {
  readonly seed: number;
  readonly durationMs: number;
  readonly label: string;
}): Buffer {
  // EBML header: 1A 45 DF A3 + DocType 'webm' within first 64 bytes
  const ebmlHeader = Buffer.from([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f,
    0x42, 0x86, 0x81, 0x01,
    0x42, 0xf7, 0x81, 0x01,
    0x42, 0xf2, 0x81, 0x04,
    0x42, 0xf3, 0x81, 0x08,
    0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, // 'webm'
    0x42, 0x87, 0x81, 0x04,
    0x42, 0x85, 0x81, 0x02,
  ]);
  const meta = Buffer.from(
    `VW_SYNTHETIC_WEBM|seed=${params.seed}|duration_ms=${params.durationMs}|label=${params.label}`,
    'utf8'
  );
  return Buffer.concat([ebmlHeader, meta]);
}

/**
 * Deterministic PCM WAV audio bytes passing `detectMagicMimeType(..., 'audio/wav')`.
 */
export function generateSyntheticWavAudio(params: {
  readonly seed: number;
  readonly durationMs: number;
  readonly sampleRate?: number;
  readonly silent?: boolean;
}): Buffer {
  const sampleRate = params.sampleRate ?? 8000;
  const numSamples = Math.max(0, Math.round((sampleRate * params.durationMs) / 1000));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  if (!params.silent) {
    const freqHz = 300 + (params.seed % 7) * 55;
    for (let i = 0; i < numSamples; i += 1) {
      const sample = Math.round(
        Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 6000
      );
      buf.writeInt16LE(sample, 44 + i * 2);
    }
  }
  return buf;
}

/**
 * Generates deterministic synthetic scale display frame (PNG or JPEG) with
 * condition-appropriate brightness/contrast (legible, dark, glare, occluded).
 */
export function generateScaleFrameImage(params: {
  readonly ext: 'png' | 'jpg';
  readonly condition:
    | 'legible'
    | 'weight_animation'
    | 'truncated_unit'
    | 'unit_switch'
    | 'glare'
    | 'rotated'
    | 'low_light'
    | 'low_connectivity';
  readonly seed: number;
  readonly label: string;
}): Buffer {
  const rgb: readonly [number, number, number] =
    params.condition === 'low_light'
      ? [14, 16, 20]
      : params.condition === 'glare'
        ? [245, 248, 252]
        : params.condition === 'truncated_unit'
          ? [95, 110, 120]
          : params.condition === 'rotated'
            ? [65, 130, 165]
            : [48, 120, 175];

  if (params.ext === 'jpg') {
    return generateValidJpeg({
      width: 128,
      height: 96,
      rgb,
      patternSeed: params.seed,
      includeFakeGpsExif: false,
    });
  }
  return generateValidPng({
    width: 128,
    height: 96,
    rgb,
    patternSeed: params.seed,
    textComment: `VeriWasteSyntheticScaleFrame:${params.label}`,
  });
}

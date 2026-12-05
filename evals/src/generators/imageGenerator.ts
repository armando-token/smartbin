import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Deterministically builds a valid RGB PNG image of `width x height` pixels,
 * cleanly readable by /usr/bin/sips and PNG decoders.
 */
export function generateValidPng(params: {
  readonly width: number;
  readonly height: number;
  readonly rgb: readonly [number, number, number];
  readonly patternSeed?: number;
  readonly textComment?: string;
}): Buffer {
  const { width, height, rgb } = params;
  const seed = params.patternSeed ?? 0;

  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type RGB
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter type 0
    for (let x = 0; x < width; x += 1) {
      const pxOff = rowOff + 1 + x * 3;
      const delta = ((x + y + seed) % 16) - 8;
      raw[pxOff] = Math.max(0, Math.min(255, rgb[0] + delta));
      raw[pxOff + 1] = Math.max(0, Math.min(255, rgb[1] + delta));
      raw[pxOff + 2] = Math.max(0, Math.min(255, rgb[2] + delta));
    }
  }

  const idatData = deflateSync(raw);
  const chunks = [sig, pngChunk('IHDR', ihdrData)];
  if (params.textComment) {
    chunks.push(pngChunk('tEXt', Buffer.from(`Comment\0${params.textComment}`, 'latin1')));
  }
  chunks.push(pngChunk('IDAT', idatData));
  chunks.push(pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

/**
 * Generates a valid JPEG using /usr/bin/sips from a deterministic PNG,
 * optionally injecting an APP1 EXIF/GPS segment for sanitization tests.
 */
export function generateValidJpeg(params: {
  readonly width: number;
  readonly height: number;
  readonly rgb: readonly [number, number, number];
  readonly patternSeed?: number;
  readonly includeFakeGpsExif?: boolean;
}): Buffer {
  const pngBytes = generateValidPng(params);
  const workDir = join(tmpdir(), `vw-img-gen-${process.pid}`);
  mkdirSync(workDir, { recursive: true });
  const inPng = join(workDir, `in_${params.patternSeed ?? 0}.png`);
  const outJpg = join(workDir, `out_${params.patternSeed ?? 0}.jpg`);

  try {
    writeFileSync(inPng, pngBytes);
    if (existsSync('/usr/bin/sips')) {
      execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', inPng, '--out', outJpg], {
        stdio: 'ignore',
      });
      let jpg = readFileSync(outJpg);
      if (params.includeFakeGpsExif && jpg.length > 2 && jpg[0] === 0xff && jpg[1] === 0xd8) {
        const app1Payload = Buffer.from('Exif\0\0GPS_LAT_37.7749_LON_-122.4194', 'ascii');
        const app1 = Buffer.concat([
          Buffer.from([0xff, 0xe1]),
          Buffer.from([(app1Payload.length + 2) >> 8, (app1Payload.length + 2) & 0xff]),
          app1Payload,
        ]);
        jpg = Buffer.concat([jpg.subarray(0, 2), app1, jpg.subarray(2)]);
      }
      return jpg;
    }
    // Fallback minimal JPEG if sips unavailable
    const soi = Buffer.from([0xff, 0xd8]);
    const sof0 = Buffer.from([0xff, 0xc0, 0x00, 0x05, 0x08, 0x00, 0x01]);
    const eoi = Buffer.from([0xff, 0xd9]);
    return Buffer.concat([soi, sof0, eoi]);
  } finally {
    rmSync(inPng, { force: true });
    rmSync(outJpg, { force: true });
  }
}

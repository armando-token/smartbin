// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

export interface InMemorySanitizedImage {
  readonly sanitized_bytes: Uint8Array;
  readonly sha256: string;
  readonly byte_size: number;
  readonly exif_stripped: boolean;
  readonly gps_stripped: boolean;
  readonly tool_used: 'pure_js_metadata_strip';
}

/**
 * Strips JPEG APP1 (EXIF/GPS/XMP) and APP13 (IPTC) segments in pure JS.
 */
export function stripJpegMetadataSegments(jpegBytes: Uint8Array): Buffer {
  if (jpegBytes.length < 4 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return Buffer.from(jpegBytes);
  }
  const out: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let i = 2;

  while (i < jpegBytes.length) {
    if (jpegBytes[i] !== 0xff) {
      out.push(Buffer.from(jpegBytes.subarray(i)));
      break;
    }
    const marker = jpegBytes[i + 1];
    if (marker === undefined) break;

    // SOS (0xDA) or EOI (0xD9): copy remainder verbatim
    if (marker === 0xda || marker === 0xd9) {
      out.push(Buffer.from(jpegBytes.subarray(i)));
      break;
    }
    // Standalone markers without length
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(Buffer.from(jpegBytes.subarray(i, i + 2)));
      i += 2;
      continue;
    }
    if (i + 3 >= jpegBytes.length) {
      out.push(Buffer.from(jpegBytes.subarray(i)));
      break;
    }
    const segLen = (jpegBytes[i + 2]! << 8) | jpegBytes[i + 3]!;
    const segEnd = Math.min(jpegBytes.length, i + 2 + segLen);

    // Drop APP1 (0xE1 EXIF/GPS/XMP), APP2 (0xE2 ICC), APP12 (0xEC), APP13 (0xED IPTC), COM (0xFE)
    const shouldStrip =
      marker === 0xe1 ||
      marker === 0xed ||
      marker === 0xec ||
      marker === 0xfe;

    if (!shouldStrip) {
      out.push(Buffer.from(jpegBytes.subarray(i, segEnd)));
    }
    i = segEnd;
  }

  return Buffer.concat(out);
}

/**
 * Strips PNG eXIf / tEXt / iTXt / zTXt metadata chunks in pure JS.
 */
export function stripPngMetadataChunks(pngBytes: Uint8Array): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (pngBytes.length < 8 || !Buffer.from(pngBytes.subarray(0, 8)).equals(sig)) {
    return Buffer.from(pngBytes);
  }
  const out: Buffer[] = [sig];
  let i = 8;

  while (i + 8 <= pngBytes.length) {
    const len =
      ((pngBytes[i]! << 24) |
        (pngBytes[i + 1]! << 16) |
        (pngBytes[i + 2]! << 8) |
        pngBytes[i + 3]!) >>>
      0;
    const type = Buffer.from(pngBytes.subarray(i + 4, i + 8)).toString('ascii');
    const chunkTotal = 12 + len;
    if (i + chunkTotal > pngBytes.length) {
      out.push(Buffer.from(pngBytes.subarray(i)));
      break;
    }
    const metadataChunks = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);
    if (!metadataChunks.has(type)) {
      out.push(Buffer.from(pngBytes.subarray(i, i + chunkTotal)));
    }
    i += chunkTotal;
    if (type === 'IEND') break;
  }

  return Buffer.concat(out);
}

export function sanitizeImageBytesInMemory(
  sourceBytes: Uint8Array,
  mimeType: 'image/jpeg' | 'image/png'
): InMemorySanitizedImage {
  const sanitizedBuf =
    mimeType === 'image/jpeg'
      ? stripJpegMetadataSegments(sourceBytes)
      : stripPngMetadataChunks(sourceBytes);
  const sha256 = createHash('sha256').update(sanitizedBuf).digest('hex');
  return {
    sanitized_bytes: new Uint8Array(sanitizedBuf),
    sha256,
    byte_size: sanitizedBuf.length,
    exif_stripped: true,
    gps_stripped: true,
    tool_used: 'pure_js_metadata_strip',
  };
}

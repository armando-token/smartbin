// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import {
  VeriWasteError,
  type BoundingBox,
  type ExtractedField,
  type ExtractedFieldStatus,
  type ExtractionSegment,
} from '../../contracts/index.ts';

export interface PdfNumberedSegment extends ExtractionSegment {
  readonly segment_index: number;
  readonly text: string;
  readonly tokens_ref: readonly string[];
}

export interface PdfExtractionResult {
  readonly pdf_sha256: string;
  readonly page_count: number;
  readonly segments: readonly PdfNumberedSegment[];
  readonly page_texts: readonly string[];
  readonly image_only_pages: readonly number[];
  readonly inconsistent_column_pages: readonly number[];
  readonly needs_ocr_pages: readonly number[];
}

interface ParsedObject {
  readonly objNum: number;
  readonly genNum: number;
  readonly dictRaw: string;
  readonly streamBytes: Uint8Array | null;
}

function parsePdfObjects(bytes: Uint8Array): Map<number, ParsedObject> {
  const latin1 = Buffer.from(bytes).toString('latin1');
  const objects = new Map<number, ParsedObject>();
  const objHeaderRegex = /(\d+)\s+(\d+)\s+obj\b/g;

  let match: RegExpExecArray | null;
  while ((match = objHeaderRegex.exec(latin1)) !== null) {
    const objNum = parseInt(match[1]!, 10);
    const genNum = parseInt(match[2]!, 10);
    const bodyStart = match.index + match[0].length;
    const endObjIdx = latin1.indexOf('endobj', bodyStart);
    if (endObjIdx === -1) continue;

    const bodySlice = latin1.slice(bodyStart, endObjIdx);
    const streamKeywordIdx = bodySlice.indexOf('stream');
    let dictRaw = bodySlice;
    let streamBytes: Uint8Array | null = null;

    if (streamKeywordIdx !== -1) {
      dictRaw = bodySlice.slice(0, streamKeywordIdx);
      let dataStart = bodyStart + streamKeywordIdx + 'stream'.length;
      if (bytes[dataStart] === 0x0d && bytes[dataStart + 1] === 0x0a) {
        dataStart += 2;
      } else if (bytes[dataStart] === 0x0a || bytes[dataStart] === 0x0d) {
        dataStart += 1;
      }
      const endStreamIdx = latin1.indexOf('endstream', dataStart);
      if (endStreamIdx !== -1 && endStreamIdx <= endObjIdx) {
        let dataEnd = endStreamIdx;
        if (bytes[dataEnd - 1] === 0x0a) dataEnd -= 1;
        if (bytes[dataEnd - 1] === 0x0d) dataEnd -= 1;
        if (dataEnd >= dataStart) {
          streamBytes = bytes.subarray(dataStart, dataEnd);
        }
      }
    }

    objects.set(objNum, { objNum, genNum, dictRaw, streamBytes });
  }

  return objects;
}

function decodeStreamBytes(obj: ParsedObject): string {
  if (!obj.streamBytes) return '';
  const hasFlate = /\/FlateDecode\b/.test(obj.dictRaw);
  if (hasFlate) {
    try {
      return inflateSync(obj.streamBytes).toString('latin1');
    } catch {
      // Fallback to raw latin1 if stream wasn't actually deflated
    }
  }
  return Buffer.from(obj.streamBytes).toString('latin1');
}

function unescapePdfLiteral(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const esc = raw[i]!;
    switch (esc) {
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\r';
        break;
      case 't':
        out += '\t';
        break;
      case 'b':
        out += '\b';
        break;
      case 'f':
        out += '\f';
        break;
      case '(':
      case ')':
      case '\\':
        out += esc;
        break;
      case '\r':
        if (raw[i + 1] === '\n') i += 1;
        break;
      case '\n':
        break;
      default: {
        if (esc >= '0' && esc <= '7') {
          let oct = esc;
          for (let k = 0; k < 2 && i + 1 < raw.length; k += 1) {
            const next = raw[i + 1]!;
            if (next >= '0' && next <= '7') {
              oct += next;
              i += 1;
            } else {
              break;
            }
          }
          out += String.fromCharCode(parseInt(oct, 8));
        } else {
          out += esc;
        }
      }
    }
  }
  return out;
}

function decodeHexPdfString(hex: string): string {
  const cleaned = hex.replace(/\s+/g, '');
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  if (padded.length >= 4 && padded.slice(0, 4).toUpperCase() === 'FEFF') {
    // UTF-16BE
    let out = '';
    for (let i = 4; i + 3 < padded.length; i += 4) {
      out += String.fromCharCode(parseInt(padded.slice(i, i + 4), 16));
    }
    return out;
  }
  let out = '';
  for (let i = 0; i + 1 < padded.length; i += 2) {
    out += String.fromCharCode(parseInt(padded.slice(i, i + 2), 16));
  }
  return out;
}

interface RawTextOp {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly fontSize: number;
}

function extractTextOperatorsFromStream(content: string): {
  ops: RawTextOp[];
  hasImageDraw: boolean;
} {
  const ops: RawTextOp[] = [];
  const hasImageDraw = /\/Im\w*\s+Do\b|BI\s+[\s\S]*?\s+ID\b/.test(content);

  // Extract BT ... ET blocks (or fallback to whole content if BT omitted in minimal stream)
  const btBlocks: string[] = [];
  const btRegex = /\bBT\b([\s\S]*?)\bET\b/g;
  let btMatch: RegExpExecArray | null;
  while ((btMatch = btRegex.exec(content)) !== null) {
    btBlocks.push(btMatch[1]!);
  }
  if (btBlocks.length === 0 && (content.includes('Tj') || content.includes('TJ'))) {
    btBlocks.push(content);
  }

  for (const block of btBlocks) {
    let x = 0;
    let y = 0;
    let leading = 14;
    let fontSize = 12;

    // Tokenize block sequentially
    let i = 0;
    const tokens: Array<{ type: 'str' | 'hex' | 'arr' | 'word'; value: string }> = [];

    while (i < block.length) {
      const c = block[i]!;
      if (/\s/.test(c)) {
        i += 1;
        continue;
      }
      if (c === '%') {
        while (i < block.length && block[i] !== '\n' && block[i] !== '\r') i += 1;
        continue;
      }
      if (c === '(') {
        let depth = 1;
        let raw = '';
        i += 1;
        while (i < block.length && depth > 0) {
          const ch = block[i]!;
          if (ch === '\\' && i + 1 < block.length) {
            raw += ch + block[i + 1]!;
            i += 2;
            continue;
          }
          if (ch === '(') depth += 1;
          else if (ch === ')') {
            depth -= 1;
            if (depth === 0) {
              i += 1;
              break;
            }
          }
          raw += ch;
          i += 1;
        }
        tokens.push({ type: 'str', value: unescapePdfLiteral(raw) });
        continue;
      }
      if (c === '<' && block[i + 1] !== '<') {
        const end = block.indexOf('>', i + 1);
        if (end !== -1) {
          tokens.push({ type: 'hex', value: decodeHexPdfString(block.slice(i + 1, end)) });
          i = end + 1;
          continue;
        }
      }
      if (c === '[') {
        let end = i + 1;
        let inParen = false;
        while (end < block.length) {
          const ch = block[end]!;
          if (ch === '\\' && inParen) {
            end += 2;
            continue;
          }
          if (ch === '(') inParen = true;
          else if (ch === ')') inParen = false;
          else if (ch === ']' && !inParen) break;
          end += 1;
        }
        const arrContent = block.slice(i + 1, end);
        tokens.push({ type: 'arr', value: arrContent });
        i = end + 1;
        continue;
      }
      let start = i;
      while (i < block.length && !/[\s()<>\[\]{}%/]/.test(block[i]!)) {
        i += 1;
      }
      if (i === start) {
        // Consume single delimiter char like '/'
        start = i;
        i += 1;
        while (i < block.length && !/[\s()<>\[\]{}%/]/.test(block[i]!)) {
          i += 1;
        }
      }
      tokens.push({ type: 'word', value: block.slice(start, i) });
    }

    const extractArrayText = (arrRaw: string): string => {
      let result = '';
      let k = 0;
      while (k < arrRaw.length) {
        if (arrRaw[k] === '(') {
          let depth = 1;
          let raw = '';
          k += 1;
          while (k < arrRaw.length && depth > 0) {
            const ch = arrRaw[k]!;
            if (ch === '\\' && k + 1 < arrRaw.length) {
              raw += ch + arrRaw[k + 1]!;
              k += 2;
              continue;
            }
            if (ch === '(') depth += 1;
            else if (ch === ')') {
              depth -= 1;
              if (depth === 0) {
                k += 1;
                break;
              }
            }
            raw += ch;
            k += 1;
          }
          result += unescapePdfLiteral(raw);
          continue;
        }
        if (arrRaw[k] === '<') {
          const end = arrRaw.indexOf('>', k + 1);
          if (end !== -1) {
            result += decodeHexPdfString(arrRaw.slice(k + 1, end));
            k = end + 1;
            continue;
          }
        }
        // Negative kern numbers > ~120 in TJ indicate word spacing
        if (/[-0-9.]/.test(arrRaw[k]!)) {
          let numStr = '';
          while (k < arrRaw.length && /[-0-9.]/.test(arrRaw[k]!)) {
            numStr += arrRaw[k]!;
            k += 1;
          }
          const num = parseFloat(numStr);
          if (Number.isFinite(num) && num < -120 && !result.endsWith(' ')) {
            result += ' ';
          }
          continue;
        }
        k += 1;
      }
      return result;
    };

    const numAt = (idx: number): number => {
      const tok = tokens[idx];
      if (!tok) return 0;
      const n = parseFloat(tok.value);
      return Number.isFinite(n) ? n : 0;
    };

    for (let t = 0; t < tokens.length; t += 1) {
      const tok = tokens[t]!;
      if (tok.type !== 'word') continue;
      switch (tok.value) {
        case 'Tf':
          fontSize = Math.max(6, Math.abs(numAt(t - 1)) || 12);
          break;
        case 'TL':
          leading = Math.abs(numAt(t - 1)) || 14;
          break;
        case 'Td':
          x += numAt(t - 2);
          y += numAt(t - 1);
          break;
        case 'TD':
          x += numAt(t - 2);
          y += numAt(t - 1);
          leading = Math.abs(numAt(t - 1)) || leading;
          break;
        case 'Tm':
          x = numAt(t - 2);
          y = numAt(t - 1);
          break;
        case 'T*':
          y -= leading;
          break;
        case 'Tj': {
          const prev = tokens[t - 1];
          if (prev && (prev.type === 'str' || prev.type === 'hex')) {
            const text = prev.value.trim();
            if (text.length > 0) {
              ops.push({ text, x, y, fontSize });
            }
          }
          break;
        }
        case 'TJ': {
          const prev = tokens[t - 1];
          if (prev && prev.type === 'arr') {
            const text = extractArrayText(prev.value).trim();
            if (text.length > 0) {
              ops.push({ text, x, y, fontSize });
            }
          }
          break;
        }
        case "'": {
          y -= leading;
          const prev = tokens[t - 1];
          if (prev && (prev.type === 'str' || prev.type === 'hex')) {
            const text = prev.value.trim();
            if (text.length > 0) {
              ops.push({ text, x, y, fontSize });
            }
          }
          break;
        }
        case '"': {
          y -= leading;
          const prev = tokens[t - 1];
          if (prev && (prev.type === 'str' || prev.type === 'hex')) {
            const text = prev.value.trim();
            if (text.length > 0) {
              ops.push({ text, x, y, fontSize });
            }
          }
          break;
        }
      }
    }
  }

  return { ops, hasImageDraw };
}

function detectInconsistentColumns(ops: readonly RawTextOp[]): boolean {
  if (ops.length < 4) return false;
  // Detect repeated backwards horizontal jumps on identical Y baselines
  // or severely interleaved columns where reading order zigzags >2 times
  let backwardJumpsSameRow = 0;
  for (let i = 1; i < ops.length; i += 1) {
    const prev = ops[i - 1]!;
    const curr = ops[i]!;
    if (Math.abs(curr.y - prev.y) < 3 && curr.x < prev.x - 40) {
      backwardJumpsSameRow += 1;
    }
  }
  return backwardJumpsSameRow >= 2;
}

export function extractPdfSegments(pdfBytes: Uint8Array): PdfExtractionResult {
  const header = Buffer.from(pdfBytes.subarray(0, 8)).toString('ascii');
  if (!header.startsWith('%PDF-')) {
    throw new VeriWasteError(
      'VW_UNSUPPORTED_MEDIA_TYPE',
      'Invalid PDF header: expected %PDF- magic bytes'
    );
  }

  const pdfSha256 = createHash('sha256').update(pdfBytes).digest('hex');
  const objects = parsePdfObjects(pdfBytes);

  // Resolve pages in order via /Type /Page objects
  const pageObjects: ParsedObject[] = [];
  for (const obj of objects.values()) {
    if (/\/Type\s*\/Page\b(?!s)/.test(obj.dictRaw)) {
      pageObjects.push(obj);
    }
  }
  pageObjects.sort((a, b) => a.objNum - b.objNum);

  const pageStreams: Array<{ pageNumber: number; streamContents: string[]; hasImageRef: boolean }> = [];

  if (pageObjects.length > 0) {
    pageObjects.forEach((pageObj, idx) => {
      const pageNumber = idx + 1;
      const contentRefs: number[] = [];
      const singleRef = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(pageObj.dictRaw);
      if (singleRef) {
        contentRefs.push(parseInt(singleRef[1]!, 10));
      } else {
        const arrayRef = /\/Contents\s*\[([^\]]+)\]/.exec(pageObj.dictRaw);
        if (arrayRef) {
          const refRegex = /(\d+)\s+\d+\s+R/g;
          let m: RegExpExecArray | null;
          while ((m = refRegex.exec(arrayRef[1]!)) !== null) {
            contentRefs.push(parseInt(m[1]!, 10));
          }
        }
      }

      const streamContents = contentRefs
        .map((id) => objects.get(id))
        .filter((o): o is ParsedObject => Boolean(o && o.streamBytes))
        .map((o) => decodeStreamBytes(o));

      const hasImageRef =
        /\/XObject\b/.test(pageObj.dictRaw) &&
        Array.from(objects.values()).some((o) => /\/Subtype\s*\/Image\b/.test(o.dictRaw));

      pageStreams.push({ pageNumber, streamContents, hasImageRef });
    });
  } else {
    // Fallback for minimal PDFs without explicit /Type /Page dictionary
    const allStreams: string[] = [];
    let hasImageRef = false;
    for (const obj of objects.values()) {
      if (/\/Subtype\s*\/Image\b/.test(obj.dictRaw)) {
        hasImageRef = true;
      } else if (obj.streamBytes) {
        allStreams.push(decodeStreamBytes(obj));
      }
    }
    pageStreams.push({
      pageNumber: 1,
      streamContents: allStreams,
      hasImageRef,
    });
  }

  const segments: PdfNumberedSegment[] = [];
  const pageTexts: string[] = [];
  const imageOnlyPages: number[] = [];
  const inconsistentColumnPages: number[] = [];
  const needsOcrPages: number[] = [];

  for (const page of pageStreams) {
    let pageOps: RawTextOp[] = [];
    let hasImageDraw = page.hasImageRef;

    for (const content of page.streamContents) {
      const parsed = extractTextOperatorsFromStream(content);
      pageOps = pageOps.concat(parsed.ops);
      if (parsed.hasImageDraw) hasImageDraw = true;
    }

    const pageJoined = pageOps.map((o) => o.text).join('\n');
    pageTexts.push(pageJoined);

    const isImageOnly = pageOps.length === 0 && (hasImageDraw || page.streamContents.length === 0);
    const hasInconsistentCols = detectInconsistentColumns(pageOps);

    if (isImageOnly) imageOnlyPages.push(page.pageNumber);
    if (hasInconsistentCols) inconsistentColumnPages.push(page.pageNumber);
    if (isImageOnly || hasInconsistentCols) needsOcrPages.push(page.pageNumber);

    pageOps.forEach((op, idx) => {
      const segNum = idx + 1;
      const segmentId = `p${page.pageNumber}_s${segNum}`;
      const bbox: BoundingBox = {
        x: op.x,
        y: op.y,
        width: Math.max(1, op.text.length * op.fontSize * 0.5),
        height: op.fontSize,
      };
      const tokensRef = op.text
        .split(/\s+/)
        .filter(Boolean)
        .map((_, tokIdx) => `${segmentId}:t${tokIdx + 1}`);

      segments.push({
        segment_id: segmentId,
        page_number: page.pageNumber,
        segment_index: segNum,
        bbox,
        raw_text: op.text,
        text: op.text,
        source: 'native_pdf',
        token_refs: tokensRef,
        tokens_ref: tokensRef,
      });
    });
  }

  return {
    pdf_sha256: pdfSha256,
    page_count: pageStreams.length,
    segments,
    page_texts: pageTexts,
    image_only_pages: imageOnlyPages,
    inconsistent_column_pages: inconsistentColumnPages,
    needs_ocr_pages: needsOcrPages,
  };
}

/**
 * Helper preserving null (absent) vs 0 (explicit zero) distinction required by MEGAPLAN §7.
 */
export function buildExtractedNumericField(params: {
  readonly rawMatch: string | null;
  readonly value: number | null;
  readonly unit: string | null;
  readonly segment: PdfNumberedSegment | null;
  readonly confidence?: number | null;
}): ExtractedField<number> {
  if (params.rawMatch === null || params.value === null) {
    return {
      value: null,
      unit: params.unit,
      page_number: params.segment?.page_number ?? null,
      segment_id: params.segment?.segment_id ?? null,
      support_snippet: null,
      status: 'missing',
      confidence: params.confidence ?? null,
    };
  }
  const status: ExtractedFieldStatus = params.value === 0 ? 'explicit_zero' : 'extracted';
  return {
    value: params.value,
    unit: params.unit,
    page_number: params.segment?.page_number ?? null,
    segment_id: params.segment?.segment_id ?? null,
    support_snippet: params.rawMatch,
    status,
    confidence: params.confidence ?? 1.0,
  };
}

// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import {
  normalizeRunProfile,
  type BoundingBox,
  type RunProfile,
} from '../../contracts/index.ts';
import {
  extractPdfSegments,
  type PdfExtractionResult,
  type PdfNumberedSegment,
} from './parser.ts';

export interface OcrPageHookInput {
  readonly pdf_sha256: string;
  readonly page_number: number;
  readonly pdf_bytes: Uint8Array;
  readonly reason: 'image_only' | 'inconsistent_columns';
}

export interface OcrPageHookOutput {
  readonly segments: ReadonlyArray<{
    readonly text: string;
    readonly bbox?: BoundingBox | null;
  }>;
}

export type OcrPageHook = (input: OcrPageHookInput) => Promise<OcrPageHookOutput>;

export interface OcrFallbackOptions {
  readonly ocrHook?: OcrPageHook | null;
  readonly runProfile?: RunProfile;
  readonly replayMode?: boolean;
  readonly replayOcrByPage?: Readonly<Record<number, OcrPageHookOutput>>;
}

export interface OcrFallbackResult {
  readonly native: PdfExtractionResult;
  readonly segments: readonly PdfNumberedSegment[];
  readonly ocr_applied_pages: readonly number[];
  readonly failed_pages: readonly number[];
  readonly is_replay: boolean;
  readonly needs_manual_review: boolean;
  readonly review_reasons: readonly string[];
  readonly pdf_sha256: string;
}

export type OcrExecFn = (
  file: string,
  args: readonly string[],
  options?: { readonly timeout?: number }
) => Promise<{ readonly stdout: string; readonly stderr: string }>;

export interface OcrHookConfig {
  readonly runProfile?: RunProfile;
  readonly replayMode?: boolean;
  readonly replayOcrByPage?: Readonly<Record<number, OcrPageHookOutput>>;
  readonly pdftoppmBin?: string;
  readonly tesseractBin?: string;
  readonly timeoutMs?: number;
  readonly execFileFn?: OcrExecFn;
  readonly checkBinaryAvailable?: (binName: string) => boolean;
}

export function createOcrHookFromConfig(config: OcrHookConfig = {}): OcrPageHook {
  const profile = normalizeRunProfile(config.runProfile, Boolean(config.replayMode));
  return async (input: OcrPageHookInput): Promise<OcrPageHookOutput> => {
    if (profile.is_replay) {
      return config.replayOcrByPage?.[input.page_number] ?? { segments: [] };
    }
    return { segments: [] };
  };
}

/**
 * Runs native PDF extraction and applies single-page-at-a-time OCR fallback
 * ONLY for affected pages (missing native text or inconsistent column order).
 * When no OCR hook is configured or pages remain illegible, degrades cleanly
 * to `needs_manual_review: true` citing the failed `page_number` list while preserving PDF SHA-256.
 */
export async function extractWithOcrFallback(
  pdfBytes: Uint8Array,
  options: OcrFallbackOptions = {}
): Promise<OcrFallbackResult> {
  const native = extractPdfSegments(pdfBytes);
  const isReplay = normalizeRunProfile(options.runProfile, Boolean(options.replayMode)).is_replay;

  if (native.needs_ocr_pages.length === 0) {
    return {
      native,
      segments: native.segments,
      ocr_applied_pages: [],
      failed_pages: [],
      is_replay: isReplay,
      needs_manual_review: false,
      review_reasons: [],
      pdf_sha256: native.pdf_sha256,
    };
  }

  const combinedSegments: PdfNumberedSegment[] = native.segments.filter(
    (s) => !native.inconsistent_column_pages.includes(s.page_number)
  );
  const ocrAppliedPages: number[] = [];
  const failedPages: number[] = [];
  const reviewReasons: string[] = [];

  // Single-page OCR cap: iterate sequentially one page at a time
  for (const pageNum of native.needs_ocr_pages) {
    const reason = native.image_only_pages.includes(pageNum)
      ? 'image_only'
      : 'inconsistent_columns';

    let ocrOutput: OcrPageHookOutput | null = null;
    if (isReplay && options.replayOcrByPage?.[pageNum]) {
      ocrOutput = options.replayOcrByPage[pageNum]!;
    } else if (options.ocrHook) {
      try {
        ocrOutput = await options.ocrHook({
          pdf_sha256: native.pdf_sha256,
          page_number: pageNum,
          pdf_bytes: pdfBytes,
          reason,
        });
      } catch {
        ocrOutput = null;
      }
    }

    if (ocrOutput && ocrOutput.segments.length > 0) {
      ocrAppliedPages.push(pageNum);
      ocrOutput.segments.forEach((seg, idx) => {
        const segIdx = idx + 1;
        const segmentId = `p${pageNum}_ocr_s${segIdx}`;
        const tokensRef = seg.text
          .split(/\s+/)
          .filter(Boolean)
          .map((_, tokIdx) => `${segmentId}:t${tokIdx + 1}`);
        combinedSegments.push({
          segment_id: segmentId,
          page_number: pageNum,
          segment_index: segIdx,
          bbox: seg.bbox ?? null,
          raw_text: seg.text,
          text: seg.text,
          source: 'ocr',
          token_refs: tokensRef,
          tokens_ref: tokensRef,
        });
      });
    } else {
      failedPages.push(pageNum);
      reviewReasons.push(
        `PAGE_${pageNum}_${reason.toUpperCase()}_REQUIRES_MANUAL_REVIEW`
      );
    }
  }

  combinedSegments.sort((a, b) =>
    a.page_number !== b.page_number
      ? a.page_number - b.page_number
      : a.segment_index - b.segment_index
  );

  return {
    native,
    segments: combinedSegments,
    ocr_applied_pages: ocrAppliedPages,
    failed_pages: failedPages,
    is_replay: isReplay,
    needs_manual_review: reviewReasons.length > 0,
    review_reasons: reviewReasons,
    pdf_sha256: native.pdf_sha256,
  };
}

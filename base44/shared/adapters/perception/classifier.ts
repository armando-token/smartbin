// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import type { BoundingBox, CaptureArtifactKind, FrameQualityStatus } from '../../contracts/index.ts';

export type ClassifiedArtifactKind = Extract<
  CaptureArtifactKind,
  'scale_display' | 'weight_ticket' | 'invoice' | 'container' | 'other'
>;

export interface ClassifyArtifactInput {
  readonly filename?: string | null;
  readonly mime_type?: string | null;
  readonly ocr_text?: string | null;
  readonly text_hint?: string | null;
  readonly operator_selected_kind?: CaptureArtifactKind | null;
  readonly quality_status?: FrameQualityStatus | null;
  readonly roi_bbox?: BoundingBox | null;
}

export interface ArtifactClassificationResult {
  readonly detected_kind: ClassifiedArtifactKind;
  readonly confidence: number;
  readonly roi_bbox: BoundingBox | null;
  readonly abstained: boolean;
  readonly abstention_reason: string | null;
  readonly operator_selected_kind: CaptureArtifactKind | null;
  readonly operator_mode_mismatch: boolean;
  readonly should_process: boolean;
}

const DEFAULT_ROI_BY_KIND: Record<ClassifiedArtifactKind, BoundingBox> = {
  scale_display: { x: 0.15, y: 0.2, width: 0.7, height: 0.35 },
  weight_ticket: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
  invoice: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 },
  container: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
  other: { x: 0.0, y: 0.0, width: 1.0, height: 1.0 },
};

const UNREADABLE_QUALITY_STATUSES = new Set<FrameQualityStatus>([
  'blurry',
  'dark',
  'glare',
  'occluded',
  'unreadable',
]);

export function classifyArtifactKind(
  input: ClassifyArtifactInput
): ArtifactClassificationResult {
  const operatorKind = input.operator_selected_kind ?? null;

  if (input.quality_status && UNREADABLE_QUALITY_STATUSES.has(input.quality_status)) {
    return {
      detected_kind: 'other',
      confidence: 0,
      roi_bbox: input.roi_bbox ?? null,
      abstained: true,
      abstention_reason: `UNREADABLE_QUALITY_${input.quality_status.toUpperCase()}`,
      operator_selected_kind: operatorKind,
      operator_mode_mismatch: false,
      should_process: false,
    };
  }

  const combinedText = [
    input.ocr_text ?? '',
    input.text_hint ?? '',
    input.filename ?? '',
  ]
    .join(' ')
    .trim();

  if (combinedText.length === 0 && !operatorKind) {
    return {
      detected_kind: 'other',
      confidence: 0,
      roi_bbox: input.roi_bbox ?? null,
      abstained: true,
      abstention_reason: 'INSUFFICIENT_SIGNAL_FOR_CLASSIFICATION',
      operator_selected_kind: operatorKind,
      operator_mode_mismatch: false,
      should_process: false,
    };
  }

  const lower = combinedText.toLowerCase();

  let detected: ClassifiedArtifactKind = 'other';
  let confidence = 0.5;

  const isInvoice =
    /\b(?:invoice|remit\s*to|billing\s*period|current\s*charges|total\s*due|inv[-_#]?\d+)\b/i.test(
      lower
    ) || input.mime_type === 'application/pdf' && /\binvoice\b/i.test(lower);

  const hasExplicitTicketKeyword =
    /\b(?:weight\s*ticket|scale\s*ticket|boleta(?:\s+de\s+(?:peso|b[aá]scula))?|ticket\s*(?:#|no\.?|num|number)|manifest|wt[-_#]?\d+)\b/i.test(
      lower
    );
  const weightComponentCount =
    (/\bgross\b|\bbruto\b/i.test(lower) ? 1 : 0) +
    (/\btare\b|\btara\b/i.test(lower) ? 1 : 0) +
    (/\bnet\b|\bneto\b/i.test(lower) ? 1 : 0);

  const isWeightTicket = hasExplicitTicketKeyword || weightComponentCount >= 2;

  const isScaleDisplay =
    /\b(?:scale|display|indicator|visor|b[aá]scula|gross|tare|net|bruto|tara|neto|lb|lbs|kg|ton|short_ton|metric_ton)\b/i.test(
      lower
    ) && /\d+(?:\.\d+)?/.test(lower) && !isWeightTicket && !isInvoice;

  const isContainer =
    /\b(?:bin|container|compactor|dumpster|contam|compost|recycling|trash|glass_in_compost|e_waste|hazmat|fill_band|contenedor)\b/i.test(
      lower
    );

  if (isInvoice) {
    detected = 'invoice';
    confidence = 0.92;
  } else if (isWeightTicket) {
    detected = 'weight_ticket';
    confidence = 0.91;
  } else if (isScaleDisplay) {
    detected = 'scale_display';
    confidence = 0.89;
  } else if (isContainer) {
    detected = 'container';
    confidence = 0.86;
  } else if (
    operatorKind &&
    (operatorKind === 'scale_display' ||
      operatorKind === 'weight_ticket' ||
      operatorKind === 'invoice' ||
      operatorKind === 'container')
  ) {
    detected = operatorKind;
    confidence = 0.6;
  }

  if (detected === 'other' && combinedText.length === 0) {
    return {
      detected_kind: 'other',
      confidence: 0,
      roi_bbox: input.roi_bbox ?? null,
      abstained: true,
      abstention_reason: 'UNCLASSIFIABLE_ARTIFACT',
      operator_selected_kind: operatorKind,
      operator_mode_mismatch: false,
      should_process: false,
    };
  }

  const mismatch =
    operatorKind !== null &&
    operatorKind !== 'other' &&
    detected !== 'other' &&
    operatorKind !== detected;

  return {
    detected_kind: detected,
    confidence,
    roi_bbox: input.roi_bbox ?? DEFAULT_ROI_BY_KIND[detected],
    abstained: false,
    abstention_reason: null,
    operator_selected_kind: operatorKind,
    operator_mode_mismatch: mismatch,
    // Legible artifacts still process even if operator's selected mode differs
    should_process: detected !== 'other',
  };
}

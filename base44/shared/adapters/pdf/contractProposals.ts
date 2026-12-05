// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import type { ProposedContractClause } from '../../contracts/index.ts';
import { extractWithOcrFallback, type OcrFallbackOptions } from './ocr.ts';
import type { PdfNumberedSegment } from './parser.ts';

export interface ContractClauseProposalsResult {
  readonly pdf_sha256: string;
  readonly page_count: number;
  readonly authoritative: false;
  readonly needs_manual_review: boolean;
  readonly review_reasons: readonly string[];
  readonly proposals: readonly ProposedContractClause[];
}

function parseDollarMinor(text: string): number | null {
  const m = /\$\s*([\d,]+(?:\.\d{1,2})?)/.exec(text);
  if (!m?.[1]) return null;
  const num = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 100);
}

function parsePctRatio(text: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*%/.exec(text);
  if (!m?.[1]) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  return Number((num / 100).toFixed(6));
}

function buildClauseProposalFromSegment(
  seg: PdfNumberedSegment,
  idx: number
): ProposedContractClause | null {
  const text = seg.text.trim();
  if (!text) return null;
  const snippet = text.slice(0, 240);
  const citation = `Page ${seg.page_number}, segment ${seg.segment_id}`;
  const lower = text.toLowerCase();

  // 1. Diversion discount
  if (/diversion\s*discount|descuento\s*por\s*desv[ií]o/i.test(lower)) {
    const maxDiscount = parsePctRatio(text) ?? 0.5;
    return {
      rule_id: `PROPOSED_DIVERSION_${seg.page_number}_${idx + 1}`,
      rule_type: 'diversion_discount',
      page_number: seg.page_number,
      clause_text: text,
      snippet,
      typed_rule: {
        threshold_ratio: 0.75,
        max_discount_ratio: maxDiscount,
      },
      unit: 'ratio',
      priority: 100,
      citation,
    };
  }

  // 2. Fixed fee
  if (/fixed\s*(?:fee|monthly|base)|cargo\s*fijo/i.test(lower)) {
    const rateMinor = parseDollarMinor(text) ?? 0;
    return {
      rule_id: `PROPOSED_FIXED_${seg.page_number}_${idx + 1}`,
      rule_type: 'fixed_fee',
      page_number: seg.page_number,
      clause_text: text,
      snippet,
      typed_rule: {
        unit_rate_minor: rateMinor,
      },
      unit: 'USD/month',
      priority: 100,
      citation,
    };
  }

  // 3. Per-pickup rate
  if (/per[- ]?pickup|por\s*retiro|pickup\s*rate/i.test(lower)) {
    const rateMinor = parseDollarMinor(text) ?? 0;
    return {
      rule_id: `PROPOSED_PICKUP_${seg.page_number}_${idx + 1}`,
      rule_type: 'per_pickup',
      page_number: seg.page_number,
      clause_text: text,
      snippet,
      typed_rule: {
        unit_rate_minor: rateMinor,
      },
      unit: 'USD/pickup',
      priority: 100,
      citation,
    };
  }

  // 4. Volumetric haul
  if (/volumetric|cubic\s*yard|\bcy\b/i.test(lower) && parseDollarMinor(text) !== null) {
    const rateMinor = parseDollarMinor(text) ?? 0;
    return {
      rule_id: `PROPOSED_VOLUMETRIC_${seg.page_number}_${idx + 1}`,
      rule_type: 'volumetric_haul',
      page_number: seg.page_number,
      clause_text: text,
      snippet,
      typed_rule: {
        unit_rate_minor: rateMinor,
      },
      unit: 'USD/CY',
      priority: 100,
      citation,
    };
  }

  // 5. Elevation surcharge
  if (/elevation|elevaci[oó]n/i.test(lower)) {
    const surchargeRate = parsePctRatio(text) ?? 0.25;
    return {
      rule_id: `PROPOSED_ELEVATION_${seg.page_number}_${idx + 1}`,
      rule_type: 'elevation_surcharge',
      page_number: seg.page_number,
      clause_text: text,
      snippet,
      typed_rule: {
        threshold_ft_inclusive: 4,
        surcharge_rate: surchargeRate,
      },
      unit: 'ratio',
      priority: 100,
      citation,
    };
  }

  // 6. Distance surcharge
  if (/distance\s*surcharge|long\s*haul|recorrido/i.test(lower)) {
    const surchargeRate = parsePctRatio(text) ?? 0.1;
    return {
      rule_id: `PROPOSED_DISTANCE_${seg.page_number}_${idx + 1}`,
      rule_type: 'distance_surcharge',
      page_number: seg.page_number,
      clause_text: text,
      snippet,
      typed_rule: {
        bands: [{ min_ft: 100, surcharge_rate: surchargeRate }],
      },
      unit: 'ratio',
      priority: 100,
      citation,
    };
  }

  // 7. Access / gate fee
  if (/access\s*(?:fee|gate)|gate\s*(?:fee|access)|port[oó]n/i.test(lower)) {
    const rateMinor = parseDollarMinor(text) ?? 0;
    return {
      rule_id: `PROPOSED_ACCESS_GATE_${seg.page_number}_${idx + 1}`,
      rule_type: 'access_gate',
      page_number: seg.page_number,
      clause_text: text,
      snippet,
      typed_rule: {
        unit_rate_minor: rateMinor,
      },
      unit: 'USD/use',
      priority: 100,
      citation,
    };
  }

  // 8. Excess cardboard
  if (/excess\s*cardboard|cart[oó]n/i.test(lower)) {
    const rateMinor = parseDollarMinor(text) ?? 0;
    return {
      rule_id: `PROPOSED_CARDBOARD_${seg.page_number}_${idx + 1}`,
      rule_type: 'excess_cardboard',
      page_number: seg.page_number,
      clause_text: text,
      snippet,
      typed_rule: {
        unit_rate_minor: rateMinor,
        increment_cuft: 8,
      },
      unit: 'USD/8cuft',
      priority: 100,
      citation,
    };
  }

  // 9. Contamination fee
  if (/contamination|contaminaci[oó]n/i.test(lower)) {
    const rateMinor = parseDollarMinor(text);
    return {
      rule_id: `PROPOSED_CONTAMINATION_${seg.page_number}_${idx + 1}`,
      rule_type: 'contamination',
      page_number: seg.page_number,
      clause_text: text,
      snippet,
      typed_rule: {
        allowed_charge_bases: ['measured_event'],
        ...(rateMinor !== null ? { unit_rate_minor: rateMinor } : {}),
      },
      unit: rateMinor !== null ? 'USD/event' : 'count',
      priority: 100,
      citation,
    };
  }

  // 10. Evergreen renewal notice
  if (/evergreen|non[- ]?renewal|notice\s*period/i.test(lower)) {
    const daysMatch = /(\d+)\s*[- ]?days?/i.exec(text);
    const noticeDays = daysMatch?.[1] ? parseInt(daysMatch[1], 10) : 60;
    return {
      rule_id: `PROPOSED_EVERGREEN_${seg.page_number}_${idx + 1}`,
      rule_type: 'evergreen_renewal',
      page_number: seg.page_number,
      clause_text: text,
      snippet,
      typed_rule: {
        renewal_term_months: 12,
        notice_days: noticeDays,
        notice_anchor: 'received_local_date',
        required_channel: 'certified_mail_or_verified_email',
        escalator_index: 'CPI-U',
        escalator_cap_pct: parsePctRatio(text) !== null ? parsePctRatio(text)! * 100 : 5,
      },
      unit: 'days',
      priority: 100,
      citation,
    };
  }

  return null;
}

/**
 * Extracts non-authoritative candidate contract clause proposals with page_number & snippet
 * for human review drafts. Proposals are NEVER authoritative until human-published.
 */
export async function extractContractClauseProposals(
  pdfBuffer: Uint8Array,
  options: OcrFallbackOptions = {}
): Promise<ContractClauseProposalsResult> {
  const ocrResult = await extractWithOcrFallback(pdfBuffer, options);
  const proposals: ProposedContractClause[] = [];

  ocrResult.segments.forEach((seg, idx) => {
    const prop = buildClauseProposalFromSegment(seg, idx);
    if (prop) {
      proposals.push(prop);
    }
  });

  return {
    pdf_sha256: ocrResult.pdf_sha256,
    page_count: ocrResult.native.page_count,
    authoritative: false,
    needs_manual_review: ocrResult.needs_manual_review,
    review_reasons: ocrResult.review_reasons,
    proposals,
  };
}

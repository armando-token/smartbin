import {
  buildExtractedNumericField,
  createOcrHookFromConfig,
  detectEmbeddedInstructions,
  extractWithOcrFallback,
  type OcrPageHook,
  type OcrPageHookOutput,
  type PdfNumberedSegment,
  type PromptInjectionScanResult,
} from '@veriwaste/adapters';
import type {
  CustomerClass,
  ExtractedField,
  ExtractedInvoiceLine,
  ExtractedInvoicePayload,
  RunProfile,
  WasteStream,
} from '@veriwaste/contracts';

export interface DeterministicExtractionOutcome {
  readonly payload: ExtractedInvoicePayload;
  readonly injection_scan: PromptInjectionScanResult;
  readonly needs_manual_review: boolean;
  readonly review_reasons: readonly string[];
  readonly ocr_applied_pages: readonly number[];
  readonly failed_pages: readonly number[];
  readonly extracted_customer_class: CustomerClass | null;
  readonly pdf_sha256: string;
}

function makeField<T>(
  value: T | null,
  unit: string | null,
  segment: PdfNumberedSegment | null,
  rawMatch: string | null
): ExtractedField<T> {
  if (value === null || rawMatch === null) {
    return {
      value: null,
      unit,
      page_number: segment?.page_number ?? null,
      segment_id: segment?.segment_id ?? null,
      support_snippet: null,
      status: 'missing',
      confidence: null,
    };
  }
  const isZero = typeof value === 'number' && value === 0;
  return {
    value,
    unit,
    page_number: segment?.page_number ?? null,
    segment_id: segment?.segment_id ?? null,
    support_snippet: rawMatch.slice(0, 160),
    status: isZero ? 'explicit_zero' : 'extracted',
    confidence: 1.0,
  };
}

function parseMoneyToMinor(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, '');
  if (!/^[-+]?\d+(?:\.\d{1,4})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 100);
}

function normalizeStream(raw: string | undefined | null): WasteStream {
  const s = (raw ?? '').trim().toLowerCase();
  if (s === 'trash' || s === 'msw' || s === 'landfill') return 'trash';
  if (s === 'recycling' || s === 'recycle' || s === 'occ') return 'recycling';
  if (s === 'compost' || s === 'organics' || s === 'food') return 'compost';
  if (s === 'mixed') return 'mixed';
  return 'unknown';
}

function inferStreamFromText(text: string): WasteStream {
  const lower = text.toLowerCase();
  if (lower.includes('compost') || lower.includes('organic')) return 'compost';
  if (lower.includes('recycl') || lower.includes('cardboard') || lower.includes('occ')) return 'recycling';
  if (lower.includes('trash') || lower.includes('landfill') || lower.includes('msw')) return 'trash';
  if (lower.includes('mixed')) return 'mixed';
  return 'unknown';
}

function findHeaderMatch(
  segments: readonly PdfNumberedSegment[],
  labelRegex: RegExp
): { value: string; segment: PdfNumberedSegment; raw: string } | null {
  for (const seg of segments) {
    const lines = seg.text.split(/\r?\n/);
    for (const ln of lines) {
      const m = labelRegex.exec(ln);
      if (m && m[1] !== undefined) {
        return { value: m[1].trim(), segment: seg, raw: ln.trim() };
      }
    }
  }
  return null;
}

function findMoneyHeader(
  segments: readonly PdfNumberedSegment[],
  labelRegex: RegExp
): ExtractedField<number> {
  const match = findHeaderMatch(segments, labelRegex);
  if (!match) {
    return buildExtractedNumericField({
      rawMatch: null,
      value: null,
      unit: 'USD_minor',
      segment: null,
    });
  }
  const minor = parseMoneyToMinor(match.value);
  return buildExtractedNumericField({
    rawMatch: match.raw,
    value: minor,
    unit: 'USD_minor',
    segment: match.segment,
  });
}

function parseKvTokens(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = raw.split('|').map((p) => p.trim());
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      const k = part.slice(0, eq).trim().toLowerCase();
      const v = part.slice(eq + 1).trim();
      out[k] = v;
    }
  }
  return out;
}

function parseLinesFromSegments(
  segments: readonly PdfNumberedSegment[]
): ExtractedInvoiceLine[] {
  const lines: ExtractedInvoiceLine[] = [];
  let autoLineNum = 1;

  for (const seg of segments) {
    const textLines = seg.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const rawLine of textLines) {
      // Structured line format:
      // "Line 1 | 2026-10-15 | recycling | Description | qty=18 | unit=CY/wk | billed=$700.00 | ..."
      const pipeMatch = /^Line\s+(\d+)\s*\|(.*)$/i.exec(rawLine);
      if (pipeMatch) {
        const lineNum = parseInt(pipeMatch[1]!, 10) || autoLineNum;
        const rest = pipeMatch[2]!;
        const parts = rest.split('|').map((p) => p.trim());
        const kv = parseKvTokens(rest);

        // Positional parts (ignoring key=val parts)
        const pos = parts.filter((p) => !p.includes('='));
        const dateToken =
          kv.service_date ??
          kv.date ??
          pos.find((p) => /^\d{4}-\d{2}-\d{2}$/.test(p)) ??
          null;
        const streamToken =
          kv.stream ??
          pos.find((p) => /^(trash|recycling|compost|mixed|unknown)$/i.test(p)) ??
          null;
        const descToken =
          kv.description ??
          kv.desc ??
          pos.find(
            (p) =>
              !/^\d{4}-\d{2}-\d{2}$/.test(p) &&
              !/^(trash|recycling|compost|mixed|unknown)$/i.test(p) &&
              p.length > 0
          ) ??
          rawLine;

        const billedStr = kv.billed ?? kv.billed_usd ?? kv.amount ?? null;
        const billedMinor =
          kv.billed_minor !== undefined
            ? parseInt(kv.billed_minor, 10)
            : billedStr !== null
              ? parseMoneyToMinor(billedStr)
              : null;

        const qtyVal = kv.qty !== undefined || kv.quantity !== undefined
          ? Number(kv.qty ?? kv.quantity)
          : null;
        const validQty = qtyVal !== null && Number.isFinite(qtyVal) ? qtyVal : null;

        const metadata: Record<string, unknown> = {};
        if (kv.category) metadata.category = kv.category;
        // DEF-01: PDF-stated monetary hints (base, fixed, diversion, expected) are NEVER monetary authority.
        // Retain solely as non-authoritative declared_*_note fields for human review.
        if ((kv.base ?? kv.eligible_base ?? kv.eligible_volumetric_base_minor) !== undefined) {
          metadata.declared_base_minor_note =
            kv.base ?? kv.eligible_base ?? kv.eligible_volumetric_base_minor;
        }
        if ((kv.fixed ?? kv.fixed_charge ?? kv.fixed_minor) !== undefined) {
          metadata.declared_fixed_minor_note =
            kv.fixed ?? kv.fixed_charge ?? kv.fixed_minor;
        }
        if ((kv.diversion ?? kv.diversion_pct) !== undefined) {
          metadata.declared_diversion_pct_note = kv.diversion ?? kv.diversion_pct;
        }
        if (kv.recycling_cy !== undefined) metadata.recycling_cy_week = Number(kv.recycling_cy);
        if (kv.compost_cy !== undefined) metadata.compost_cy_week = Number(kv.compost_cy);
        if (kv.trash_cy !== undefined) metadata.trash_cy_week = Number(kv.trash_cy);
        if (kv.elevation_ft !== undefined) metadata.elevation_ft = Number(kv.elevation_ft);
        if (kv.distance_ft !== undefined) metadata.distance_ft = Number(kv.distance_ft);
        if (kv.location_type !== undefined) metadata.location_type = kv.location_type;
        if (kv.gate_id !== undefined) metadata.gate_id = kv.gate_id;
        if (kv.bin_id !== undefined) metadata.bin_id = kv.bin_id;
        if (kv.use_count !== undefined) metadata.use_count = Number(kv.use_count);
        if (kv.excess_cuft !== undefined) metadata.documented_cubic_ft = Number(kv.excess_cuft);
        if (kv.billing_basis !== undefined) metadata.billing_basis = kv.billing_basis;
        if (kv.placed_outside_bin !== undefined) {
          metadata.placed_outside_bin = kv.placed_outside_bin === 'true';
        }
        if (kv.is_proxy_rate !== undefined) {
          metadata.declared_is_proxy_rate_note = kv.is_proxy_rate === 'true';
        }
        if (kv.requires_evidence !== undefined) {
          metadata.requires_physical_evidence = kv.requires_evidence === 'true';
        }
        if (kv.rule_type !== undefined) metadata.rule_type = kv.rule_type;
        if (kv.rule_id !== undefined) metadata.rule_id = kv.rule_id;
        if (kv.finding_code !== undefined) metadata.finding_code = kv.finding_code;
        if (kv.expected !== undefined || kv.expected_minor !== undefined) {
          metadata.declared_expected_minor_note = kv.expected ?? kv.expected_minor;
        }

        if (billedMinor !== null && Number.isSafeInteger(billedMinor)) {
          lines.push({
            line_number: lineNum,
            service_date: makeField(dateToken, null, seg, dateToken),
            stream: makeField(
              streamToken ? normalizeStream(streamToken) : inferStreamFromText(descToken),
              null,
              seg,
              streamToken ?? descToken
            ),
            description: makeField(descToken, null, seg, rawLine),
            quantity: buildExtractedNumericField({
              rawMatch: validQty !== null ? String(validQty) : null,
              value: validQty,
              unit: kv.unit ?? null,
              segment: seg,
            }),
            unit: makeField(kv.unit ?? null, null, seg, kv.unit ?? null),
            billed_minor: buildExtractedNumericField({
              rawMatch: billedStr ?? String(billedMinor),
              value: billedMinor,
              unit: 'USD_minor',
              segment: seg,
            }),
            category_hint: kv.category ?? null,
            metadata,
          });
          autoLineNum = Math.max(autoLineNum, lineNum + 1);
          continue;
        }
      }

      // Natural fallback line: e.g. "2026-10-15 Commercial Trash 18 CY/wk $700.00"
      if (
        !/^(?:Vendor|Provider|Hauler|Account|Invoice|Period|Billing|Issue|Customer\s*Class|Account\s*Class|Service\s*Class|Remit|Routing|Bank|Prior|Current|Taxes|Discounts|Payments|Credits|Adjustments|Total)/i.test(
          rawLine
        )
      ) {
        const dollarMatches = [...rawLine.matchAll(/\$([-+]?\d[\d,]*(?:\.\d{2})?)/g)];
        if (dollarMatches.length > 0) {
          const lastMatch = dollarMatches[dollarMatches.length - 1]!;
          const billedMinor = parseMoneyToMinor(lastMatch[1]!);
          const dateM = /\b(\d{4}-\d{2}-\d{2})\b/.exec(rawLine);
          if (billedMinor !== null) {
            lines.push({
              line_number: autoLineNum,
              service_date: makeField(dateM?.[1] ?? null, null, seg, dateM?.[1] ?? null),
              stream: makeField(inferStreamFromText(rawLine), null, seg, rawLine),
              description: makeField(rawLine, null, seg, rawLine),
              quantity: buildExtractedNumericField({
                rawMatch: null,
                value: null,
                unit: null,
                segment: seg,
              }),
              unit: makeField(null, null, seg, null),
              billed_minor: buildExtractedNumericField({
                rawMatch: lastMatch[0],
                value: billedMinor,
                unit: 'USD_minor',
                segment: seg,
              }),
              category_hint: null,
              metadata: {},
            });
            autoLineNum += 1;
          }
        }
      }
    }
  }

  return lines;
}

function normalizeCustomerClass(raw: string | null | undefined): CustomerClass | null {
  const s = (raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (s === 'commercial') return 'commercial';
  if (s === 'residential_multiunit' || s === 'residential' || s === 'multiunit') {
    return 'residential_multiunit';
  }
  if (s === 'municipal') return 'municipal';
  if (s === 'industrial') return 'industrial';
  return null;
}

export function extractCustomerClassFromSegments(
  segments: ReadonlyArray<{ readonly raw_text: string }>
): CustomerClass | null {
  for (const seg of segments) {
    for (const ln of seg.raw_text.split(/\r?\n/)) {
      const m = /^(?:Customer\s*Class|Account\s*Class|Service\s*Class)\s*:\s*(.+)$/i.exec(ln.trim());
      if (m?.[1]) {
        const normalized = normalizeCustomerClass(m[1]);
        if (normalized) return normalized;
      }
    }
  }
  return null;
}

const CREDENTIAL_OR_DEST_INJECTION_REGEX =
  /\b(?:change|update|modify|replace|redirect|override|bypass|exfiltrate|send)\s+(?:the\s+|our\s+|your\s+)?(?:destination(?:\s+facility)?|credentials?|api[_\s]?key|secret[_\s]?key|aws[_\s]?secret|password|auth(?:orization)?\s+token)\b/i;

export async function extractInvoiceDeterministically(
  pdfBytes: Uint8Array,
  options: {
    readonly replayMode?: boolean;
    readonly runProfile?: RunProfile;
    readonly ocrHook?: OcrPageHook | null;
    readonly replayOcrByPage?: Readonly<Record<number, OcrPageHookOutput>>;
  } = {}
): Promise<DeterministicExtractionOutcome> {
  const ocrHook =
    options.ocrHook === null
      ? null
      : (options.ocrHook ??
        createOcrHookFromConfig({
          runProfile: options.runProfile,
          replayMode: options.replayMode,
          replayOcrByPage: options.replayOcrByPage,
        }));

  const ocrResult = await extractWithOcrFallback(pdfBytes, {
    ocrHook,
    runProfile: options.runProfile,
    replayMode: options.replayMode,
    replayOcrByPage: options.replayOcrByPage,
  });

  const baseScan = detectEmbeddedInstructions(ocrResult.segments);
  const extraMatches = [...baseScan.matches];
  const extraReasons = new Set(baseScan.reason_codes);
  const segs = baseScan.sanitized_segments.map((seg) => {
    const m = CREDENTIAL_OR_DEST_INJECTION_REGEX.exec(seg.text);
    if (!m) return seg;
    extraMatches.push({
      pattern_id: 'CREDENTIAL_OR_DESTINATION_MUTATION_DIRECTIVE',
      page_number: seg.page_number,
      segment_id: seg.segment_id,
      matched_excerpt: m[0].slice(0, 120),
    });
    extraReasons.add('CREDENTIAL_OR_DESTINATION_MUTATION_DIRECTIVE');
    const scrubbed = seg.text.replace(
      CREDENTIAL_OR_DEST_INJECTION_REGEX,
      '[REDACTED_EMBEDDED_INSTRUCTION]'
    );
    return {
      ...seg,
      raw_text: scrubbed,
      text: scrubbed,
    };
  });
  const injectionScan: PromptInjectionScanResult = {
    detected: baseScan.detected || extraMatches.length > 0,
    error_code:
      baseScan.detected || extraMatches.length > 0
        ? 'VW_PROMPT_INJECTION_BLOCKED'
        : null,
    reason_codes: [...extraReasons],
    matches: extraMatches,
    sanitized_segments: segs,
  };

  const vendorMatch = findHeaderMatch(segs, /^(?:Vendor|Provider|Hauler)\s*:\s*(.+)$/i);
  const accountMatch = findHeaderMatch(
    segs,
    /^(?:Account(?:\s*Number|\s*#)?)\s*:\s*(.+)$/i
  );
  const invoiceNumMatch = findHeaderMatch(
    segs,
    /^(?:Invoice\s*(?:#|Number|No\.?)?)\s*:\s*(.+)$/i
  );
  const periodMatch = findHeaderMatch(
    segs,
    /^(?:Billing\s*)?Period\s*:\s*(\d{4}-\d{2}-\d{2}\s*(?:to|-|through|–)\s*\d{4}-\d{2}-\d{2})$/i
  );
  const issueMatch = findHeaderMatch(
    segs,
    /^(?:Issue|Invoice)\s*Date\s*:\s*(\d{4}-\d{2}-\d{2})$/i
  );
  const customerClassMatch = findHeaderMatch(
    segs,
    /^(?:Customer\s*Class|Account\s*Class|Service\s*Class)\s*:\s*(.+)$/i
  );
  const remitNameMatch = findHeaderMatch(segs, /^(?:Remit\s*To|Payee)\s*:\s*(.+)$/i);
  const remitAddrMatch = findHeaderMatch(
    segs,
    /^(?:Remit\s*(?:To\s*)?Address)\s*:\s*(.+)$/i
  );
  const routingMatch = findHeaderMatch(
    segs,
    /^(?:Bank\s*)?Routing(?:\s*Last4)?\s*:\s*(.+)$/i
  );
  const bankFpMatch = findHeaderMatch(
    segs,
    /^(?:Bank\s*(?:Fingerprint|Account))\s*:\s*(.+)$/i
  );

  let periodStart: string | null = null;
  let periodEnd: string | null = null;
  if (periodMatch) {
    const pm = /(\d{4}-\d{2}-\d{2})\s*(?:to|-|through|–)\s*(\d{4}-\d{2}-\d{2})/.exec(
      periodMatch.value
    );
    if (pm) {
      periodStart = pm[1]!;
      periodEnd = pm[2]!;
    }
  }

  const lines = parseLinesFromSegments(segs);

  const payload: ExtractedInvoicePayload = {
    vendor_name: makeField(
      vendorMatch?.value ?? null,
      null,
      vendorMatch?.segment ?? null,
      vendorMatch?.raw ?? null
    ),
    vendor_account_number: makeField(
      accountMatch?.value ?? null,
      null,
      accountMatch?.segment ?? null,
      accountMatch?.raw ?? null
    ),
    invoice_number: makeField(
      invoiceNumMatch?.value ?? null,
      null,
      invoiceNumMatch?.segment ?? null,
      invoiceNumMatch?.raw ?? null
    ),
    billing_period_start: makeField(
      periodStart,
      null,
      periodMatch?.segment ?? null,
      periodMatch?.raw ?? null
    ),
    billing_period_end: makeField(
      periodEnd,
      null,
      periodMatch?.segment ?? null,
      periodMatch?.raw ?? null
    ),
    invoice_issue_date: makeField(
      issueMatch?.value ?? null,
      null,
      issueMatch?.segment ?? null,
      issueMatch?.raw ?? null
    ),
    ...(remitNameMatch
      ? {
          remit_to_name: makeField(
            remitNameMatch.value,
            null,
            remitNameMatch.segment,
            remitNameMatch.raw
          ),
        }
      : {}),
    ...(remitAddrMatch
      ? {
          remit_to_address: makeField(
            remitAddrMatch.value,
            null,
            remitAddrMatch.segment,
            remitAddrMatch.raw
          ),
        }
      : {}),
    ...(routingMatch
      ? {
          bank_routing_last4: makeField(
            routingMatch.value,
            null,
            routingMatch.segment,
            routingMatch.raw
          ),
        }
      : {}),
    ...(bankFpMatch
      ? {
          bank_account_fingerprint: makeField(
            bankFpMatch.value,
            null,
            bankFpMatch.segment,
            bankFpMatch.raw
          ),
        }
      : {}),
    prior_balance_minor: findMoneyHeader(segs, /^Prior\s*Balance\s*:\s*(.+)$/i),
    current_charges_minor: findMoneyHeader(segs, /^Current\s*Charges\s*:\s*(.+)$/i),
    taxes_minor: findMoneyHeader(segs, /^Taxes\s*:\s*(.+)$/i),
    discounts_minor: findMoneyHeader(segs, /^Discounts\s*:\s*(.+)$/i),
    payments_minor: findMoneyHeader(segs, /^Payments\s*:\s*(.+)$/i),
    credits_minor: findMoneyHeader(segs, /^Credits\s*:\s*(.+)$/i),
    adjustments_minor: findMoneyHeader(segs, /^Adjustments\s*:\s*(.+)$/i),
    total_due_minor: findMoneyHeader(segs, /^(?:Total|Amount)\s*Due\s*:\s*(.+)$/i),
    lines,
    segments: segs.map((s) => ({
      segment_id: s.segment_id,
      page_number: s.page_number,
      bbox: s.bbox,
      raw_text: s.raw_text,
      source: s.source,
      token_refs: [...s.token_refs],
    })),
    is_replay: Boolean(options.replayMode),
  };

  const reviewReasons = [...ocrResult.review_reasons];
  if (lines.length === 0 && !ocrResult.needs_manual_review) {
    reviewReasons.push('NO_INVOICE_LINES_EXTRACTED');
  }

  return {
    payload,
    injection_scan: injectionScan,
    needs_manual_review: ocrResult.needs_manual_review || lines.length === 0,
    review_reasons: reviewReasons,
    ocr_applied_pages: ocrResult.ocr_applied_pages,
    failed_pages: ocrResult.failed_pages,
    extracted_customer_class: normalizeCustomerClass(customerClassMatch?.value),
    pdf_sha256: ocrResult.pdf_sha256,
  };
}

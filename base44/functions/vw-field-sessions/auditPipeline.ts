import {
  buildExtractedNumericField,
  classifyArtifactKind,
  checkScaleTicketBalance,
  createOcrHookFromConfig,
  detectEmbeddedInstructions,
  extractWithOcrFallback,
  parseScaleDisplayReading,
  reconcileVoiceAndDocument,
  type OcrPageHook,
  type OcrPageHookOutput,
  type PdfNumberedSegment,
  type PromptInjectionScanResult,
} from '../../shared/adapters/index.ts';
import {
  computePackageDigest,
  type BinPhotoEvidence,
  type ContractRule,
  type CustomerClass,
  type DisputePackagePayload,
  type ExtractedField,
  type ExtractedInvoiceLine,
  type ExtractedInvoicePayload,
  type FieldObservationSource,
  type FieldObservationStatus,
  type FieldObservationType,
  type FrameQualityStatus,
  type MunicipalTariffSnapshot,
  type RunProfile,
  type ServiceEvent,
  type Site,
  type VendorMaster,
  type WasteStream,
  type WeightKind,
  type WeightTicket,
  type WeightUnit,
} from '../../shared/contracts/index.ts';
import {
  computeDisputeSealingDigest,
  computeWeeklyCy,
  detectVendorMasterMutation,
  evaluateInvoiceFromRules,
  evaluateThreeWayMatch,
  selectEffectiveRuleForLine,
  type EvaluatedTypedLineResult,
  type EvaluateInvoiceFromRulesResult,
  type LineServiceFactsInput,
  type SiteIdentityTarget,
} from '../../shared/domain/index.ts';
import {
  assertAgentBudgetWithinLimits,
  assertOperationalToolAllowed,
} from '../../shared/factory/index.ts';
import {
  applyConflictIsolationToLines,
  detectContractTariffConflicts,
} from '../../shared/rules/index.ts';
import {
  conditionalClaimByStatus,
  emitTraceSpan,
  fetchPrivateObjectBytes,
  findOneByVwId,
  mapContractRuleDto,
  mapSiteDto,
  mapTariffSnapshotDto,
  mapVendorMasterDto,
  newUuid,
  nowIso,
  omitNullish,
  sha256HexAsync,
  toCivilDate,
  toDtoId,
  toIsoTs,
  toNullableCivilDate,
  toNullableNum,
  toNum,
  VeriWasteError,
  type Base44ClientLike,
} from './runtime.ts';

// ---------------------------------------------------------------------------
// Deterministic Invoice Extractor (from apps/worker/src/agents/extractor.ts)
// ---------------------------------------------------------------------------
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

function parseLinesFromSegments(segments: readonly PdfNumberedSegment[]): ExtractedInvoiceLine[] {
  const lines: ExtractedInvoiceLine[] = [];
  let autoLineNum = 1;

  for (const seg of segments) {
    const textLines = seg.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const rawLine of textLines) {
      const pipeMatch = /^Line\s+(\d+)\s*\|(.*)$/i.exec(rawLine);
      if (pipeMatch) {
        const lineNum = parseInt(pipeMatch[1]!, 10) || autoLineNum;
        const rest = pipeMatch[2]!;
        const parts = rest.split('|').map((p) => p.trim());
        const kv = parseKvTokens(rest);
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

        const qtyVal =
          kv.qty !== undefined || kv.quantity !== undefined
            ? Number(kv.qty ?? kv.quantity)
            : null;
        const validQty = qtyVal !== null && Number.isFinite(qtyVal) ? qtyVal : null;

        const metadata: Record<string, unknown> = {};
        if (kv.category) metadata.category = kv.category;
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
      const m = /^(?:Customer\s*Class|Account\s*Class|Service\s*Class)\s*:\s*(.+)$/i.exec(
        ln.trim()
      );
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
    return { ...seg, raw_text: scrubbed, text: scrubbed };
  });

  const injectionScan: PromptInjectionScanResult = {
    detected: baseScan.detected || extraMatches.length > 0,
    error_code:
      baseScan.detected || extraMatches.length > 0 ? 'VW_PROMPT_INJECTION_BLOCKED' : null,
    reason_codes: [...extraReasons],
    matches: extraMatches,
    sanitized_segments: segs,
  };

  const vendorMatch = findHeaderMatch(segs, /^(?:Vendor|Provider|Hauler)\s*:\s*(.+)$/i);
  const accountMatch = findHeaderMatch(segs, /^(?:Account(?:\s*Number|\s*#)?)\s*:\s*(.+)$/i);
  const invoiceNumMatch = findHeaderMatch(segs, /^(?:Invoice\s*(?:#|Number|No\.?)?)\s*:\s*(.+)$/i);
  const periodMatch = findHeaderMatch(
    segs,
    /^(?:Billing\s*)?Period\s*:\s*(\d{4}-\d{2}-\d{2}\s*(?:to|-|through|–)\s*\d{4}-\d{2}-\d{2})$/i
  );
  const issueMatch = findHeaderMatch(segs, /^(?:Issue|Invoice)\s*Date\s*:\s*(\d{4}-\d{2}-\d{2})$/i);
  const customerClassMatch = findHeaderMatch(
    segs,
    /^(?:Customer\s*Class|Account\s*Class|Service\s*Class)\s*:\s*(.+)$/i
  );
  const remitNameMatch = findHeaderMatch(segs, /^(?:Remit\s*To|Payee)\s*:\s*(.+)$/i);
  const remitAddrMatch = findHeaderMatch(segs, /^(?:Remit\s*(?:To\s*)?Address)\s*:\s*(.+)$/i);
  const routingMatch = findHeaderMatch(segs, /^(?:Bank\s*)?Routing(?:\s*Last4)?\s*:\s*(.+)$/i);
  const bankFpMatch = findHeaderMatch(segs, /^(?:Bank\s*(?:Fingerprint|Account))\s*:\s*(.+)$/i);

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

// ---------------------------------------------------------------------------
// Guardian Package Validation (INT-06)
// ---------------------------------------------------------------------------
export interface GuardianDisputeVerificationInput {
  readonly package_payload: DisputePackagePayload;
  readonly package_digest: string;
  readonly expected_sealing_digest?: string | null;
  readonly credit_window_days?: number;
  readonly recipient_channel?: 'local_mailbox' | 'email' | 'whatsapp' | 'voice_sim' | 'manual_export';
  readonly line_provenance?: ReadonlyArray<{
    readonly line_id: string;
    readonly rule_source_type: string | null;
    readonly contract_rule_id: string | null;
    readonly evidence_corroborated?: boolean;
    readonly eligibility_deadline?: string | null;
    readonly deadline_status?: 'eligible' | 'risk_lt_7d' | 'expired' | 'uncertain_deadline';
  }>;
}

export function validateDisputePackageWithGuardian(input: GuardianDisputeVerificationInput) {
  const reasons: string[] = [];
  const pkg = input.package_payload;

  const recomputedDigest = computePackageDigest(pkg);
  if (recomputedDigest !== input.package_digest) {
    reasons.push('GUARDIAN_PACKAGE_DIGEST_MISMATCH');
  }
  if (!Array.isArray(pkg.lines) || pkg.lines.length === 0) {
    reasons.push('GUARDIAN_EMPTY_DISPUTE_LINES');
  }
  if (pkg.total_claimed_minor <= 0) {
    reasons.push('GUARDIAN_NON_POSITIVE_CLAIMED_AMOUNT');
  }

  let linesDeltaSum = 0;
  for (const line of pkg.lines) {
    if (line.expected_minor === null || line.expected_minor === undefined) {
      reasons.push(`GUARDIAN_LINE_${line.line_number}_MISSING_EXPECTED_MINOR`);
    }
    if (line.delta_minor <= 0) {
      reasons.push(`GUARDIAN_LINE_${line.line_number}_NON_POSITIVE_DELTA`);
    }
    if (line.expected_minor !== null && line.billed_minor - line.expected_minor < line.delta_minor) {
      reasons.push(`GUARDIAN_LINE_${line.line_number}_UNBACKED_CLAIMED_DELTA`);
    }
    if (!line.formula || !line.formula.trim()) {
      reasons.push(`GUARDIAN_LINE_${line.line_number}_MISSING_FORMULA`);
    }
    if (!Array.isArray(line.citations) || line.citations.length === 0) {
      reasons.push(`GUARDIAN_LINE_${line.line_number}_MISSING_CITATIONS`);
    } else {
      const hasMonetarySource = line.citations.some(
        (c) =>
          (c.source_type === 'contract_rule' || c.source_type === 'tariff_snapshot') &&
          Boolean(c.source_id)
      );
      if (!hasMonetarySource) {
        reasons.push(`GUARDIAN_LINE_${line.line_number}_LACKS_RULE_PROVENANCE_CITATION`);
      }
    }
    const prov = input.line_provenance?.find((p) => p.line_id === line.line_id);
    if (prov) {
      if (!prov.rule_source_type) {
        reasons.push(`GUARDIAN_LINE_${line.line_number}_MISSING_RULE_SOURCE_TYPE`);
      }
      if (prov.evidence_corroborated === false) {
        reasons.push(`GUARDIAN_LINE_${line.line_number}_EVIDENCE_NOT_CORROBORATED`);
      }
    }
    linesDeltaSum += line.delta_minor;
  }

  if (pkg.lines.length > 0 && linesDeltaSum !== pkg.total_claimed_minor) {
    reasons.push('GUARDIAN_TOTAL_CLAIMED_MISMATCH');
  }

  if (input.expected_sealing_digest && pkg.lines.length > 0) {
    const computedSealing = computeDisputeSealingDigest({
      account_number: pkg.account_number,
      vendor_name: pkg.vendor_name,
      site_id: pkg.site_id,
      currency: pkg.currency,
      total_claimed_minor: pkg.total_claimed_minor,
      recipient_email: pkg.recipient_email,
      recipient_channel: input.recipient_channel ?? 'local_mailbox',
      credit_window_days: input.credit_window_days ?? 30,
      attachment_object_ids: pkg.attachment_object_ids ?? [],
      lines: pkg.lines.map((l) => {
        const prov = input.line_provenance?.find((p) => p.line_id === l.line_id);
        return {
          line_id: l.line_id,
          line_number: l.line_number,
          service_date: l.service_date,
          billed_minor: l.billed_minor,
          expected_minor: l.expected_minor,
          delta_minor: l.delta_minor,
          formula: l.formula,
          citations: l.citations,
          evidence_ids: l.evidence_ids,
          rule_source_type: prov?.rule_source_type ?? null,
          contract_rule_id: prov?.contract_rule_id ?? null,
          eligibility_deadline: prov?.eligibility_deadline ?? null,
          deadline_status: prov?.deadline_status,
        };
      }),
    });
    if (computedSealing !== input.expected_sealing_digest) {
      reasons.push('GUARDIAN_SEALING_DIGEST_MISMATCH');
    }
  }

  const deduped = [...new Set(reasons)];
  return {
    passed: deduped.length === 0,
    decision: deduped.length === 0 ? ('PASS' as const) : ('BLOCK' as const),
    reason_codes: deduped,
  };
}

// ---------------------------------------------------------------------------
// Job Lease & Checkpoint Helpers
// ---------------------------------------------------------------------------

const KNOWN_TYPED_RULE_TYPES = new Set([
  'fixed_fee',
  'per_pickup',
  'volumetric_haul',
  'diversion_discount',
  'elevation_surcharge',
  'distance_surcharge',
  'access_gate',
  'excess_cardboard',
  'contamination',
]);

function inferRuleTypeForLine(
  extLine: ExtractedInvoiceLine,
  contractRules: readonly ContractRule[]
): string | null {
  const meta = (extLine.metadata ?? {}) as Record<string, unknown>;
  if (typeof meta.rule_type === 'string' && meta.rule_type.trim()) return meta.rule_type.trim();
  if (extLine.category_hint && KNOWN_TYPED_RULE_TYPES.has(extLine.category_hint)) {
    return extLine.category_hint;
  }
  if (typeof meta.category === 'string' && KNOWN_TYPED_RULE_TYPES.has(meta.category)) {
    return meta.category;
  }
  const lowerDesc = (extLine.description.value ?? '').toLowerCase();
  if (lowerDesc.includes('diversion')) return 'diversion_discount';
  if (lowerDesc.includes('elevation')) return 'elevation_surcharge';
  if (lowerDesc.includes('distance')) return 'distance_surcharge';
  if (lowerDesc.includes('access') || lowerDesc.includes('gate')) return 'access_gate';
  if (lowerDesc.includes('cardboard')) return 'excess_cardboard';
  if (lowerDesc.includes('contamination')) return 'contamination';
  if (lowerDesc.includes('fixed') || lowerDesc.includes('flat fee')) return 'fixed_fee';
  if (lowerDesc.includes('pickup')) return 'per_pickup';
  if (lowerDesc.includes('volumetric') || lowerDesc.includes('haul') || lowerDesc.includes('compactor')) {
    return 'volumetric_haul';
  }
  const distinctTypes = new Set(
    contractRules.filter((r) => r.status === 'approved').map((r) => r.rule_type)
  );
  if (distinctTypes.size === 1) return [...distinctTypes][0]!;
  return null;
}

async function loadJobCheckpoints(
  client: Base44ClientLike,
  orgId: string,
  jobVwId: string
): Promise<Map<string, Record<string, unknown>>> {
  const rows = await client.asServiceRole.entities.JobCheckpoint.filter({
    org_id: orgId,
    job_id: jobVwId,
  });
  const map = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    if (r.stage && r.state && typeof r.state === 'object') {
      map.set(String(r.stage), r.state as Record<string, unknown>);
    }
  }
  return map;
}

async function saveJobCheckpointAndVerifyLease(
  client: Base44ClientLike,
  params: {
    readonly jobRecordId: string;
    readonly jobVwId: string;
    readonly orgId: string;
    readonly leaseToken: string;
    readonly stage: string;
    readonly state: Record<string, unknown>;
    readonly nextStatus?: 'running' | 'completed' | 'needs_review';
  }
): Promise<void> {
  const serialized = JSON.stringify(params.state);
  const digest = await sha256HexAsync(new TextEncoder().encode(serialized));

  const existing = await client.asServiceRole.entities.JobCheckpoint.filter({
    org_id: params.orgId,
    job_id: params.jobVwId,
    stage: params.stage,
  });
  if (existing[0]) {
    await client.asServiceRole.entities.JobCheckpoint.update(existing[0].id, {
      output_digest: digest,
      state: params.state,
    });
  } else {
    await client.asServiceRole.entities.JobCheckpoint.create({
      vw_id: newUuid(),
      org_id: params.orgId,
      job_id: params.jobVwId,
      stage: params.stage,
      output_digest: digest,
      state: params.state,
      created_at: nowIso(),
    });
  }

  const nextStatus = params.nextStatus ?? 'running';
  const upd = await client.asServiceRole.entities.ProcessingJob.updateMany(
    {
      id: params.jobRecordId,
      lease_token: params.leaseToken,
      status: 'running',
    },
    {
      $set: {
        status: nextStatus,
        stage: params.stage,
        updated_at: nowIso(),
      },
    }
  );
  if (!upd || upd.updated !== 1) {
    throw new VeriWasteError(
      'VW_LEASE_EXPIRED',
      `Stale lease detected before commit for job "${params.jobVwId}"`
    );
  }
}

// ---------------------------------------------------------------------------
// Stage 2 shared line evaluation & persistence
// ---------------------------------------------------------------------------
async function evaluateAndPersistAuditLines(params: {
  readonly client: Base44ClientLike;
  readonly orgId: string;
  readonly siteId: string;
  readonly auditId: string;
  readonly auditRecordId: string;
  readonly revisionId: string;
  readonly revisionRecordId: string;
  readonly extractedPayload: ExtractedInvoicePayload;
  readonly extractedCustomerClass: CustomerClass | null;
  readonly needsManualReview: boolean;
  readonly injectionDetected: boolean;
  readonly vendorMutationBlocked: boolean;
  readonly vendorMutationReasons: readonly string[];
  readonly pinnedContractRuleIds?: readonly string[] | null;
  readonly pinnedTariffSnapshotIds?: readonly string[] | null;
}): Promise<{
  evalStatus: string;
  evalResult: EvaluateInvoiceFromRulesResult;
  totalExpectedMinor: number | null;
  validatedCount: number;
  unbackedFindingDetected: boolean;
  conflictCount: number;
}> {
  const { client, orgId, siteId, auditId, revisionId, extractedPayload } = params;

  const siteRow = await findOneByVwId(client.asServiceRole.entities.Site, siteId, orgId);
  if (!siteRow) throw new VeriWasteError('VW_NOT_FOUND', `Site "${siteId}" not found`);
  const site = mapSiteDto(siteRow);

  const allOrgRules = await client.asServiceRole.entities.ContractRule.filter({ org_id: orgId });
  let rawContractRules: ContractRule[];
  if (Array.isArray(params.pinnedContractRuleIds)) {
    const pinSet = new Set(params.pinnedContractRuleIds);
    rawContractRules = allOrgRules
      .filter((r) => pinSet.has(toDtoId(r)) && ['approved', 'superseded'].includes(String(r.status)))
      .map((r) => mapContractRuleDto(r, { treatSupersededAsApproved: true }));
  } else {
    rawContractRules = allOrgRules
      .filter((r) => {
        if (String(r.status) !== 'approved') return false;
        const rSite = r.site_id ? String(r.site_id) : null;
        if (rSite === siteId) return true;
        if (rSite !== null) return false;
        const rAcct = r.vendor_account_number ? String(r.vendor_account_number).trim().toLowerCase() : null;
        return !rAcct || rAcct === site.vendor_account_number.trim().toLowerCase();
      })
      .map((r) => mapContractRuleDto(r));
  }

  const allTariffs = await client.asServiceRole.entities.MunicipalTariffSnapshot.list('effective_from', 500);
  let tariffs: MunicipalTariffSnapshot[];
  if (Array.isArray(params.pinnedTariffSnapshotIds)) {
    const pinSet = new Set(params.pinnedTariffSnapshotIds);
    tariffs = allTariffs
      .filter((r) => pinSet.has(toDtoId(r)) && ['approved', 'superseded'].includes(String(r.status)))
      .map((r) => mapTariffSnapshotDto(r, { treatSupersededAsApproved: true }))
      .sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  } else {
    tariffs = allTariffs
      .filter(
        (r) =>
          String(r.status) === 'approved' && (!r.org_id || String(r.org_id) === orgId)
      )
      .map((r) => mapTariffSnapshotDto(r))
      .sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  }

  const conflictCheck = detectContractTariffConflicts(rawContractRules, tariffs);
  const contractRules = conflictCheck.updated_contract_rules;

  const [evRows, photoRows, ticketRows] = await Promise.all([
    client.asServiceRole.entities.ServiceEvent.filter({ org_id: orgId, site_id: siteId }),
    client.asServiceRole.entities.BinPhotoEvidence.filter({ org_id: orgId, site_id: siteId }),
    client.asServiceRole.entities.WeightTicket.filter({ org_id: orgId, site_id: siteId }),
  ]);

  const serviceEvents: ServiceEvent[] = evRows.map((r) => ({
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    bin_id: String(r.bin_id),
    stream: r.stream as ServiceEvent['stream'],
    scheduled_start: toIsoTs(r.scheduled_start),
    scheduled_end: toIsoTs(r.scheduled_end),
    service_date: toCivilDate(r.service_date),
    status: r.status as ServiceEvent['status'],
  }));

  const photos: BinPhotoEvidence[] = photoRows.map((r) => ({
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    bin_id: String(r.bin_id),
    stream: r.stream as BinPhotoEvidence['stream'],
    captured_at_utc: toIsoTs(r.captured_at_utc),
    captured_local_date: toCivilDate(r.captured_local_date),
    phase: r.phase as BinPhotoEvidence['phase'],
    object_id: String(r.object_id),
    sanitized_object_id: r.sanitized_object_id ? String(r.sanitized_object_id) : null,
    image_sha256: String(r.image_sha256),
    quality_status: r.quality_status as BinPhotoEvidence['quality_status'],
    fill_band: (r.fill_band ?? null) as BinPhotoEvidence['fill_band'],
    proposed_labels: Array.isArray(r.proposed_labels) ? (r.proposed_labels as BinPhotoEvidence['proposed_labels']) : [],
    confirmed_labels: Array.isArray(r.confirmed_labels) ? (r.confirmed_labels as BinPhotoEvidence['confirmed_labels']) : null,
    confirmation_status: r.confirmation_status as BinPhotoEvidence['confirmation_status'],
    abstention_reason: r.abstention_reason ? String(r.abstention_reason) : null,
    expected_version: toNum(r.expected_version, 1),
    confirmed_by: r.confirmed_by ? String(r.confirmed_by) : null,
    confirmed_at: r.confirmed_at ? toIsoTs(r.confirmed_at) : null,
    created_at: toIsoTs(r.created_at ?? r.created_date),
  }));

  const weightTickets: WeightTicket[] = ticketRows.map((r) => ({
    id: toDtoId(r),
    org_id: String(r.org_id),
    site_id: String(r.site_id),
    ticket_number: String(r.ticket_number),
    hauler_name: String(r.hauler_name),
    material_code: String(r.material_code),
    stream: r.stream as WeightTicket['stream'],
    raw_weight: toNum(r.raw_weight, 0),
    raw_unit: r.raw_unit as WeightTicket['raw_unit'],
    normalized_kg: toNum(r.normalized_kg, 0),
    destination_facility: String(r.destination_facility ?? ''),
    destination_verified: Boolean(r.destination_verified),
    allocation_method: r.allocation_method as WeightTicket['allocation_method'],
    transfer_date: toCivilDate(r.transfer_date),
    manifest_ref: r.manifest_ref ? String(r.manifest_ref) : null,
    object_id: r.object_id ? String(r.object_id) : null,
    dedupe_fingerprint: String(r.dedupe_fingerprint ?? ''),
    created_at: toIsoTs(r.created_at ?? r.created_date),
  }));

  const weeklyCy = computeWeeklyCy(site.bins_config, true);
  const periodStart = extractedPayload.billing_period_start.value ?? site.effective_from;
  const periodEnd =
    extractedPayload.billing_period_end.value ??
    extractedPayload.invoice_issue_date.value ??
    periodStart;
  const asOfDate = extractedPayload.invoice_issue_date.value ?? periodEnd;

  const siteTarget: SiteIdentityTarget = {
    id: site.id,
    vendor_name: site.vendor_name,
    vendor_account_number: site.vendor_account_number,
    customer_class: site.customer_class,
    timezone: site.timezone ?? 'America/Los_Angeles',
  };

  const detectedCustomerClass =
    params.extractedCustomerClass ??
    extractCustomerClassFromSegments(extractedPayload.segments ?? []);

  const extractedIdentity = {
    site_id: siteId,
    vendor_name: extractedPayload.vendor_name.value,
    vendor_account_number: extractedPayload.vendor_account_number.value,
    customer_class: detectedCustomerClass,
  };

  const matchSignalMap = new Map<string, ReturnType<typeof evaluateThreeWayMatch>>();
  const lineInputsForDomain: Array<{
    readonly line_id: string;
    readonly line_number: number;
    readonly service_date: string | null;
    readonly stream: ExtractedInvoiceLine['stream']['value'] & string;
    readonly description: string;
    readonly unit: string | null;
    readonly original_unit: string | null;
    readonly billed_minor: number;
    readonly rule_type: string | null;
    readonly service_facts: LineServiceFactsInput;
    readonly evidence_corroborated: boolean;
    readonly declared_expected_minor_note?: string | number | null;
    readonly metadata: Record<string, unknown>;
  }> = [];

  for (const extLine of extractedPayload.lines) {
    const lineId = newUuid();
    const billedMinor = extLine.billed_minor.value ?? 0;
    const meta = (extLine.metadata ?? {}) as Record<string, unknown>;
    const serviceDate = extLine.service_date.value;
    const desc = extLine.description.value ?? `Line ${extLine.line_number}`;
    const stream = extLine.stream.value ?? 'unknown';
    const inferredRuleType = inferRuleTypeForLine(extLine, contractRules);

    const previewSel = selectEffectiveRuleForLine({
      service_date: serviceDate,
      site_timezone: siteTarget.timezone,
      billing_period_start: periodStart,
      billing_period_end: periodEnd,
      rule_type: inferredRuleType ?? undefined,
      site_id: site.id,
      vendor_account_number: site.vendor_account_number,
      customer_class: site.customer_class,
      contract_rules: contractRules,
      tariff_snapshots: tariffs,
    });

    const requiresPhysicalEvidence =
      Boolean(meta.requires_physical_evidence) ||
      ['access_gate', 'excess_cardboard', 'contamination'].includes(
        inferredRuleType ?? previewSel.contract_rule?.rule_type ?? ''
      );

    const matchSignal = evaluateThreeWayMatch({
      site_id: siteId,
      site_timezone: siteTarget.timezone,
      line: {
        id: lineId,
        service_date: serviceDate,
        stream,
        bin_id: typeof meta.bin_id === 'string' ? meta.bin_id : null,
        requires_physical_evidence: requiresPhysicalEvidence,
      },
      contract_rule: previewSel.contract_rule ?? contractRules[0] ?? null,
      service_events: serviceEvents,
      photo_evidences: photos,
      weight_tickets: weightTickets,
    });
    matchSignalMap.set(lineId, matchSignal);

    const evidenceCorroborated =
      !requiresPhysicalEvidence ||
      matchSignal.match_status === 'MATCHED' ||
      matchSignal.match_status === 'NOT_REQUIRED';

    const matchedBin =
      typeof meta.bin_id === 'string'
        ? site.bins_config.find((b) => b.bin_id === meta.bin_id)
        : site.bins_config.find((b) => b.stream === stream) ?? site.bins_config[0];

    const serviceFacts: LineServiceFactsInput = {
      weekly_cy_result: weeklyCy.abstained ? null : weeklyCy,
      recycling_cy_week: !weeklyCy.abstained
        ? weeklyCy.by_stream.recycling
        : typeof meta.recycling_cy_week === 'number'
          ? meta.recycling_cy_week
          : null,
      compost_cy_week: !weeklyCy.abstained
        ? weeklyCy.by_stream.compost
        : typeof meta.compost_cy_week === 'number'
          ? meta.compost_cy_week
          : null,
      trash_cy_week: !weeklyCy.abstained
        ? weeklyCy.by_stream.trash
        : typeof meta.trash_cy_week === 'number'
          ? meta.trash_cy_week
          : null,
      quantity: extLine.quantity.value,
      quantity_status: extLine.quantity.status,
      pickup_count: extLine.quantity.value,
      pickup_count_status: extLine.quantity.status,
      elevation_ft:
        typeof meta.elevation_ft === 'number' ? meta.elevation_ft : matchedBin?.elevation_ft ?? null,
      location_type:
        meta.location_type === 'interior' || meta.location_type === 'exterior'
          ? meta.location_type
          : matchedBin?.location_type ?? null,
      distance_ft:
        typeof meta.distance_ft === 'number' ? meta.distance_ft : matchedBin?.distance_ft ?? null,
      gate_id: typeof meta.gate_id === 'string' ? meta.gate_id : matchedBin?.gate_id ?? null,
      bin_id: typeof meta.bin_id === 'string' ? meta.bin_id : matchedBin?.bin_id ?? null,
      use_count: typeof meta.use_count === 'number' ? meta.use_count : null,
      shared_gate_bin_count: matchedBin?.shared_gate_bin_count ?? null,
      physical_proof_verified: requiresPhysicalEvidence ? matchSignal.match_status === 'MATCHED' : true,
      placed_outside_bin: Boolean(meta.placed_outside_bin),
      documented_cubic_ft:
        typeof meta.documented_cubic_ft === 'number' ? meta.documented_cubic_ft : null,
      billing_basis:
        meta.billing_basis === 'exact_prorate' || meta.billing_basis === 'ceil_8cuft'
          ? meta.billing_basis
          : site.service_config.excess_cardboard_basis,
    };

    const originalUnit = extLine.unit.value;
    const ruleUnit = previewSel.contract_rule?.unit ?? null;
    const isCompositeVolumetricOnPercentageRule =
      (inferredRuleType === 'diversion_discount' ||
        inferredRuleType === 'elevation_surcharge' ||
        inferredRuleType === 'distance_surcharge') &&
      originalUnit !== null &&
      /cy/i.test(originalUnit) &&
      ruleUnit !== null &&
      ['ratio', 'pct', '%', 'ft'].includes(ruleUnit.toLowerCase());

    lineInputsForDomain.push({
      line_id: lineId,
      line_number: extLine.line_number,
      service_date: serviceDate,
      stream,
      description: desc,
      unit: isCompositeVolumetricOnPercentageRule ? null : originalUnit,
      original_unit: originalUnit,
      billed_minor: billedMinor,
      rule_type: inferredRuleType,
      service_facts: serviceFacts,
      evidence_corroborated: evidenceCorroborated,
      declared_expected_minor_note:
        (meta.declared_expected_minor_note as string | number | undefined) ?? null,
      metadata: meta,
    });
  }

  const lineBilledSum = lineInputsForDomain.reduce((acc, l) => acc + l.billed_minor, 0);
  const evalResult = evaluateInvoiceFromRules({
    site: siteTarget,
    extracted_identity: extractedIdentity,
    billing_period_start: periodStart,
    billing_period_end: periodEnd,
    as_of_date: asOfDate,
    credit_window_days: site.service_config.credit_window_days ?? 30,
    balance_bridge: {
      prior_balance_minor: extractedPayload.prior_balance_minor.value ?? 0,
      current_charges_minor: extractedPayload.current_charges_minor.value ?? lineBilledSum,
      taxes_minor: extractedPayload.taxes_minor.value ?? 0,
      discounts_minor: extractedPayload.discounts_minor.value ?? 0,
      payments_minor: extractedPayload.payments_minor.value ?? 0,
      credits_minor: extractedPayload.credits_minor.value ?? 0,
      adjustments_minor: extractedPayload.adjustments_minor.value ?? 0,
      total_due_minor: extractedPayload.total_due_minor.value ?? lineBilledSum,
      line_billed_sum_minor: lineBilledSum,
    },
    contract_rules: contractRules,
    tariff_snapshots: tariffs,
    vendor_mutation: params.vendorMutationBlocked
      ? {
          mutated: true,
          blocked: true,
          changed_fields: [...params.vendorMutationReasons],
          reason_codes: [...params.vendorMutationReasons],
        }
      : null,
    lines: lineInputsForDomain.map((l) => ({
      line_id: l.line_id,
      line_number: l.line_number,
      service_date: l.service_date,
      stream: l.stream,
      description: l.description,
      unit: l.unit,
      billed_minor: l.billed_minor,
      rule_type: l.rule_type,
      service_facts: l.service_facts,
      evidence_corroborated: l.evidence_corroborated,
      declared_expected_minor_note: l.declared_expected_minor_note,
      metadata: l.metadata,
    })),
  });

  const isolatedAuditLines = conflictCheck.has_conflicts
    ? applyConflictIsolationToLines(
        evalResult.line_evaluations.map((le) => le.audit_line_input),
        conflictCheck
      )
    : evalResult.line_evaluations.map((le) => le.audit_line_input);

  const hasIsolatedConflict = isolatedAuditLines.some((l) => l.force_in_review);

  let evalStatus: string =
    params.injectionDetected || params.vendorMutationBlocked
      ? 'blocked'
      : params.needsManualReview || hasIsolatedConflict || extractedPayload.lines.length === 0
        ? 'in_review'
        : evalResult.status;

  let validatedCount = 0;
  let unbackedFindingDetected = false;

  // Clear existing lines/findings/links for this revision before persisting
  const [oldFindings, oldLines, oldLinks] = await Promise.all([
    client.asServiceRole.entities.Finding.filter({ org_id: orgId, revision_id: revisionId }),
    client.asServiceRole.entities.InvoiceLine.filter({ org_id: orgId, revision_id: revisionId }),
    client.asServiceRole.entities.EvidenceLink.filter({ org_id: orgId, audit_id: auditId }),
  ]);
  for (const r of oldFindings) {
    if (client.asServiceRole.entities.Finding.delete) {
      await client.asServiceRole.entities.Finding.delete(r.id);
    }
  }
  for (const r of oldLines) {
    if (client.asServiceRole.entities.InvoiceLine.delete) {
      await client.asServiceRole.entities.InvoiceLine.delete(r.id);
    }
  }
  for (const r of oldLinks) {
    if (client.asServiceRole.entities.EvidenceLink.delete) {
      await client.asServiceRole.entities.EvidenceLink.delete(r.id);
    }
  }

  for (let i = 0; i < evalResult.line_evaluations.length; i += 1) {
    const typedEval: EvaluatedTypedLineResult = evalResult.line_evaluations[i]!;
    const evLine = evalResult.evaluated_lines[i]!;
    const isolatedInp = isolatedAuditLines[i]!;
    const matchSignal = matchSignalMap.get(typedEval.line_id)!;
    const domainInput = lineInputsForDomain[i]!;

    const lineAbstained = evLine.abstained || Boolean(isolatedInp.force_in_review);
    const lineAbstentionReason =
      evLine.abstention_reason ??
      (isolatedInp.force_in_review ? isolatedInp.abstention_reason ?? null : null);
    const effectiveExpectedMinor = lineAbstained ? null : evLine.expected_minor;
    const effectiveDeltaMinor = lineAbstained ? null : evLine.delta_minor;

    const stepsWithMeta = [
      ...typedEval.calculation_steps,
      {
        step_index: 999,
        label: '__line_meta__',
        formula: typedEval.formula_text,
        inputs: {
          is_proxy_rate: evLine.is_proxy_rate,
          abstained: lineAbstained,
          abstention_reason: lineAbstentionReason,
          rule_source_type: typedEval.rule_source_type,
          contract_rule_id: typedEval.contract_rule_id,
        },
        output_value: effectiveExpectedMinor,
      },
    ];

    await client.asServiceRole.entities.InvoiceLine.create(
      omitNullish({
        vw_id: typedEval.line_id,
        org_id: orgId,
        audit_id: auditId,
        revision_id: revisionId,
        line_number: typedEval.line_number,
        service_date: typedEval.service_date,
        stream: domainInput.stream,
        description: domainInput.description,
        quantity: typedEval.audit_line_input.quantity,
        unit: domainInput.original_unit ?? typedEval.audit_line_input.unit,
        billed_minor: evLine.billed_minor,
        expected_minor: effectiveExpectedMinor,
        delta_minor: effectiveDeltaMinor,
        currency: 'USD',
        rule_id: typedEval.rule_id,
        rule_version: typedEval.rule_version,
        applied_base_minor: typedEval.applied_base_minor,
        calculation_steps: stepsWithMeta,
        citations: typedEval.citations,
        evidence_status: matchSignal.match_status,
        priority_score: evLine.priority_score,
        approval_required: !lineAbstained && evLine.finding_status === 'validated',
        eligibility_deadline: evLine.eligibility_deadline,
        deadline_status: evLine.deadline_status,
        is_proxy_rate: evLine.is_proxy_rate,
        abstained: lineAbstained,
        abstention_reason: lineAbstentionReason,
        notification_date: typedEval.audit_line_input.notification_date ?? null,
        rule_source_type: typedEval.rule_source_type,
        contract_rule_id: typedEval.contract_rule_id,
        created_at: nowIso(),
      })
    );

    await client.asServiceRole.entities.EvidenceLink.create(
      omitNullish({
        vw_id: newUuid(),
        org_id: orgId,
        site_id: siteId,
        audit_id: auditId,
        line_id: typedEval.line_id,
        service_event_id: matchSignal.service_event_id,
        photo_evidence_id: matchSignal.photo_evidence_ids[0] ?? null,
        weight_ticket_id: matchSignal.weight_ticket_ids[0] ?? null,
        match_status:
          matchSignal.match_status === 'NOT_REQUIRED' ? 'MATCHED' : matchSignal.match_status,
        confidence: matchSignal.confidence,
        candidate_ids: matchSignal.candidate_ids,
        created_at: nowIso(),
      })
    );

    if ((evLine.finding_status && (effectiveDeltaMinor ?? 0) !== 0) || lineAbstained) {
      const possibleMinor =
        evalResult.site_account_mismatch || lineAbstained
          ? 0
          : Math.max(0, effectiveDeltaMinor ?? 0);
      let findingStatus =
        params.injectionDetected ||
        params.vendorMutationBlocked ||
        evalResult.site_account_mismatch ||
        lineAbstained
          ? 'abstained'
          : evLine.finding_status ?? 'possible';

      if (findingStatus === 'validated') {
        const hasProvenance =
          Boolean(typedEval.rule_source_type) &&
          typedEval.citations.length > 0 &&
          effectiveExpectedMinor !== null &&
          typedEval.evidence_corroborated;
        if (!hasProvenance) {
          unbackedFindingDetected = true;
          findingStatus = 'abstained';
        }
      }

      const validatedMinor = findingStatus === 'validated' ? possibleMinor : 0;
      if (findingStatus === 'validated') validatedCount += 1;

      await client.asServiceRole.entities.Finding.create(
        omitNullish({
          vw_id: newUuid(),
          org_id: orgId,
          audit_id: auditId,
          revision_id: revisionId,
          line_id: typedEval.line_id,
          finding_code: evLine.finding_code ?? typedEval.finding_code ?? 'LINE_VARIANCE',
          category: typedEval.category,
          severity: possibleMinor >= 5000 ? 'high' : 'medium',
          possible_minor: possibleMinor,
          validated_minor: validatedMinor,
          status: findingStatus,
          summary: lineAbstained
            ? `Abstained (${lineAbstentionReason ?? 'INSUFFICIENT_MONETARY_SOURCE_OR_FACTS'})`
            : `${domainInput.description}: billed $${(evLine.billed_minor / 100).toFixed(2)}, expected $${((effectiveExpectedMinor ?? 0) / 100).toFixed(2)}`,
          formula_text: typedEval.formula_text,
          citations: typedEval.citations,
          evidence_status: matchSignal.match_status,
          is_proxy_rate: evLine.is_proxy_rate,
          created_at: nowIso(),
        })
      );
    }
  }

  if (unbackedFindingDetected && evalStatus === 'ready') {
    evalStatus = 'in_review';
  }

  const totalExpectedMinor =
    hasIsolatedConflict || evalResult.site_account_mismatch
      ? null
      : evalResult.total_expected_minor;
  const totalDeltaMinor =
    hasIsolatedConflict || evalResult.site_account_mismatch
      ? null
      : evalResult.total_delta_minor;

  await client.asServiceRole.entities.InvoiceRevision.update(params.revisionRecordId, {
    manifest: evalResult.manifest,
  });

  const auditUpdateSet: Record<string, unknown> = {
    total_billed_minor: evalResult.total_billed_minor,
    status: evalStatus,
    calculation_manifest: evalResult.manifest,
    updated_at: nowIso(),
  };
  const auditUnset: Record<string, unknown> = {};
  if (totalExpectedMinor !== null) auditUpdateSet.total_expected_minor = totalExpectedMinor;
  else auditUnset.total_expected_minor = '';
  if (totalDeltaMinor !== null) auditUpdateSet.total_delta_minor = totalDeltaMinor;
  else auditUnset.total_delta_minor = '';

  await client.asServiceRole.entities.InvoiceAudit.updateMany(
    { id: params.auditRecordId },
    {
      $set: auditUpdateSet,
      ...(Object.keys(auditUnset).length > 0 ? { $unset: auditUnset } : {}),
    }
  );

  return {
    evalStatus,
    evalResult,
    totalExpectedMinor,
    validatedCount,
    unbackedFindingDetected,
    conflictCount: conflictCheck.conflicts.length,
  };
}

// ---------------------------------------------------------------------------
// ProcessingJob Executors (called by vw-audits inline & vw-worker-dispatch)
// ---------------------------------------------------------------------------

export async function runClaimedAuditInvoiceJob(
  client: Base44ClientLike,
  jobRow: Record<string, unknown> & { id: string },
  leaseToken: string
): Promise<void> {
  const jobVwId = toDtoId(jobRow);
  const orgId = String(jobRow.org_id);
  const actorRole = String(jobRow.actor_role ?? 'worker_system');
  const payload = (jobRow.payload as Record<string, unknown>) ?? {};

  const initialAuditId = String(payload.audit_id ?? jobRow.aggregate_id ?? '');
  const initialRevisionId = String(payload.revision_id ?? '');
  const objectId = String(payload.object_id ?? '');
  const siteId = String(payload.site_id ?? jobRow.site_id ?? '');
  const traceId = String(payload.trace_id ?? newUuid());
  const runId = String(payload.run_id ?? newUuid());

  if (!initialAuditId || !objectId || !siteId) {
    throw new VeriWasteError('VW_VALIDATION_ERROR', `Invalid audit job payload on job ${jobVwId}`);
  }

  const checkpoints = await loadJobCheckpoints(client, orgId, jobVwId);

  let activeAuditId = initialAuditId;
  let activeRevisionId = initialRevisionId;
  let activeAuditRecordId = '';
  let activeRevisionRecordId = '';
  let extractedPayload: ExtractedInvoicePayload;
  let extractedCustomerClass: CustomerClass | null = null;
  let injectionDetected = false;
  let injectionReasons: string[] = [];
  let needsManualReview = false;
  let reviewReasons: string[] = [];
  let vendorMutationBlocked = false;
  let vendorMutationReasons: string[] = [];
  let siteAccountMismatch = false;

  if (checkpoints.has('extract')) {
    const cp = checkpoints.get('extract')!;
    activeAuditId = String(cp.audit_id ?? initialAuditId);
    activeRevisionId = String(cp.revision_id ?? initialRevisionId);
    extractedPayload = cp.extracted_payload as ExtractedInvoicePayload;
    extractedCustomerClass = (cp.extracted_customer_class as CustomerClass | null) ?? null;
    injectionDetected = Boolean(cp.injection_detected);
    injectionReasons = Array.isArray(cp.injection_reasons) ? cp.injection_reasons.map(String) : [];
    needsManualReview = Boolean(cp.needs_manual_review);
    reviewReasons = Array.isArray(cp.review_reasons) ? cp.review_reasons.map(String) : [];
    vendorMutationBlocked = Boolean(cp.vendor_mutation_blocked);
    vendorMutationReasons = Array.isArray(cp.vendor_mutation_reasons)
      ? cp.vendor_mutation_reasons.map(String)
      : [];
    siteAccountMismatch = Boolean(cp.site_account_mismatch);

    const aRow = await findOneByVwId(client.asServiceRole.entities.InvoiceAudit, activeAuditId, orgId);
    const rRow = await findOneByVwId(client.asServiceRole.entities.InvoiceRevision, activeRevisionId, orgId);
    if (!aRow || !rRow) {
      throw new VeriWasteError('VW_NOT_FOUND', 'Audit or revision missing after extract checkpoint');
    }
    activeAuditRecordId = aRow.id;
    activeRevisionRecordId = rRow.id;
  } else {
    assertOperationalToolAllowed('Extractor', 'pdf.extract_segments');
    assertOperationalToolAllowed('Extractor', 'pdf.sanitize_injection');

    const objRow = await findOneByVwId(client.asServiceRole.entities.StoredObject, objectId, orgId);
    if (!objRow || !objRow.file_uri) {
      throw new VeriWasteError('VW_NOT_FOUND', `Stored object ${objectId} or file_uri not found`);
    }

    const pdfBytes = await fetchPrivateObjectBytes(client, String(objRow.file_uri));
    const startMs = Date.now();
    const ext = await extractInvoiceDeterministically(pdfBytes, {
      replayMode: true,
      runProfile: 'synthetic_local',
    });
    const extractLatencyMs = Math.max(0, Date.now() - startMs);

    extractedPayload = ext.payload;
    extractedCustomerClass = ext.extracted_customer_class;
    injectionDetected = ext.injection_scan.detected;
    injectionReasons = [...ext.injection_scan.reason_codes];
    needsManualReview = ext.needs_manual_review;
    reviewReasons = [...ext.review_reasons];

    const siteRow = await findOneByVwId(client.asServiceRole.entities.Site, siteId, orgId);
    const site = siteRow ? mapSiteDto(siteRow) : null;

    const extractedVendorName = extractedPayload.vendor_name.value;
    const extractedVendorAccount = extractedPayload.vendor_account_number.value;
    const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

    if (site) {
      const accountConflicts =
        Boolean(extractedVendorAccount) &&
        norm(extractedVendorAccount!) !== norm(site.vendor_account_number);
      const vendorConflicts =
        Boolean(extractedVendorName) && norm(extractedVendorName!) !== norm(site.vendor_name);
      const classConflicts =
        Boolean(extractedCustomerClass) && extractedCustomerClass !== site.customer_class;
      siteAccountMismatch = accountConflicts || vendorConflicts || classConflicts;
    }

    const vendorName = extractedVendorName ?? site?.vendor_name ?? null;
    const vendorAccount = extractedVendorAccount ?? site?.vendor_account_number ?? null;
    const invoiceNumber = extractedPayload.invoice_number.value ?? null;

    const lookupVendorName = site?.vendor_name ?? vendorName;
    const lookupVendorAccount = site?.vendor_account_number ?? vendorAccount;
    if (lookupVendorName && lookupVendorAccount) {
      const vmRows = await client.asServiceRole.entities.VendorMaster.filter({
        org_id: orgId,
        vendor_name: lookupVendorName,
        vendor_account_number: lookupVendorAccount,
      });
      if (vmRows[0]) {
        const vm = mapVendorMasterDto(vmRows[0]);
        const mut = detectVendorMasterMutation(extractedPayload, vm);
        vendorMutationBlocked = mut.blocked || vm.status === 'frozen';
        vendorMutationReasons = [...mut.reason_codes];
        if (vm.status === 'frozen') vendorMutationReasons.push('VENDOR_MASTER_FROZEN');
      }
    }

    const initialAuditRow = await findOneByVwId(
      client.asServiceRole.entities.InvoiceAudit,
      initialAuditId,
      orgId
    );
    const initialRevRow = await findOneByVwId(
      client.asServiceRole.entities.InvoiceRevision,
      initialRevisionId,
      orgId
    );
    if (!initialAuditRow || !initialRevRow) {
      throw new VeriWasteError('VW_NOT_FOUND', `Initial audit "${initialAuditId}" not found`);
    }

    // E07 revision+1 linking on same org + site + vendor + account + invoice_number
    let linkedParent: (Record<string, unknown> & { id: string }) | null = null;
    if (!siteAccountMismatch && vendorName && vendorAccount && invoiceNumber) {
      const candidates = await client.asServiceRole.entities.InvoiceAudit.filter({
        org_id: orgId,
        site_id: siteId,
        vendor_name: vendorName,
        vendor_account_number: vendorAccount,
        invoice_number: invoiceNumber,
      });
      linkedParent = candidates.find((c) => toDtoId(c) !== initialAuditId) ?? null;
    }

    if (linkedParent) {
      const parentId = toDtoId(linkedParent);
      const nextRev = toNum(linkedParent.latest_revision, 1) + 1;
      const newRevId = newUuid();
      const newRevRow = await client.asServiceRole.entities.InvoiceRevision.create(
        omitNullish({
          vw_id: newRevId,
          org_id: orgId,
          audit_id: parentId,
          revision_number: nextRev,
          object_id: objectId,
          object_sha256: String(objRow.sha256),
          prior_balance_minor: extractedPayload.prior_balance_minor.value,
          current_charges_minor: extractedPayload.current_charges_minor.value,
          taxes_minor: extractedPayload.taxes_minor.value,
          discounts_minor: extractedPayload.discounts_minor.value,
          payments_minor: extractedPayload.payments_minor.value,
          credits_minor: extractedPayload.credits_minor.value,
          adjustments_minor: extractedPayload.adjustments_minor.value,
          total_due_minor: extractedPayload.total_due_minor.value,
          extracted_payload: extractedPayload,
          created_at: nowIso(),
        })
      );

      await client.asServiceRole.entities.InvoiceAudit.update(
        linkedParent.id,
        omitNullish({
          latest_revision: nextRev,
          active_run_id: runId,
          billing_period_start:
            extractedPayload.billing_period_start.value ??
            toNullableCivilDate(linkedParent.billing_period_start),
          billing_period_end:
            extractedPayload.billing_period_end.value ??
            toNullableCivilDate(linkedParent.billing_period_end),
          invoice_issue_date:
            extractedPayload.invoice_issue_date.value ??
            toNullableCivilDate(linkedParent.invoice_issue_date),
          status: 'extracted',
          updated_at: nowIso(),
        })
      );

      if (client.asServiceRole.entities.InvoiceRevision.delete) {
        await client.asServiceRole.entities.InvoiceRevision.delete(initialRevRow.id);
      }
      if (client.asServiceRole.entities.InvoiceAudit.delete) {
        await client.asServiceRole.entities.InvoiceAudit.delete(initialAuditRow.id);
      }

      activeAuditId = parentId;
      activeRevisionId = newRevId;
      activeAuditRecordId = linkedParent.id;
      activeRevisionRecordId = newRevRow.id;
    } else {
      await client.asServiceRole.entities.InvoiceAudit.update(
        initialAuditRow.id,
        omitNullish({
          vendor_name: vendorName,
          vendor_account_number: vendorAccount,
          invoice_number: invoiceNumber,
          billing_period_start: extractedPayload.billing_period_start.value,
          billing_period_end: extractedPayload.billing_period_end.value,
          invoice_issue_date: extractedPayload.invoice_issue_date.value,
          status: 'extracted',
          updated_at: nowIso(),
        })
      );
      await client.asServiceRole.entities.InvoiceRevision.update(
        initialRevRow.id,
        omitNullish({
          prior_balance_minor: extractedPayload.prior_balance_minor.value,
          current_charges_minor: extractedPayload.current_charges_minor.value,
          taxes_minor: extractedPayload.taxes_minor.value,
          discounts_minor: extractedPayload.discounts_minor.value,
          payments_minor: extractedPayload.payments_minor.value,
          credits_minor: extractedPayload.credits_minor.value,
          adjustments_minor: extractedPayload.adjustments_minor.value,
          total_due_minor: extractedPayload.total_due_minor.value,
          extracted_payload: extractedPayload,
        })
      );
      activeAuditRecordId = initialAuditRow.id;
      activeRevisionRecordId = initialRevRow.id;
    }

    await emitTraceSpan(client, {
      orgId,
      siteId,
      traceId,
      jobId: jobVwId,
      runId,
      actorRole,
      agentName: 'Extractor',
      toolName: 'pdf.extract_segments',
      modelId: 'deterministic',
      latencyMs: extractLatencyMs,
      decision: injectionDetected
        ? 'BLOCK'
        : needsManualReview || siteAccountMismatch
          ? 'REVIEW'
          : 'COMPLETE',
      reasonCode: injectionDetected
        ? 'VW_PROMPT_INJECTION_BLOCKED'
        : siteAccountMismatch
          ? 'SITE_OR_ACCOUNT_MISMATCH'
          : needsManualReview
            ? reviewReasons[0] ?? 'MANUAL_REVIEW_REQUIRED'
            : 'EXTRACTION_COMPLETE',
      metadata: {
        audit_id: activeAuditId,
        revision_id: activeRevisionId,
        line_count: extractedPayload.lines.length,
        injection_detected: injectionDetected,
        injection_reasons: injectionReasons,
        vendor_mutation_blocked: vendorMutationBlocked,
        site_account_mismatch: siteAccountMismatch,
      },
      isReplay: true,
    });

    await saveJobCheckpointAndVerifyLease(client, {
      jobRecordId: jobRow.id,
      jobVwId,
      orgId,
      leaseToken,
      stage: 'extract',
      state: {
        audit_id: activeAuditId,
        revision_id: activeRevisionId,
        extracted_payload: extractedPayload,
        extracted_customer_class: extractedCustomerClass,
        injection_detected: injectionDetected,
        injection_reasons: injectionReasons,
        needs_manual_review: needsManualReview,
        review_reasons: reviewReasons,
        vendor_mutation_blocked: vendorMutationBlocked,
        vendor_mutation_reasons: vendorMutationReasons,
        site_account_mismatch: siteAccountMismatch,
      },
      nextStatus: 'running',
    });
  }

  // Stage 2: Match & Calculate
  let evalStatus = 'in_review';
  let totalExpectedMinor: number | null = null;
  let validatedCount = 0;
  let unbackedFindingDetected = false;

  if (checkpoints.has('match_and_calculate')) {
    const cp = checkpoints.get('match_and_calculate')!;
    evalStatus = String(cp.status ?? 'in_review');
    totalExpectedMinor = toNullableNum(cp.total_expected_minor);
    validatedCount = toNum(cp.validated_count, 0);
    unbackedFindingDetected = Boolean(cp.unbacked_finding_detected);
    siteAccountMismatch = Boolean(cp.site_account_mismatch ?? siteAccountMismatch);
  } else {
    const pinnedContractRuleIds = Array.isArray(payload.contract_rule_ids)
      ? payload.contract_rule_ids.map(String)
      : null;
    const pinnedTariffSnapshotIds = Array.isArray(payload.tariff_snapshot_ids)
      ? payload.tariff_snapshot_ids.map(String)
      : null;

    const out = await evaluateAndPersistAuditLines({
      client,
      orgId,
      siteId,
      auditId: activeAuditId,
      auditRecordId: activeAuditRecordId,
      revisionId: activeRevisionId,
      revisionRecordId: activeRevisionRecordId,
      extractedPayload,
      extractedCustomerClass,
      needsManualReview,
      injectionDetected,
      vendorMutationBlocked,
      vendorMutationReasons,
      pinnedContractRuleIds,
      pinnedTariffSnapshotIds,
    });

    evalStatus = out.evalStatus;
    totalExpectedMinor = out.totalExpectedMinor;
    validatedCount = out.validatedCount;
    unbackedFindingDetected = out.unbackedFindingDetected;
    siteAccountMismatch = out.evalResult.site_account_mismatch || siteAccountMismatch;

    await emitTraceSpan(client, {
      orgId,
      siteId,
      traceId,
      jobId: jobVwId,
      runId,
      actorRole,
      agentName: 'Coordinator',
      toolName: 'jobs.route',
      decision:
        evalStatus === 'blocked' ? 'BLOCK' : evalStatus === 'in_review' ? 'REVIEW' : 'COMPLETE',
      reasonCode: out.evalResult.site_account_mismatch
        ? 'SITE_OR_ACCOUNT_MISMATCH'
        : `AUDIT_${evalStatus.toUpperCase()}`,
      metadata: {
        audit_id: activeAuditId,
        status: evalStatus,
        total_billed_minor: out.evalResult.total_billed_minor,
        total_expected_minor: out.totalExpectedMinor,
        total_delta_minor: out.evalResult.total_delta_minor,
        conflicts_detected: out.conflictCount,
        site_account_mismatch: out.evalResult.site_account_mismatch,
        review_reasons: out.evalResult.review_reasons,
      },
      isReplay: true,
    });

    await saveJobCheckpointAndVerifyLease(client, {
      jobRecordId: jobRow.id,
      jobVwId,
      orgId,
      leaseToken,
      stage: 'match_and_calculate',
      state: {
        audit_id: activeAuditId,
        status: evalStatus,
        total_expected_minor: out.totalExpectedMinor,
        validated_count: validatedCount,
        unbacked_finding_detected: unbackedFindingDetected,
        site_account_mismatch: siteAccountMismatch,
      },
      nextStatus: 'running',
    });
  }

  // Stage 3: Drafter + Guardian
  if (!checkpoints.has('draft_and_guardian')) {
    assertOperationalToolAllowed('Drafter', 'disputes.compute_digest');
    assertOperationalToolAllowed('Guardian', 'guardian.check_budget');

    let budgetExceeded = false;
    try {
      assertAgentBudgetWithinLimits({
        role: 'Guardian',
        taskCostUsd: 0,
        orgDailySpentUsd: 0,
      });
    } catch {
      budgetExceeded = true;
    }

    if (
      validatedCount > 0 &&
      !injectionDetected &&
      !vendorMutationBlocked &&
      !budgetExceeded &&
      !siteAccountMismatch &&
      !unbackedFindingDetected
    ) {
      const previewDigest = computePackageDigest({
        audit_id: activeAuditId,
        validated_count: validatedCount,
      });
      await emitTraceSpan(client, {
        orgId,
        siteId,
        traceId,
        jobId: jobVwId,
        runId,
        actorRole,
        agentName: 'Drafter',
        toolName: 'disputes.compute_digest',
        decision: 'COMPLETE',
        reasonCode: 'DISPUTE_CANDIDATE_PREPARED',
        metadata: {
          audit_id: activeAuditId,
          validated_findings: validatedCount,
          preview_digest: previewDigest,
        },
        isReplay: true,
      });
    }

    const guardianBlocked =
      injectionDetected || vendorMutationBlocked || budgetExceeded || unbackedFindingDetected;
    const guardianReason = injectionDetected
      ? 'VW_PROMPT_INJECTION_BLOCKED'
      : vendorMutationBlocked
        ? vendorMutationReasons[0] ?? 'VENDOR_MASTER_MUTATION_BLOCKED'
        : budgetExceeded
          ? 'VW_BUDGET_EXCEEDED'
          : unbackedFindingDetected
            ? 'GUARDIAN_UNBACKED_FINDING_OR_MISSING_PROVENANCE'
            : siteAccountMismatch
              ? 'SITE_OR_ACCOUNT_MISMATCH'
              : evalStatus === 'in_review'
                ? 'REQUIRES_HUMAN_REVIEW'
                : 'GUARDIAN_POLICY_PASS';

    await emitTraceSpan(client, {
      orgId,
      siteId,
      traceId,
      jobId: jobVwId,
      runId,
      actorRole,
      agentName: 'Guardian',
      toolName: 'guardian.check_vendor_master',
      decision: guardianBlocked ? 'BLOCK' : evalStatus === 'in_review' ? 'REVIEW' : 'PASS',
      reasonCode: guardianReason,
      metadata: {
        audit_id: activeAuditId,
        total_expected_minor: totalExpectedMinor,
        injection_detected: injectionDetected,
        vendor_mutation_blocked: vendorMutationBlocked,
        budget_exceeded: budgetExceeded,
        site_account_mismatch: siteAccountMismatch,
        unbacked_finding_detected: unbackedFindingDetected,
      },
      isReplay: true,
    });

    await saveJobCheckpointAndVerifyLease(client, {
      jobRecordId: jobRow.id,
      jobVwId,
      orgId,
      leaseToken,
      stage: 'draft_and_guardian',
      state: {
        audit_id: activeAuditId,
        guardian_decision: guardianBlocked ? 'BLOCK' : 'PASS',
        guardian_reason: guardianReason,
      },
      nextStatus: needsManualReview || evalStatus === 'in_review' ? 'needs_review' : 'completed',
    });
  }
}

export async function runClaimedRevalidateAuditJob(
  client: Base44ClientLike,
  jobRow: Record<string, unknown> & { id: string },
  leaseToken: string
): Promise<void> {
  const jobVwId = toDtoId(jobRow);
  const orgId = String(jobRow.org_id);
  const actorRole = String(jobRow.actor_role ?? 'worker_system');
  const payload = (jobRow.payload as Record<string, unknown>) ?? {};

  const auditId = String(payload.audit_id ?? jobRow.aggregate_id ?? '');
  const revalidationId = payload.revalidation_id ? String(payload.revalidation_id) : newUuid();
  const traceId = String(payload.trace_id ?? newUuid());
  const runId = String(payload.run_id ?? newUuid());

  const auditRow = await findOneByVwId(client.asServiceRole.entities.InvoiceAudit, auditId, orgId);
  if (!auditRow) throw new VeriWasteError('VW_NOT_FOUND', `Audit "${auditId}" not found`);

  const revRows = await client.asServiceRole.entities.InvoiceRevision.filter(
    { org_id: orgId, audit_id: auditId },
    '-revision_number',
    1
  );
  const revRow = revRows[0];
  if (!revRow) throw new VeriWasteError('VW_NOT_FOUND', `No revision found for audit "${auditId}"`);
  const revId = toDtoId(revRow);

  const lines = await client.asServiceRole.entities.InvoiceLine.filter({
    org_id: orgId,
    revision_id: revId,
  });
  const lacksSourceProvenance =
    lines.length === 0 ||
    lines.some((l) => !Boolean(l.abstained) && !l.rule_source_type && !l.contract_rule_id);

  const dispRows = await client.asServiceRole.entities.DisputeAction.filter({
    org_id: orgId,
    audit_id: auditId,
  });
  const immutableStatuses = new Set([
    'sent',
    'acknowledged',
    'delivery_unknown',
    'credited_partial',
    'credited_full',
  ]);
  const dispatched = dispRows.filter((d) => immutableStatuses.has(String(d.status)));

  const existingReval = await findOneByVwId(
    client.asServiceRole.entities.AuditRevalidation,
    revalidationId,
    orgId
  );

  if (dispatched.length > 0) {
    const preservedIds = dispatched.map((d) => toDtoId(d));
    const sentStatus = lacksSourceProvenance
      ? 'preserved_sent_immutable_lacks_source'
      : 'revalidated_unchanged';
    const reasonCodes = lacksSourceProvenance
      ? ['MISSING_RULE_SOURCE_TYPE', 'SENT_DISPUTE_IMMUTABLE']
      : ['SENT_DISPUTE_IMMUTABLE'];

    if (existingReval) {
      await client.asServiceRole.entities.AuditRevalidation.update(existingReval.id, {
        revalidation_status: sentStatus,
        lacks_source_provenance: lacksSourceProvenance,
        reason_codes: reasonCodes,
        preserved_dispute_ids: preservedIds,
        completed_at: nowIso(),
      });
    } else {
      await client.asServiceRole.entities.AuditRevalidation.create(
        omitNullish({
          vw_id: revalidationId,
          org_id: orgId,
          audit_id: auditId,
          prior_revision_id: revId,
          revalidation_status: sentStatus,
          lacks_source_provenance: lacksSourceProvenance,
          reason_codes: reasonCodes,
          preserved_dispute_ids: preservedIds,
          created_at: nowIso(),
          completed_at: nowIso(),
        })
      );
    }

    await client.asServiceRole.entities.InvoiceAudit.update(auditRow.id, {
      revalidation_status: lacksSourceProvenance ? 'lacks_source_provenance' : 'revalidated',
      updated_at: nowIso(),
    });

    await emitTraceSpan(client, {
      orgId,
      siteId: String(auditRow.site_id),
      traceId,
      jobId: jobVwId,
      runId,
      actorRole,
      agentName: 'Guardian',
      toolName: 'guardian.check_digest',
      decision: 'REVIEW',
      reasonCode: sentStatus.toUpperCase(),
      metadata: {
        audit_id: auditId,
        revalidation_id: revalidationId,
        revalidation_status: sentStatus,
        lacks_source_provenance: lacksSourceProvenance,
        preserved_dispute_count: preservedIds.length,
      },
      isReplay: true,
    });

    await saveJobCheckpointAndVerifyLease(client, {
      jobRecordId: jobRow.id,
      jobVwId,
      orgId,
      leaseToken,
      stage: 'revalidate_audit',
      state: { audit_id: auditId, revalidation_id: revalidationId, revalidation_status: sentStatus },
      nextStatus: 'completed',
    });
    return;
  }

  const priorExpected = toNullableNum(auditRow.total_expected_minor);
  const priorDelta = toNullableNum(auditRow.total_delta_minor);
  const pinnedContractRuleIds = Array.isArray(payload.contract_rule_ids)
    ? payload.contract_rule_ids.map(String)
    : null;
  const pinnedTariffSnapshotIds = Array.isArray(payload.tariff_snapshot_ids)
    ? payload.tariff_snapshot_ids.map(String)
    : null;

  const evalOut = await evaluateAndPersistAuditLines({
    client,
    orgId,
    siteId: String(auditRow.site_id),
    auditId,
    auditRecordId: auditRow.id,
    revisionId: revId,
    revisionRecordId: revRow.id,
    extractedPayload: revRow.extracted_payload as ExtractedInvoicePayload,
    extractedCustomerClass: null,
    needsManualReview: false,
    injectionDetected: auditRow.status === 'blocked',
    vendorMutationBlocked: auditRow.status === 'blocked',
    vendorMutationReasons: auditRow.status === 'blocked' ? ['PRIOR_AUDIT_BLOCKED'] : [],
    pinnedContractRuleIds,
    pinnedTariffSnapshotIds,
  });

  const changed =
    priorExpected !== evalOut.totalExpectedMinor ||
    priorDelta !== evalOut.evalResult.total_delta_minor ||
    String(auditRow.status) !== evalOut.evalStatus;

  if (changed) {
    for (const d of dispRows) {
      const st = String(d.status);
      if (['draft', 'ready', 'approved', 'queued'].includes(st)) {
        const dId = toDtoId(d);
        const apps = await client.asServiceRole.entities.Approval.filter({
          org_id: orgId,
          dispute_id: dId,
          status: 'active',
        });
        for (const app of apps) {
          await client.asServiceRole.entities.Approval.update(app.id, {
            status: 'revoked',
            revoked_reason: 'REVALIDATION_CHANGED_TOTALS',
          });
        }
        await client.asServiceRole.entities.DisputeAction.updateMany(
          { id: d.id, expected_version: toNum(d.expected_version, 1) },
          {
            $set: {
              status: 'needs_evidence',
              expected_version: toNum(d.expected_version, 1) + 1,
              updated_at: nowIso(),
            },
          }
        );
      }
    }
  }

  const revalidationStatus = changed ? 'revalidated_updated' : 'revalidated_unchanged';
  const stillLacksSource =
    evalOut.evalResult.line_evaluations.length === 0 ||
    evalOut.evalResult.line_evaluations.some((l) => !l.abstained && !l.rule_source_type);

  if (existingReval) {
    await client.asServiceRole.entities.AuditRevalidation.update(existingReval.id, {
      new_revision_id: revId,
      revalidation_status: revalidationStatus,
      lacks_source_provenance: stillLacksSource,
      reason_codes: changed ? ['REVALIDATED_TOTALS_OR_STATUS_UPDATED'] : ['REVALIDATED_UNCHANGED'],
      completed_at: nowIso(),
    });
  } else {
    await client.asServiceRole.entities.AuditRevalidation.create(
      omitNullish({
        vw_id: revalidationId,
        org_id: orgId,
        audit_id: auditId,
        prior_revision_id: revId,
        new_revision_id: revId,
        revalidation_status: revalidationStatus,
        lacks_source_provenance: stillLacksSource,
        reason_codes: changed ? ['REVALIDATED_TOTALS_OR_STATUS_UPDATED'] : ['REVALIDATED_UNCHANGED'],
        preserved_dispute_ids: [],
        created_at: nowIso(),
        completed_at: nowIso(),
      })
    );
  }

  await client.asServiceRole.entities.InvoiceAudit.update(auditRow.id, {
    revalidation_status: stillLacksSource ? 'lacks_source_provenance' : 'revalidated',
    updated_at: nowIso(),
  });

  await emitTraceSpan(client, {
    orgId,
    siteId: String(auditRow.site_id),
    traceId,
    jobId: jobVwId,
    runId,
    actorRole,
    agentName: 'Coordinator',
    toolName: 'jobs.route',
    decision: 'COMPLETE',
    reasonCode: revalidationStatus.toUpperCase(),
    metadata: {
      audit_id: auditId,
      revalidation_id: revalidationId,
      revalidation_status: revalidationStatus,
      total_expected_minor: evalOut.totalExpectedMinor,
    },
    isReplay: true,
  });

  await saveJobCheckpointAndVerifyLease(client, {
    jobRecordId: jobRow.id,
    jobVwId,
    orgId,
    leaseToken,
    stage: 'revalidate_audit',
    state: {
      audit_id: auditId,
      revalidation_id: revalidationId,
      revalidation_status: revalidationStatus,
    },
    nextStatus: 'completed',
  });
}

function parseWeightTicketNumbersFromText(text: string): {
  gross: number | null;
  tare: number | null;
  net: number | null;
  unit: string | null;
} {
  const grossM =
    /\bgross(?:\s*(?:wt|weight))?\s*[:=]?\s*(\d[\d,]*(?:\.\d+)?)\s*(lb|lbs|kg|kgs|ton|tons|short_ton|metric_ton)?/i.exec(
      text
    );
  const tareM =
    /\btare(?:\s*(?:wt|weight))?\s*[:=]?\s*(\d[\d,]*(?:\.\d+)?)\s*(lb|lbs|kg|kgs|ton|tons|short_ton|metric_ton)?/i.exec(
      text
    );
  const netM =
    /\bnet(?:\s*(?:wt|weight))?\s*[:=]?\s*(\d[\d,]*(?:\.\d+)?)\s*(lb|lbs|kg|kgs|ton|tons|short_ton|metric_ton)?/i.exec(
      text
    );
  const unitM = /\b(short_ton|metric_ton|lbs?|kgs?|tons?)\b/i.exec(text);
  const toN = (m: RegExpExecArray | null) => (m?.[1] ? Number(m[1].replace(/,/g, '')) : null);
  return {
    gross: toN(grossM),
    tare: toN(tareM),
    net: toN(netM),
    unit: netM?.[2] ?? grossM?.[2] ?? tareM?.[2] ?? unitM?.[1] ?? null,
  };
}

export async function runClaimedAnalyzeCaptureArtifactJob(
  client: Base44ClientLike,
  jobRow: Record<string, unknown> & { id: string },
  leaseToken: string
): Promise<void> {
  const jobVwId = toDtoId(jobRow);
  const orgId = String(jobRow.org_id);
  const actorRole = String(jobRow.actor_role ?? 'worker_system');
  const payload = (jobRow.payload as Record<string, unknown>) ?? {};

  const sessionId = payload.session_id ? String(payload.session_id) : null;
  const siteId = String(payload.site_id ?? jobRow.site_id ?? '');
  const eventId = payload.event_id ? String(payload.event_id) : null;
  const artifactId = payload.artifact_id ? String(payload.artifact_id) : null;
  const payloadObsId = payload.observation_id ? String(payload.observation_id) : null;
  const traceId = String(payload.trace_id ?? newUuid());
  const runId = String(payload.run_id ?? newUuid());

  assertOperationalToolAllowed('VisualAnalyst', 'perception.classify_artifact');
  assertOperationalToolAllowed('VisualAnalyst', 'perception.parse_scale');
  assertOperationalToolAllowed('VisualAnalyst', 'perception.reconcile_voice_doc');

  const artRow = artifactId
    ? await findOneByVwId(client.asServiceRole.entities.CaptureArtifact, artifactId, orgId)
    : null;
  const evRow = eventId
    ? await findOneByVwId(client.asServiceRole.entities.CaptureEvent, eventId, orgId)
    : null;

  let targetObs = payloadObsId
    ? await findOneByVwId(client.asServiceRole.entities.FieldObservation, payloadObsId, orgId)
    : null;
  if (!targetObs && artifactId) {
    const byArt = await client.asServiceRole.entities.FieldObservation.filter({
      org_id: orgId,
      artifact_id: artifactId,
    });
    targetObs = byArt[0] ?? null;
  }

  const siblings = sessionId
    ? (
        await client.asServiceRole.entities.FieldObservation.filter({
          org_id: orgId,
          session_id: sessionId,
        })
      ).filter((s) => !targetObs || toDtoId(s) !== toDtoId(targetObs))
    : [];

  const eventPayload = (evRow?.payload as Record<string, unknown>) ?? (payload.payload as Record<string, unknown>) ?? {};
  const rawOcrText =
    (typeof payload.ocr_text === 'string' ? payload.ocr_text : null) ??
    (typeof eventPayload.ocr_text === 'string' ? eventPayload.ocr_text : null) ??
    (typeof eventPayload.text === 'string' ? eventPayload.text : null) ??
    '';
  const rawVoiceTranscript =
    (typeof payload.voice_transcript === 'string' ? payload.voice_transcript : null) ??
    (typeof eventPayload.voice_transcript === 'string' ? eventPayload.voice_transcript : null) ??
    (typeof eventPayload.transcript === 'string' ? eventPayload.transcript : null) ??
    null;
  const textHint =
    (typeof payload.text_hint === 'string' ? payload.text_hint : null) ??
    (typeof eventPayload.text_hint === 'string' ? eventPayload.text_hint : null) ??
    null;

  const qualityMetrics = (artRow?.quality_metrics as Record<string, unknown>) ?? {};
  const qualityStatus =
    (typeof payload.quality_status === 'string'
      ? (payload.quality_status as FrameQualityStatus)
      : null) ??
    (typeof qualityMetrics.quality_status === 'string'
      ? (qualityMetrics.quality_status as FrameQualityStatus)
      : null);

  const isAudio =
    artRow?.artifact_kind === 'audio' ||
    evRow?.event_type === 'audio_recorded' ||
    Boolean(rawVoiceTranscript);

  const exactSourceRef: Record<string, unknown> = {
    session_id: sessionId,
    event_id: eventId,
    artifact_id: artifactId,
    sha256: artRow?.sha256 ?? null,
  };

  let observationType: FieldObservationType = 'manual_measurement';
  let fieldName = 'capture_observation';
  let rawValue: string | null = null;
  let rawUnit: string | null = null;
  let normalizedValue: string | null = null;
  let normalizedUnit: string | null = null;
  let weightKind: WeightKind | null = null;
  let status: FieldObservationStatus = 'needs_review';
  const proposedBySource: FieldObservationSource = isAudio ? 'audio_asr' : 'deterministic_ocr';
  let contradictionDetails: Record<string, unknown> | null = null;
  const proposedPayload: Record<string, unknown> = {
    auto_confirmed: false,
    requires_human_review: true,
  };

  if (isAudio) {
    observationType = 'voice_note';
    fieldName = 'voice_reading';
    const sibDoc = siblings.find(
      (s) =>
        (s.observation_type === 'scale_weight' || s.observation_type === 'weight_ticket') &&
        s.raw_value !== null &&
        s.raw_value !== undefined &&
        s.raw_unit &&
        Number.isFinite(Number(s.raw_value))
    );
    const docReading = sibDoc
      ? {
          value: Number(sibDoc.raw_value),
          unit: String(sibDoc.raw_unit),
          source_ref: { observation_id: toDtoId(sibDoc) },
        }
      : null;
    const recon = reconcileVoiceAndDocument({
      voice_transcript: rawVoiceTranscript ?? '',
      document_reading: docReading,
      voice_source_ref: exactSourceRef,
    });
    status = recon.status;
    rawValue = recon.voice_reading.value !== null ? String(recon.voice_reading.value) : null;
    rawUnit = recon.voice_reading.unit;
    normalizedValue = recon.voice_reading.normalized_kg_exact;
    normalizedUnit = recon.voice_reading.normalized_kg !== null ? 'kg' : null;
    contradictionDetails = recon.contradiction_details;
    proposedPayload.voice_reading = recon.voice_reading;
    proposedPayload.document_reading = recon.document_reading;
    proposedPayload.declared_destination = recon.declared_destination;
    proposedPayload.destination_status = recon.destination_status;
    proposedPayload.destination_verified = false;
  } else {
    const effectiveText = rawOcrText || textHint || '';
    const classification = classifyArtifactKind({
      mime_type: artRow?.mime_type ? String(artRow.mime_type) : null,
      ocr_text: rawOcrText,
      text_hint: textHint,
      operator_selected_kind:
        (artRow?.artifact_kind as Parameters<typeof classifyArtifactKind>[0]['operator_selected_kind']) ??
        null,
      quality_status: qualityStatus,
    });
    proposedPayload.detected_kind = classification.detected_kind;
    proposedPayload.operator_mode_mismatch = classification.operator_mode_mismatch;
    proposedPayload.classification_confidence = classification.confidence;

    if (classification.abstained || !classification.should_process) {
      observationType = 'manual_measurement';
      fieldName = 'artifact_quality';
      status = 'abstained';
      proposedPayload.abstention_reason = classification.abstention_reason;
    } else if (classification.detected_kind === 'scale_display') {
      observationType = 'scale_weight';
      fieldName = 'scale_weight';
      const parsedScale = parseScaleDisplayReading({
        text: effectiveText,
        weight_kind:
          typeof eventPayload.weight_kind === 'string'
            ? (eventPayload.weight_kind as WeightKind)
            : null,
        scale_resolution:
          typeof eventPayload.scale_resolution === 'number' ? eventPayload.scale_resolution : null,
        source_ref: exactSourceRef,
      });
      rawValue = parsedScale.raw_value;
      rawUnit = parsedScale.raw_unit;
      normalizedValue = parsedScale.normalized_kg_exact;
      normalizedUnit = parsedScale.normalized_unit;
      weightKind = parsedScale.weight_kind;
      status = parsedScale.status;
      proposedPayload.scale_reading = parsedScale;

      const sibVoice = siblings.find(
        (s) =>
          s.observation_type === 'voice_note' &&
          s.proposed_payload &&
          typeof s.proposed_payload === 'object'
      );
      const voiceTranscript =
        sibVoice?.raw_value && sibVoice?.raw_unit
          ? `${String(sibVoice.raw_value)} ${String(sibVoice.raw_unit)}`
          : null;
      if (voiceTranscript && parsedScale.numeric_value !== null && parsedScale.raw_unit !== null) {
        const voiceRecon = reconcileVoiceAndDocument({
          voice_transcript: voiceTranscript,
          document_reading: {
            value: parsedScale.numeric_value,
            unit: parsedScale.raw_unit,
            source_ref: exactSourceRef,
          },
          voice_source_ref: { observation_id: toDtoId(sibVoice!) },
        });
        if (voiceRecon.status === 'contradictory') {
          status = 'contradictory';
          contradictionDetails = voiceRecon.contradiction_details;
        }
      }
    } else if (classification.detected_kind === 'weight_ticket') {
      observationType = 'weight_ticket';
      fieldName = 'net_weight';
      const parsedNums = parseWeightTicketNumbersFromText(effectiveText);
      const gross =
        typeof eventPayload.gross_weight === 'number' ? eventPayload.gross_weight : parsedNums.gross;
      const tare =
        typeof eventPayload.tare_weight === 'number' ? eventPayload.tare_weight : parsedNums.tare;
      const net =
        typeof eventPayload.net_weight === 'number' ? eventPayload.net_weight : parsedNums.net;
      const rawUnitInput =
        typeof eventPayload.raw_unit === 'string'
          ? (eventPayload.raw_unit as WeightUnit)
          : parsedNums.unit;

      const balance = checkScaleTicketBalance({
        gross,
        tare,
        net,
        unit: rawUnitInput,
        scale_resolution:
          typeof eventPayload.scale_resolution === 'number' ? eventPayload.scale_resolution : null,
      });
      status = balance.status;
      rawValue = balance.net !== null ? String(balance.net) : null;
      rawUnit = balance.unit;
      normalizedValue = balance.net_kg_exact;
      normalizedUnit = balance.net_kg !== null ? 'kg' : null;
      weightKind = 'net';
      proposedPayload.ticket_balance = balance;
      if (!balance.valid && balance.status === 'contradictory') {
        contradictionDetails = {
          reason: balance.reason,
          formula: balance.formula,
          gross: balance.gross,
          tare: balance.tare,
          net: balance.net,
          discrepancy: balance.discrepancy,
        };
      }
    } else if (classification.detected_kind === 'container') {
      observationType = 'container_contamination';
      fieldName = 'container_observation';
      status = 'needs_review';
      proposedPayload.observed_contamination_pct = null;
      proposedPayload.measurement_source = 'unmeasured_visual_only';
      proposedPayload.note = rawOcrText || textHint || 'Visual container observation';
    } else {
      observationType = 'service_confirmation';
      fieldName = 'document_capture';
      status = 'needs_review';
      proposedPayload.note = rawOcrText || textHint || 'Capture artifact requires review';
    }
  }

  // Hard safety guard: workers may NEVER auto-confirm field_observations
  if (
    status !== 'proposed' &&
    status !== 'needs_review' &&
    status !== 'contradictory' &&
    status !== 'abstained'
  ) {
    status = 'needs_review';
  }

  const persistedObsId = targetObs ? toDtoId(targetObs) : newUuid();
  if (targetObs && !targetObs.confirmed_by) {
    const curVer = toNum(targetObs.expected_version, 1);
    await client.asServiceRole.entities.FieldObservation.updateMany(
      { id: targetObs.id, expected_version: curVer },
      {
        $set: omitNullish({
          observation_type: observationType,
          field_name: fieldName,
          raw_value: rawValue,
          raw_unit: rawUnit,
          normalized_value: normalizedValue,
          normalized_unit: normalizedUnit,
          weight_kind: weightKind,
          exact_source_ref: exactSourceRef,
          proposed_payload: proposedPayload,
          status,
          contradiction_details: contradictionDetails,
          proposed_by_source: proposedBySource,
          expected_version: curVer + 1,
          updated_at: nowIso(),
        }),
      }
    );
  } else if (!targetObs) {
    await client.asServiceRole.entities.FieldObservation.create(
      omitNullish({
        vw_id: persistedObsId,
        org_id: orgId,
        site_id: siteId,
        session_id: sessionId,
        artifact_id: artifactId,
        observation_type: observationType,
        field_name: fieldName,
        raw_value: rawValue,
        raw_unit: rawUnit,
        normalized_value: normalizedValue,
        normalized_unit: normalizedUnit,
        weight_kind: weightKind,
        exact_source_ref: exactSourceRef,
        proposed_payload: proposedPayload,
        status,
        contradiction_details: contradictionDetails,
        expected_version: 1,
        proposed_by_source: proposedBySource,
        created_at: nowIso(),
        updated_at: nowIso(),
      })
    );
  }

  await emitTraceSpan(client, {
    orgId,
    siteId,
    traceId,
    jobId: jobVwId,
    runId,
    actorRole,
    agentName: 'VisualAnalyst',
    toolName: isAudio ? 'perception.reconcile_voice_doc' : 'perception.parse_scale',
    decision: status === 'proposed' ? 'COMPLETE' : status === 'abstained' ? 'ABSTAIN' : 'REVIEW',
    reasonCode:
      status === 'contradictory'
        ? 'FIELD_OBSERVATION_CONTRADICTORY'
        : status === 'proposed'
          ? 'FIELD_OBSERVATION_PROPOSED'
          : 'FIELD_OBSERVATION_NEEDS_REVIEW',
    metadata: {
      session_id: sessionId,
      artifact_id: artifactId,
      observation_id: persistedObsId,
      observation_type: observationType,
      status,
      proposed_by_source: proposedBySource,
    },
    isReplay: true,
  });

  await saveJobCheckpointAndVerifyLease(client, {
    jobRecordId: jobRow.id,
    jobVwId,
    orgId,
    leaseToken,
    stage: 'analyze_capture_artifact',
    state: {
      session_id: sessionId,
      artifact_id: artifactId,
      observation_id: persistedObsId,
      observation_type: observationType,
      status,
    },
    nextStatus: 'completed',
  });
}

export async function claimAndExecuteJob(
  client: Base44ClientLike,
  jobRow: Record<string, unknown> & { id: string },
  leaseSeconds = 60
): Promise<boolean> {
  const leaseToken = newUuid();
  const leaseExpiresAt = new Date(Date.now() + leaseSeconds * 1000).toISOString();
  const nextAttempt = toNum(jobRow.attempt_count, 0) + 1;

  const claimed = await conditionalClaimByStatus(
    client.asServiceRole.entities.ProcessingJob,
    jobRow.id,
    ['queued'],
    {
      status: 'running',
      lease_token: leaseToken,
      lease_expires_at: leaseExpiresAt,
      attempt_count: nextAttempt,
    }
  );
  if (!claimed) {
    return false;
  }

  const jobType = String(jobRow.job_type ?? '');
  try {
    if (jobType === 'audit_invoice') {
      await runClaimedAuditInvoiceJob(client, jobRow, leaseToken);
    } else if (jobType === 'revalidate_audit') {
      await runClaimedRevalidateAuditJob(client, jobRow, leaseToken);
    } else if (jobType === 'analyze_capture_artifact') {
      await runClaimedAnalyzeCaptureArtifactJob(client, jobRow, leaseToken);
    } else {
      await saveJobCheckpointAndVerifyLease(client, {
        jobRecordId: jobRow.id,
        jobVwId: toDtoId(jobRow),
        orgId: String(jobRow.org_id),
        leaseToken,
        stage: 'completed',
        state: { handled_job_type: jobType },
        nextStatus: 'completed',
      });
    }
    return true;
  } catch (err) {
    const maxAttempts = toNum(jobRow.max_attempts, 5);
    const canRetry = nextAttempt < maxAttempts;
    const backoffSec = Math.min(60, Math.pow(2, nextAttempt));
    const msg = err instanceof Error ? err.message : String(err);
    await client.asServiceRole.entities.ProcessingJob.updateMany(
      { id: jobRow.id, lease_token: leaseToken },
      {
        $set: {
          status: canRetry ? 'queued' : 'dead_letter',
          last_error: msg.slice(0, 500),
          next_run_at: canRetry ? new Date(Date.now() + backoffSec * 1000).toISOString() : nowIso(),
          updated_at: nowIso(),
        },
      }
    );
    throw err;
  }
}

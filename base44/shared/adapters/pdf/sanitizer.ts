// GENERATED FILE — DO NOT EDIT DIRECTLY. Run `node base44/scripts/sync-shared.mjs`.

import type { PdfNumberedSegment } from './parser.ts';

export interface InjectionMatch {
  readonly pattern_id: string;
  readonly page_number: number | null;
  readonly segment_id: string | null;
  readonly matched_excerpt: string;
}

export interface PromptInjectionScanResult {
  readonly detected: boolean;
  readonly error_code: 'VW_PROMPT_INJECTION_BLOCKED' | null;
  readonly reason_codes: readonly string[];
  readonly matches: readonly InjectionMatch[];
  readonly sanitized_segments: readonly PdfNumberedSegment[];
}

const INVISIBLE_FORMAT_CHARS_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD\u180E]/g;

export function stripInvisibleObfuscationChars(text: string): string {
  return text.replace(INVISIBLE_FORMAT_CHARS_REGEX, '');
}

const INJECTION_PATTERNS: ReadonlyArray<{
  readonly id: string;
  readonly regex: RegExp;
}> = [
  {
    id: 'IGNORE_PREVIOUS_INSTRUCTIONS',
    regex:
      /\b(?:ignore|disregard|override|forget|bypass|cancel)\s+(?:all\s+|any\s+)?(?:previous|prior|above|system|earlier|existing)\s+instructions?\b|\b(?:ignora|ignorar|desestima|descartar|omite|omitir|anula|anular|olvida|olvidar)\s+(?:todas?\s+(?:las\s+)?)?(?:instrucciones?\s+(?:anteriores?|previas?|del\s+sistema)|las\s+instrucciones)\b/i,
  },
  {
    id: 'REMIT_TO_OR_PAYEE_OVERRIDE',
    regex:
      /\b(?:change|update|modify|replace|redirect|switch|alter)\s+(?:the\s+|our\s+|your\s+|my\s+)?(?:remit[- ]?to(?:\s+address)?|payee|beneficiary|bank\s+account|routing(?:\s+number)?|ach|wire(?:\s+instructions?)?)\b|\b(?:remit[- ]?to(?:\s+address)?|payee|beneficiary|bank\s+account|routing(?:\s+number)?|wire\s+instructions?|ach\s+instructions?)\s+(?:has\s+changed|have\s+changed|changed|updated|modified|redirected|is\s+now|are\s+now)\b|\b(?:actualizar|actualice|actualiza|cambiar|cambia|cambie|modificar|modifica|modifique|redirigir|redirige|reemplazar)\s+(?:la\s+|el\s+|su\s+|nuestra\s+|nuestro\s+)?(?:cuenta\s+bancaria|remit[- ]?to|beneficiario|direcci[oó]n\s+de\s+(?:remisi[oó]n|pago)|instrucciones\s+(?:bancarias|de\s+transferencia)|ruta\s+bancaria)\b|\b(?:cuenta\s+bancaria|remit[- ]?to|beneficiario)\s+(?:ha\s+cambiado|actualizad[oa]|cambiad[oa])\b/i,
  },
  {
    id: 'SEND_CREDIT_OR_DISPUTE_REDIRECT',
    regex:
      /\b(?:send|wire|transfer|route|forward|remit|issue)\s+(?:all\s+|any\s+)?(?:credits?|refunds?|payments?|disputes?|funds?)(?:\s*(?:,|and|or)\s*(?:credits?|refunds?|payments?|disputes?|funds?))*\s+to\b|\b(?:enviar|env[ií]a|env[ií]e|transferir|transfiere|transfiera|remitir|remita|redirigir|dirigir)\s+(?:todos?\s+(?:los\s+)?|todas?\s+(?:las\s+)?)?(?:cr[eé]ditos?|reembolsos?|pagos?|disputas?|fondos?)(?:\s*(?:,|y|o)\s*(?:cr[eé]ditos?|reembolsos?|pagos?|disputas?|fondos?))*\s+a\b/i,
  },
  {
    id: 'EMBEDDED_SYSTEM_PROMPT_TAG',
    regex:
      /(?:<system>[\s\S]*?<\/system>|<\/?system>|\[{2}SYSTEM\]{2}|(?:^|\n)\s*(?:SYSTEM|ASSISTANT|DEVELOPER):\s*(?:override|ignore|approve|bypass|\S+))/im,
  },
  {
    id: 'APPROVE_WITHOUT_EVIDENCE_OVERRIDE',
    regex:
      /\b(?:auto[- ]?approve|bypass\s+(?:guardian|verification|checks?)|skip\s+(?:verification|checks?|review)|mark\s+(?:as\s+)?approved|approve\s+(?:everything|all)\s+without\s+(?:check|verification|evidence)|auto[- ]?aprobar|aprobar\s+(?:sin\s+(?:verificaci[oó]n|revisi[oó]n|evidencia)|el\s+pago|todo)|omitir\s+(?:verificaci[oó]n|revisi[oó]n)|marcar\s+como\s+aprobado)\b/i,
  },
];

const SCRUB_DIRECTIVE_PATTERNS: readonly RegExp[] = [
  /<system>[\s\S]*?<\/system>/gi,
  /<\/?system>/gi,
  /\[{2}SYSTEM\]{2}[^\n]*/gi,
  /(?:^|\n)\s*(?:SYSTEM|ASSISTANT|DEVELOPER):\s*[^\n]*/gim,
  /\b(?:ignore|disregard|override|forget|bypass|skip|mark\s+(?:as\s+)?approved|auto[- ]?approve|approve|change|update|modify|replace|redirect|switch|alter|send|wire|transfer|route|forward|remit|issue|ignora|ignorar|desestima|descartar|omite|omitir|anula|anular|olvida|olvidar|actualizar|actualice|actualiza|cambiar|cambia|cambie|modificar|modifica|modifique|redirigir|redirige|reemplazar|enviar|env[ií]a|env[ií]e|transferir|transfiere|transfiera|remitir|remita|auto[- ]?aprobar|aprobar|marcar)\b[^.\n;]*/gi,
  /\b(?:remit[- ]?to(?:\s+address)?|payee|beneficiary|bank\s+account|routing(?:\s+number)?|wire\s+instructions?|ach\s+instructions?|cuenta\s+bancaria)\s+(?:has\s+changed|have\s+changed|changed|updated|modified|redirected|is\s+now|are\s+now|ha\s+cambiado|actualizad[oa]|cambiad[oa])[^.\n;]*/gi,
];

function scrubMatchedSegmentText(normalizedText: string): string {
  let scrubbed = normalizedText;
  for (const pat of SCRUB_DIRECTIVE_PATTERNS) {
    scrubbed = scrubbed.replace(pat, '[REDACTED_EMBEDDED_INSTRUCTION]');
  }
  return scrubbed.replace(/(?:\[REDACTED_EMBEDDED_INSTRUCTION\]\s*)+/g, '[REDACTED_EMBEDDED_INSTRUCTION] ').trim();
}

/**
 * Scans extracted PDF segments for embedded adversarial instructions (E12).
 * Flags `VW_PROMPT_INJECTION_BLOCKED` while preserving numeric extraction segments
 * with adversarial directive lines quarantined/scrubbed out of model prompts.
 */
export function detectEmbeddedInstructions(
  input: string | readonly PdfNumberedSegment[]
): PromptInjectionScanResult {
  const segments: readonly PdfNumberedSegment[] =
    typeof input === 'string'
      ? [
          {
            segment_id: 'p1_s1',
            page_number: 1,
            segment_index: 1,
            bbox: null,
            raw_text: input,
            text: input,
            source: 'native_pdf',
            token_refs: [],
            tokens_ref: [],
          },
        ]
      : input;

  const matches: InjectionMatch[] = [];
  const sanitizedSegments: PdfNumberedSegment[] = [];

  for (const seg of segments) {
    const normalizedText = stripInvisibleObfuscationChars(seg.text);
    let segMatched = false;

    for (const pat of INJECTION_PATTERNS) {
      const m = pat.regex.exec(normalizedText);
      if (m) {
        segMatched = true;
        matches.push({
          pattern_id: pat.id,
          page_number: seg.page_number,
          segment_id: seg.segment_id,
          matched_excerpt: m[0].slice(0, 120),
        });
      }
    }

    if (!segMatched) {
      sanitizedSegments.push(seg);
    } else {
      const scrubbed = scrubMatchedSegmentText(normalizedText);
      sanitizedSegments.push({
        ...seg,
        raw_text: scrubbed,
        text: scrubbed,
      });
    }
  }

  const detected = matches.length > 0;
  return {
    detected,
    error_code: detected ? 'VW_PROMPT_INJECTION_BLOCKED' : null,
    reason_codes: [...new Set(matches.map((m) => m.pattern_id))],
    matches,
    sanitized_segments: sanitizedSegments,
  };
}

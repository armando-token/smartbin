const FORBIDDEN_KEY_PATTERN =
  /^(?:raw_text|raw_pdf|pdf_text|pdf_bytes|base64|image_base64|audio_base64|video_base64|media_base64|data_url|data_uri|password|password_hash|secret|api_key|apikey|token|access_token|refresh_token|bridge_token|authorization|auth_header|cookie|set_cookie|csrf_token|storage_rel_path|sanitized_rel_path|absolute_path|file_path|bank_account|routing_number|ssn|email|phone|remit_to_address|support_snippet|clause_text|.*_secret|.*_token|.*_password|.*_base64)$/i;

const FINANCIAL_KEY_PATTERN =
  /^(?:billed_minor|expected_minor|delta_minor|unit_rate_minor|rate_minor|claimed_minor|credited_minor|surplus_minor|total_due_minor|unit_price_minor|contract_code|prior_balance_minor|payments_minor|vendor_account_number|contract_terms|remit_to_address|monetary_.*|.*_amount_minor|.*_cost_usd)$/i;

const BANK_OR_EMAIL_REGEX =
  /(?:[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|\b\d{9,17}\b|\/Users\/|\/var\/|\/tmp\/|data:[^;\s]+;base64,[A-Za-z0-9+/=_-]+|data:image\/|Bearer\s+[A-Za-z0-9._~+/-]+=*|\bvwb_[A-Za-z0-9._-]{12,})/gi;

export function scrubTraceString(value: string): string {
  return value.replace(BANK_OR_EMAIL_REGEX, '[REDACTED]').slice(0, 240);
}

export function scrubFinancialTerms<T>(value: T, depth = 0): T {
  if (value === null || value === undefined || depth > 8) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubFinancialTerms(item, depth + 1)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (FINANCIAL_KEY_PATTERN.test(key)) {
        continue;
      }
      out[key] = scrubFinancialTerms(val, depth + 1);
    }
    return out as T;
  }
  return value;
}

export function scrubTraceMetadata(
  input: Record<string, unknown> | null | undefined,
  depth = 0
): Record<string, unknown> {
  if (!input || depth > 4) return {};
  const out: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(input)) {
    if (FORBIDDEN_KEY_PATTERN.test(key)) {
      continue;
    }
    if (val === null || typeof val === 'number' || typeof val === 'boolean') {
      out[key] = val;
    } else if (typeof val === 'string') {
      out[key] = scrubTraceString(val);
    } else if (Array.isArray(val)) {
      out[key] = val.slice(0, 25).map((item) => {
        if (item === null || typeof item === 'number' || typeof item === 'boolean') return item;
        if (typeof item === 'string') return scrubTraceString(item);
        if (typeof item === 'object') {
          return scrubTraceMetadata(item as Record<string, unknown>, depth + 1);
        }
        return null;
      });
    } else if (typeof val === 'object') {
      out[key] = scrubTraceMetadata(val as Record<string, unknown>, depth + 1);
    }
  }
  return out;
}

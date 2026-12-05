export interface Base44EnvInput {
  VITE_VERIWASTE_API_ORIGIN?: string;
}

export interface Base44Config {
  readonly apiOrigin: string;
}

/**
 * Resolves Base44 runtime configuration from environment variables.
 * Never falls back to any hardcoded local host or loopback origin,
 * and never reads build-time auth tokens or secrets.
 */
export function resolveBase44Config(env?: Base44EnvInput): Base44Config {
  const source: Base44EnvInput =
    env ??
    (typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Base44EnvInput }).env
      ? (import.meta as unknown as { env: Base44EnvInput }).env
      : {});

  const rawOrigin = (source.VITE_VERIWASTE_API_ORIGIN ?? '').trim();
  if (!rawOrigin) {
    throw new Error(
      'Missing VITE_VERIWASTE_API_ORIGIN: Base44 operator app requires an explicit reachable VeriWaste API origin.'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    throw new Error(`Invalid VITE_VERIWASTE_API_ORIGIN "${rawOrigin}": expected full http(s) origin URL.`);
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(
      `Unsupported protocol "${parsed.protocol}" in VITE_VERIWASTE_API_ORIGIN; expected https: or http:.`
    );
  }

  return {
    apiOrigin: parsed.origin,
  };
}

import { useCallback, useEffect, useState } from 'react';
import type { AppSkinId } from '@veriwaste/domain';

const SKIN_STORAGE_KEY = 'sb-app-skin';

const VALID_SKINS: ReadonlySet<AppSkinId> = new Set<AppSkinId>([
  'skin_calm_alabaster',
  'skin_golden_gate',
  'skin_sf_eucalyptus',
  'skin_solar_compost',
  'skin_midnight_bay',
]);

export function normalizeSkinId(value: string | null | undefined): AppSkinId {
  if (value && VALID_SKINS.has(value as AppSkinId)) {
    return value as AppSkinId;
  }
  return 'skin_calm_alabaster';
}

export function getInitialSkin(): AppSkinId {
  if (typeof window !== 'undefined') {
    try {
      return normalizeSkinId(window.localStorage?.getItem(SKIN_STORAGE_KEY));
    } catch {
      // Ignore storage access errors
    }
  }
  return 'skin_calm_alabaster';
}

export function applySkinToDocument(skinId: AppSkinId): void {
  if (typeof document === 'undefined') return;
  const normalized = normalizeSkinId(skinId);
  if (normalized === 'skin_calm_alabaster') {
    document.documentElement.removeAttribute('data-skin');
  } else {
    document.documentElement.setAttribute('data-skin', normalized);
  }
}

export function useAppSkin(): {
  skin: AppSkinId;
  setSkin: (next: AppSkinId) => void;
} {
  const [skin, setSkinState] = useState<AppSkinId>(() => getInitialSkin());

  useEffect(() => {
    applySkinToDocument(skin);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage?.setItem(SKIN_STORAGE_KEY, skin);
      } catch {
        // Ignore storage write errors
      }
    }
  }, [skin]);

  const setSkin = useCallback((next: AppSkinId) => {
    setSkinState(normalizeSkinId(next));
  }, []);

  return { skin, setSkin };
}

import type { Site, WasteStream } from '@veriwaste/contracts';
import type { Locale } from '../i18n/translations';

export type SortingDestination = Extract<WasteStream, 'recycling' | 'compost' | 'trash'>;
export type SortingItemId = 'empty_glass_bottle' | 'greasy_pizza_box';
export type SortingJurisdiction = 'us-ca-san-francisco';

export interface SortingRule {
  readonly id: string;
  readonly jurisdiction: SortingJurisdiction;
  readonly itemId: SortingItemId;
  readonly destination: SortingDestination;
  readonly labels: Readonly<Record<Locale, string>>;
  readonly conditionNotes: Readonly<Record<Locale, string>>;
  readonly sourceUrl: string;
  readonly authority: string;
  readonly sourceLinkLabel: string;
  readonly reviewedOn: string;
}

export type SortingResult =
  | { readonly kind: 'select_item' }
  | { readonly kind: 'unsupported_site' }
  | { readonly kind: 'unsupported_item' }
  | {
      readonly kind: 'guided';
      readonly rule: SortingRule;
      readonly comparison: 'correct' | 'move' | 'not_confirmed';
    };

export const SORTING_RULES_VERSION = 'sf-2026-12-05-v1';

export const SORTING_RULES: readonly SortingRule[] = [
  {
    id: 'sf-empty-glass-bottle-v1',
    jurisdiction: 'us-ca-san-francisco',
    itemId: 'empty_glass_bottle',
    destination: 'recycling',
    labels: {
      en: 'Empty glass bottle',
      es: 'Botella de vidrio vacía',
    },
    conditionNotes: {
      en: 'Empty glass bottles only. Excludes drinking glasses, ceramics, and unidentified glass.',
      es: 'Solo botellas de vidrio vacías. Excluye vasos, cerámica y vidrio sin identificar.',
    },
    sourceUrl: 'https://www.sfenvironment.org/sfrecycles/item/glass-bottles-empty',
    authority: 'SF Environment · Glass bottles (empty)',
    sourceLinkLabel: 'SF Recycles · San Francisco Environment',
    reviewedOn: '2026-12-05',
  },
  {
    id: 'sf-greasy-pizza-box-v1',
    jurisdiction: 'us-ca-san-francisco',
    itemId: 'greasy_pizza_box',
    destination: 'compost',
    labels: {
      en: 'Greasy pizza box',
      es: 'Caja de pizza grasosa',
    },
    conditionNotes: {
      en: 'Food-soiled or greasy pizza boxes go in compost. Clean, dry cardboard is sorted separately.',
      es: 'Cajas de pizza con grasa o comida van al compost. El cartón limpio y seco se separa aparte.',
    },
    sourceUrl: 'https://www.sfenvironment.org/sfrecycles/item/greasy-pizza-boxes',
    authority: 'SF Environment · Greasy pizza boxes',
    sourceLinkLabel: 'SF Recycles · San Francisco Environment',
    reviewedOn: '2026-12-05',
  },
];

function normalizeField(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Resolves city + state strictly from the authorized site record.
 * Never infers jurisdiction from browser language, timezone, or domain.
 */
export function normalizeJurisdiction(
  site: Pick<Site, 'city' | 'state'> | null
): SortingJurisdiction | null {
  if (!site) return null;
  const city = normalizeField(site.city);
  const state = normalizeField(site.state);
  if (city === 'san francisco' && (state === 'ca' || state === 'california')) {
    return 'us-ca-san-francisco';
  }
  return null;
}

/**
 * Pure deterministic sorting decision resolver.
 * Never makes network calls, never inspects images, and never assumes a default intended bin.
 */
export function resolveSortingGuidance(input: {
  readonly site: Pick<Site, 'city' | 'state'> | null;
  readonly itemId: string | null;
  readonly intendedStream: WasteStream | null;
}): SortingResult {
  const jurisdiction = normalizeJurisdiction(input.site);
  if (!jurisdiction) {
    return { kind: 'unsupported_site' };
  }

  const normalizedItemId = input.itemId?.trim() ?? '';
  if (!normalizedItemId) {
    return { kind: 'select_item' };
  }

  const rule = SORTING_RULES.find(
    (entry) => entry.jurisdiction === jurisdiction && entry.itemId === normalizedItemId
  );
  if (!rule) {
    return { kind: 'unsupported_item' };
  }

  const intended = input.intendedStream;
  if (intended === null || intended === 'mixed' || intended === 'unknown') {
    return {
      kind: 'guided',
      rule,
      comparison: 'not_confirmed',
    };
  }

  return {
    kind: 'guided',
    rule,
    comparison: intended === rule.destination ? 'correct' : 'move',
  };
}

export function formatSortingDestinationCopy(
  destination: SortingDestination,
  locale: Locale
): string {
  if (locale === 'es') {
    if (destination === 'recycling') return 'Usa el contenedor azul de reciclaje';
    if (destination === 'compost') return 'Usa el contenedor verde de compost';
    return 'Usa el contenedor negro de basura';
  }
  if (destination === 'recycling') return 'Use the blue recycling bin';
  if (destination === 'compost') return 'Use the green compost bin';
  return 'Use the black landfill trash bin';
}

function streamLabelEs(stream: SortingDestination): string {
  if (stream === 'recycling') return 'reciclaje';
  if (stream === 'compost') return 'compost';
  return 'basura';
}

export function formatSortingComparisonCopy(
  result: Extract<SortingResult, { readonly kind: 'guided' }>,
  intendedStream: WasteStream | null,
  locale: Locale
): string | null {
  if (result.comparison === 'not_confirmed') {
    return null;
  }
  if (result.comparison === 'correct') {
    if (locale === 'es') {
      return `Contenedor correcto — ${streamLabelEs(result.rule.destination)} coincide con las reglas de San Francisco`;
    }
    return `Correct bin — ${result.rule.destination} matches San Francisco rules`;
  }

  if (intendedStream !== 'recycling' && intendedStream !== 'compost' && intendedStream !== 'trash') {
    return null;
  }

  if (locale === 'es') {
    return `Mueve este artículo de ${streamLabelEs(intendedStream)} a ${streamLabelEs(result.rule.destination)}`;
  }
  return `Move this item from ${intendedStream} to ${result.rule.destination}`;
}

export function findMatchingSiteBins(
  site: Pick<Site, 'bins_config'> | null,
  destination: SortingDestination
): Site['bins_config'] {
  if (!site || !Array.isArray(site.bins_config)) return [];
  return site.bins_config.filter((bin) => bin.stream === destination);
}

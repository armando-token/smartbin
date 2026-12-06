import { describe, expect, it } from 'vitest';
import type { Site } from '@veriwaste/contracts';
import {
  findMatchingSiteBins,
  formatSortingComparisonCopy,
  formatSortingDestinationCopy,
  normalizeJurisdiction,
  resolveSortingGuidance,
  SORTING_RULES,
  SORTING_RULES_VERSION,
} from '../src/utils/sortGuidance';

const SF_SITE: Pick<Site, 'city' | 'state' | 'bins_config'> = {
  city: '  San   Francisco ',
  state: 'ca',
  bins_config: [
    {
      bin_id: 'BIN-C1',
      stream: 'compost',
      bin_count: 2,
      bin_capacity_cy: 3,
      pickups_per_week: 3,
      has_compactor: false,
      location_type: 'exterior',
      distance_ft: 60,
      elevation_ft: 0,
    },
    {
      bin_id: 'BIN-R1',
      stream: 'recycling',
      bin_count: 2,
      bin_capacity_cy: 3,
      pickups_per_week: 3,
      has_compactor: false,
      location_type: 'exterior',
      distance_ft: 60,
      elevation_ft: 0,
    },
  ],
};

describe('SmartBin deterministic sorting guidance (T01–T04)', () => {
  it('T01: empty_glass_bottle in SF with intendedStream=compost returns recycling + SF source + move alert', () => {
    const res = resolveSortingGuidance({
      site: SF_SITE,
      itemId: 'empty_glass_bottle',
      intendedStream: 'compost',
    });

    expect(res.kind).toBe('guided');
    if (res.kind !== 'guided') return;
    expect(res.rule.destination).toBe('recycling');
    expect(res.rule.authority).toBe('SF Environment · Glass bottles (empty)');
    expect(res.rule.sourceUrl).toBe(
      'https://www.sfenvironment.org/sfrecycles/item/glass-bottles-empty'
    );
    expect(res.comparison).toBe('move');
    expect(formatSortingDestinationCopy(res.rule.destination, 'en')).toBe(
      'Use the blue recycling bin'
    );
    expect(formatSortingDestinationCopy(res.rule.destination, 'es')).toBe(
      'Usa el contenedor azul de reciclaje'
    );
    expect(formatSortingComparisonCopy(res, 'compost', 'en')).toBe(
      'Move this item from compost to recycling'
    );
    expect(formatSortingComparisonCopy(res, 'compost', 'es')).toBe(
      'Mueve este artículo de compost a reciclaje'
    );
  });

  it('T02: greasy_pizza_box in SF with intendedStream=recycling returns compost + SF source + move alert', () => {
    const res = resolveSortingGuidance({
      site: { city: 'san francisco', state: 'California' },
      itemId: 'greasy_pizza_box',
      intendedStream: 'recycling',
    });

    expect(res.kind).toBe('guided');
    if (res.kind !== 'guided') return;
    expect(res.rule.destination).toBe('compost');
    expect(res.rule.authority).toBe('SF Environment · Greasy pizza boxes');
    expect(res.rule.sourceUrl).toBe(
      'https://www.sfenvironment.org/sfrecycles/item/greasy-pizza-boxes'
    );
    expect(res.comparison).toBe('move');
    expect(formatSortingDestinationCopy(res.rule.destination, 'en')).toBe(
      'Use the green compost bin'
    );
    expect(formatSortingDestinationCopy(res.rule.destination, 'es')).toBe(
      'Usa el contenedor verde de compost'
    );
    expect(formatSortingComparisonCopy(res, 'recycling', 'en')).toBe(
      'Move this item from recycling to compost'
    );
    expect(formatSortingComparisonCopy(res, 'recycling', 'es')).toBe(
      'Mueve este artículo de reciclaje a compost'
    );
  });

  it('T03: distinguishes matching bin from unknown, mixed, and unconfirmed (null)', () => {
    const matchRes = resolveSortingGuidance({
      site: SF_SITE,
      itemId: 'empty_glass_bottle',
      intendedStream: 'recycling',
    });
    expect(matchRes.kind).toBe('guided');
    if (matchRes.kind === 'guided') {
      expect(matchRes.comparison).toBe('correct');
      expect(formatSortingComparisonCopy(matchRes, 'recycling', 'en')).toContain('Correct bin');
    }

    for (const unconfirmed of [null, 'unknown', 'mixed'] as const) {
      const res = resolveSortingGuidance({
        site: SF_SITE,
        itemId: 'empty_glass_bottle',
        intendedStream: unconfirmed,
      });
      expect(res.kind).toBe('guided');
      if (res.kind === 'guided') {
        expect(res.comparison).toBe('not_confirmed');
        expect(formatSortingComparisonCopy(res, unconfirmed, 'en')).toBeNull();
      }
    }
  });

  it('T04: abstains on non-SF city, empty city, null site, empty selection, or ambiguous/generic item IDs', () => {
    expect(normalizeJurisdiction({ city: 'Oakland', state: 'CA' })).toBeNull();
    expect(normalizeJurisdiction({ city: '', state: 'CA' })).toBeNull();
    expect(normalizeJurisdiction({ city: 'San Francisco', state: 'NY' })).toBeNull();
    expect(normalizeJurisdiction(null)).toBeNull();

    expect(
      resolveSortingGuidance({
        site: { city: 'Oakland', state: 'CA' },
        itemId: 'empty_glass_bottle',
        intendedStream: 'compost',
      })
    ).toEqual({ kind: 'unsupported_site' });

    expect(
      resolveSortingGuidance({
        site: null,
        itemId: 'empty_glass_bottle',
        intendedStream: null,
      })
    ).toEqual({ kind: 'unsupported_site' });

    expect(
      resolveSortingGuidance({
        site: SF_SITE,
        itemId: null,
        intendedStream: null,
      })
    ).toEqual({ kind: 'select_item' });

    for (const ambiguous of ['glass', 'cardboard', 'CONTAM_GLASS_IN_COMPOST', 'other_unclear']) {
      expect(
        resolveSortingGuidance({
          site: SF_SITE,
          itemId: ambiguous,
          intendedStream: 'compost',
        })
      ).toEqual({ kind: 'unsupported_item' });
    }
  });

  it('keeps versioned ruleset metadata and matches site bins_config without mutating it', () => {
    expect(SORTING_RULES_VERSION).toBe('sf-2026-12-05-v2');
    expect(SORTING_RULES).toHaveLength(7);
    expect(findMatchingSiteBins(SF_SITE, 'recycling').map((b) => b.bin_id)).toEqual(['BIN-R1']);
    expect(findMatchingSiteBins({ bins_config: [SF_SITE.bins_config[0]!] }, 'recycling')).toEqual([]);
  });

  it('resolves all expanded SF rules and abstains on batteries / non-listed hazardous items', () => {
    const cardboard = resolveSortingGuidance({
      site: SF_SITE,
      itemId: 'clean_cardboard',
      intendedStream: 'compost',
    });
    expect(cardboard.kind).toBe('guided');
    if (cardboard.kind === 'guided') {
      expect(cardboard.rule.destination).toBe('recycling');
      expect(cardboard.comparison).toBe('move');
    }

    const plasticBag = resolveSortingGuidance({
      site: SF_SITE,
      itemId: 'dirty_plastic_film',
      intendedStream: 'recycling',
    });
    expect(plasticBag.kind).toBe('guided');
    if (plasticBag.kind === 'guided') {
      expect(plasticBag.rule.destination).toBe('trash');
      expect(plasticBag.comparison).toBe('move');
    }

    expect(
      resolveSortingGuidance({
        site: SF_SITE,
        itemId: 'batteries',
        intendedStream: 'trash',
      })
    ).toEqual({ kind: 'unsupported_item' });
  });
});

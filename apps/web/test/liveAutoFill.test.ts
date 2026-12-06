import { describe, expect, it } from 'vitest';
import type { Site } from '@veriwaste/contracts';
import { extractLiveCaptureAutoFill } from '../src/utils/liveAutoFill';

const SF_SITE: Site = {
  id: '10000000-0000-4000-8000-000000000201',
  org_id: '10000000-0000-4000-8000-000000000101',
  vendor_account_number: 'SB-SF-001',
  vendor_name: 'Recology SF',
  name: 'Bayfront Cafe · SF',
  address_line1: '450 Howard St',
  city: 'San Francisco',
  state: 'CA',
  postal_code: '94105',
  customer_class: 'commercial',
  has_compactor: false,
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
  service_config: {
    weekend_service: false,
    excess_cardboard_basis: 'ceil_8cuft',
    service_days: ['Mon', 'Wed', 'Fri'],
    evergreen_notice_days: 60,
    renewal_effective_date: '2027-01-01',
    credit_window_days: 30,
    proration_weight: 0.7,
  },
  effective_from: '2026-01-01',
  effective_to: null,
};

describe('extractLiveCaptureAutoFill', () => {
  it('auto-fills bin, compost stream, and contamination code from Spanish spoken description', () => {
    const cmd = extractLiveCaptureAutoFill(
      'Hay una botella de vidrio en el contenedor verde de compost y está medio lleno',
      SF_SITE
    );
    expect(cmd).not.toBeNull();
    expect(cmd?.selectedItemId).toBe('empty_glass_bottle');
    expect(cmd?.binStream).toBe('compost');
    expect(cmd?.binId).toBe('BIN-C1');
    expect(cmd?.fillBand).toBe('50_75');
    expect(cmd?.materialCodes).toContain('CONTAM_GLASS_IN_COMPOST');
  });

  it('detects camera scan and save commands in Spanish and English', () => {
    const scanEs = extractLiveCaptureAutoFill('Mira la cámara y dime qué ves', SF_SITE);
    expect(scanEs?.triggerScanCamera).toBe(true);

    const scanEn = extractLiveCaptureAutoFill('Scan the camera please', SF_SITE);
    expect(scanEn?.triggerScanCamera).toBe(true);

    const saveEs = extractLiveCaptureAutoFill('Confirma y guarda la evidencia en BIN-R1', SF_SITE);
    expect(saveEs?.triggerConfirmSave).toBe(true);
    expect(saveEs?.binId).toBe('BIN-R1');
  });

  it('detects camera start, visual questions, move confirmations, and expanded SF items', () => {
    const startEs = extractLiveCaptureAutoFill('Abre la cámara por favor', SF_SITE);
    expect(startEs?.triggerStartCamera).toBe(true);

    const askEs = extractLiveCaptureAutoFill('¿Dónde va esto en San Francisco?', SF_SITE);
    expect(askEs?.triggerScanCamera).toBe(true);

    const askEn = extractLiveCaptureAutoFill('What is this and which bin?', SF_SITE);
    expect(askEn?.triggerScanCamera).toBe(true);

    const movedEs = extractLiveCaptureAutoFill('Ya lo moví al tacho correcto', SF_SITE);
    expect(movedEs?.triggerMovedToRightBin).toBe(true);

    const cup = extractLiveCaptureAutoFill('Plastic-lined coffee cup', SF_SITE);
    expect(cup?.selectedItemId).toBe('lined_coffee_cup');
    expect(cup?.materialCodes).toContain('TRASH_RESIDUAL');
  });

  it('returns null for generic conversational chatter without capture cues', () => {
    expect(extractLiveCaptureAutoFill('Hola, buenos días', SF_SITE)).toBeNull();
  });
});

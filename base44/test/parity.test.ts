import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import * as DomainPkg from '@veriwaste/domain';
import * as RulesPkg from '@veriwaste/rules';
import * as AdaptersPkg from '@veriwaste/adapters';

import * as SharedDomain from '../shared/domain/index.ts';
import * as SharedRules from '../shared/rules/index.ts';
import * as SharedAdapters from '../shared/adapters/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function buildSyntheticJpegWithExifGps(): Uint8Array {
  // SOI + APP1 (EXIF + GPS tag) + APP13 (IPTC) + DQT/SOF placeholder + SOS + EOI
  const app1Payload = Buffer.from('Exif\0\0MM\0*\0\0\0\x08GPS_LAT_37_7749_LON_122_4194', 'ascii');
  const app1Len = app1Payload.length + 2;
  const app1 = Buffer.concat([
    Buffer.from([0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff]),
    app1Payload,
  ]);
  const app13Payload = Buffer.from('Photoshop 3.0\0IPTC', 'ascii');
  const app13Len = app13Payload.length + 2;
  const app13 = Buffer.concat([
    Buffer.from([0xff, 0xed, (app13Len >> 8) & 0xff, app13Len & 0xff]),
    app13Payload,
  ]);
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46]); // JFIF APP0 preserved
  const sosAndEoi = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0xff, 0xd9]);
  return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8]), app0, app1, app13, sosAndEoi]));
}

function buildSyntheticPngWithExifAndText(): Uint8Array {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const makeChunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crc = Buffer.from([0x00, 0x00, 0x00, 0x00]);
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = makeChunk('IHDR', Buffer.alloc(13, 0x01));
  const exif = makeChunk('eXIf', Buffer.from('ExifGPS37.7749', 'ascii'));
  const text = makeChunk('tEXt', Buffer.from('Comment\0SecretGPS', 'ascii'));
  const idat = makeChunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]));
  const iend = makeChunk('IEND', Buffer.alloc(0));
  return new Uint8Array(Buffer.concat([sig, ihdr, exif, text, idat, iend]));
}

describe('Base44 Shared Engine Parity (M4)', () => {
  it('sync-shared.mjs --check passes with zero drift', () => {
    const out = execFileSync('node', ['base44/scripts/sync-shared.mjs', '--check'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    expect(out).toContain('OK');
  });

  it('maintains identical ruleset bundles between config/rulesets and base44/shared/rules', () => {
    const pkgBundle = RulesPkg.loadRulesetBundle(path.join(REPO_ROOT, 'config/rulesets'));
    const sharedBundle = SharedRules.loadRulesetBundle();
    expect(sharedBundle).toEqual(pkgBundle);
  });

  it('maintains exact rational HALF_UP and lb -> kg parity (45359237 / 100000000)', () => {
    // HALF_UP edge cases
    const cases: Array<[bigint, bigint]> = [
      [1n, 2n],
      [5n, 2n],
      [100005n, 10n],
      [-5n, 2n],
    ];
    for (const [n, d] of cases) {
      expect(SharedDomain.roundHalfUp(SharedDomain.rational(n, d))).toBe(
        DomainPkg.roundHalfUp(DomainPkg.rational(n, d))
      );
    }

    // multiplyMinorByRateHalfUp & multiplyMinorByDecimalRateHalfUp parity
    expect(SharedDomain.multiplyMinorByRateHalfUp(100001, SharedDomain.rational(1n, 2n))).toBe(
      DomainPkg.multiplyMinorByRateHalfUp(100001, DomainPkg.rational(1n, 2n))
    );
    expect(SharedDomain.multiplyMinorByDecimalRateHalfUp(100001, '0.5')).toBe(
      DomainPkg.multiplyMinorByDecimalRateHalfUp(100001, '0.5')
    );
    expect(SharedDomain.multiplyMinorByDecimalRateHalfUp(100001, '0.5')).toBe(50001);

    // Exact 260 lb -> 117.9340162 kg
    const pkgCam = DomainPkg.convertWeightToKgExact(260, 'lb');
    const sharedCam = SharedDomain.convertWeightToKgExact(260, 'lb');
    expect(sharedCam).toEqual(pkgCam);
    expect(sharedCam.normalized_kg).toBe(117.9340162);
    expect(sharedCam.normalized_kg_exact).toBe('117.9340162');

    // Verify exact rational factor 45359237 / 100000000
    const rFactor = SharedDomain.rational(45359237n, 100000000n);
    const exact260 = SharedDomain.mulRational(SharedDomain.rational(260n, 1n), rFactor);
    expect(SharedDomain.roundRationalToFixed(exact260, 7)).toBe(117.9340162);
  });

  it('reproduces VW-FIN-01 and VW-CIERRE-FIN-01 identically across packages/domain and base44/shared', async () => {
    // VW-FIN-01: base=100000, fixed=10000 (excluded from discount base), diversion=75% => expected=60000, billed=70000 => delta=10000, credit 4000 => remaining 6000
    const pkgDiv = DomainPkg.computeDiversionDiscount({
      eligible_volumetric_base_minor: 100000,
      fixed_or_ancillary_minor: 10000,
      recycling_cy_week: 50,
      compost_cy_week: 25,
      trash_cy_week: 25,
    });
    const sharedDiv = SharedDomain.computeDiversionDiscount({
      eligible_volumetric_base_minor: 100000,
      fixed_or_ancillary_minor: 10000,
      recycling_cy_week: 50,
      compost_cy_week: 25,
      trash_cy_week: 25,
    });
    expect(sharedDiv).toEqual(pkgDiv);
    expect(sharedDiv.discount_minor).toBe(50000);
    expect(sharedDiv.applied_base_minor).toBe(100000);

    const evalInput = {
      customer_class: 'commercial' as const,
      as_of_date: '2026-10-15',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: 110000,
        taxes_minor: 0,
        discounts_minor: 40000,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 70000,
        line_billed_sum_minor: 110000,
      },
      lines: [
        {
          line_id: '11111111-1111-4111-8111-111111111111',
          line_number: 1,
          service_date: '2026-10-01',
          stream: 'mixed' as const,
          description: 'Volumetric Base less Diversion Discount',
          quantity: 1,
          unit: 'month',
          billed_minor: 60000,
          expected_minor: 50000,
          applied_base_minor: 100000,
          rule_id: 'DIVERSION_DISCOUNT',
          rule_version: 'recology_sf_2026_10',
          finding_code: 'INSUFFICIENT_DIVERSION_DISCOUNT',
        },
        {
          line_id: '22222222-2222-4222-8222-222222222222',
          line_number: 2,
          service_date: '2026-10-01',
          stream: 'trash' as const,
          description: 'Fixed Container Charge',
          quantity: 1,
          unit: 'month',
          billed_minor: 10000,
          expected_minor: 10000,
          applied_base_minor: 10000,
          rule_id: 'FIXED_FEE',
          rule_version: 'recology_sf_2026_10',
        },
      ],
    };

    const pkgAudit = DomainPkg.evaluateInvoiceAudit(evalInput);
    const sharedAudit = SharedDomain.evaluateInvoiceAudit(evalInput);
    expect(sharedAudit.total_billed_minor).toBe(pkgAudit.total_billed_minor);
    expect(sharedAudit.total_expected_minor).toBe(pkgAudit.total_expected_minor);
    expect(sharedAudit.total_delta_minor).toBe(pkgAudit.total_delta_minor);
    expect(sharedAudit.total_expected_minor).toBe(60000);
    expect(sharedAudit.total_delta_minor).toBe(10000);

    // VW-CIERRE-FIN-01: Contract clause extraction page=2 parity + sourceless line abstention
    const contractPdf = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/contracts/cierre_fin_01_contract_clauses.pdf'))
    );
    const pkgProposals = await AdaptersPkg.extractContractClauseProposals(contractPdf, {
      runProfile: 'synthetic_local',
      replayMode: true,
    });
    const sharedProposals = await SharedAdapters.extractContractClauseProposals(contractPdf, {
      runProfile: 'synthetic_local',
      replayMode: true,
    });
    expect(sharedProposals.proposals).toEqual(pkgProposals.proposals);
    expect(sharedProposals.proposals.some((p) => p.page_number === 2)).toBe(true);

    // Line 1 (60000 expected, 10000 delta) + Line 2 ($45 sourceless -> abstained)
    const cierreInput = {
      customer_class: 'commercial' as const,
      as_of_date: '2026-10-15',
      balance_bridge: {
        prior_balance_minor: 0,
        current_charges_minor: 74500,
        taxes_minor: 0,
        discounts_minor: 0,
        payments_minor: 0,
        credits_minor: 0,
        adjustments_minor: 0,
        total_due_minor: 74500,
        line_billed_sum_minor: 74500,
      },
      lines: [
        {
          line_id: '11111111-1111-4111-8111-111111111111',
          line_number: 1,
          service_date: '2026-10-01',
          stream: 'mixed' as const,
          description: 'Volumetric + Fixed net of diversion discount',
          quantity: 1,
          unit: 'month',
          billed_minor: 70000,
          expected_minor: 60000,
          applied_base_minor: 100000,
          rule_id: 'CONTRACT_DIVERSION_DISCOUNT',
          rule_version: '1',
          rule_source_type: 'contract_rule' as const,
          finding_code: 'INSUFFICIENT_DIVERSION_DISCOUNT',
        },
        {
          line_id: '22222222-2222-4222-8222-222222222222',
          line_number: 2,
          service_date: '2026-10-01',
          stream: 'trash' as const,
          description: 'Sourceless Ancillary Line',
          quantity: 1,
          unit: 'each',
          billed_minor: 4500,
          expected_minor: null,
          applied_base_minor: null,
          rule_id: null,
          rule_version: null,
          force_abstain: true,
          abstention_reason: 'INSUFFICIENT_MONETARY_SOURCE',
        },
      ],
    };

    const pkgCierre = DomainPkg.evaluateInvoiceAudit(cierreInput);
    const sharedCierre = SharedDomain.evaluateInvoiceAudit(cierreInput);
    expect(sharedCierre.status).toBe('in_review');
    expect(sharedCierre.status).toBe(pkgCierre.status);
    expect(sharedCierre.evaluated_lines[0]!.expected_minor).toBe(60000);
    expect(sharedCierre.evaluated_lines[0]!.delta_minor).toBe(10000);
    expect(sharedCierre.evaluated_lines[1]!.abstained).toBe(true);
    expect(sharedCierre.evaluated_lines[1]!.expected_minor).toBeNull();
  });

  it('reproduces VW-CAM-01 and VW-ZW-01 identically across packages and base44/shared', () => {
    // VW-CAM-01
    const pkgScaleOk = AdaptersPkg.parseScaleDisplayReading({ text: 'NET 260 lb' });
    const sharedScaleOk = SharedAdapters.parseScaleDisplayReading({ text: 'NET 260 lb' });
    expect(sharedScaleOk).toEqual(pkgScaleOk);
    expect(sharedScaleOk.normalized_kg).toBe(117.9340162);
    expect(sharedScaleOk.normalized_kg_exact).toBe('117.9340162');

    const pkgScaleMissing = AdaptersPkg.parseScaleDisplayReading({ text: 'WT 260' });
    const sharedScaleMissing = SharedAdapters.parseScaleDisplayReading({ text: 'WT 260' });
    expect(sharedScaleMissing).toEqual(pkgScaleMissing);
    expect(sharedScaleMissing.status).toBe('needs_review');

    // VW-ZW-01: 900 verified recycling + 100 verified trash + 500 pending compost + 1 duplicate 900 kg
    const makeTicket = (
      id: string,
      stream: 'recycling' | 'trash' | 'compost',
      kg: number,
      verified: boolean,
      fp: string
    ) => ({
      id,
      org_id: '11111111-1111-4111-8111-111111111111',
      site_id: '33333333-3333-4333-8333-333333333333',
      ticket_number: `T-${id.slice(-2)}`,
      hauler_name: 'Recology SF',
      material_code: stream === 'compost' ? 'ORGANIC_FOOD' : stream === 'recycling' ? 'MIXED_RECYCLING' : 'MSW',
      stream,
      raw_weight: kg,
      raw_unit: 'kg' as const,
      normalized_kg: kg,
      destination_facility: 'Pier 96',
      destination_verified: verified,
      destination_evidence_object_id: verified ? '99999999-9999-4999-8999-999999999999' : null,
      ticket_status: verified ? ('verified' as const) : ('pending_destination' as const),
      allocation_method: 'measured' as const,
      transfer_date: '2026-10-15',
      manifest_ref: null,
      object_id: null,
      dedupe_fingerprint: fp,
      created_at: '2026-10-15T12:00:00Z',
    });

    const tickets = [
      makeTicket('00000000-0000-4000-8000-000000000001', 'recycling', 900, true, 'fp-rec-900'),
      makeTicket('00000000-0000-4000-8000-000000000002', 'trash', 100, true, 'fp-trash-100'),
      makeTicket('00000000-0000-4000-8000-000000000003', 'compost', 500, false, 'fp-comp-500'),
      makeTicket('00000000-0000-4000-8000-000000000004', 'recycling', 900, true, 'fp-rec-900'),
    ];

    const pkgZw = DomainPkg.computeMassDiversion(tickets);
    const sharedZw = SharedDomain.computeMassDiversion(tickets);
    expect(sharedZw).toEqual(pkgZw);
    expect(sharedZw.valid_kg).toBe(1500);
    expect(sharedZw.verified_destination_kg).toBe(1000);
    expect(sharedZw.pending_destination_kg).toBe(500);
    expect(sharedZw.duplicate_kg).toBe(900);
    expect(sharedZw.coverage_pct).toBeCloseTo(66.6667, 4);
    expect(sharedZw.verified_destination_diversion_pct).toBe(90);
    expect(sharedZw.certified_diversion_pct).toBeNull();
  });

  it('strips JPEG APP1/APP13 and PNG eXIf/tEXt identically between packages/adapters and base44/shared', () => {
    const jpeg = buildSyntheticJpegWithExifGps();
    const pkgJpeg = AdaptersPkg.stripJpegMetadataSegments(jpeg);
    const sharedJpeg = SharedAdapters.stripJpegMetadataSegments(jpeg);
    expect(Buffer.from(sharedJpeg).equals(Buffer.from(pkgJpeg))).toBe(true);
    expect(Buffer.from(sharedJpeg).toString('ascii')).not.toContain('Exif');
    expect(Buffer.from(sharedJpeg).toString('ascii')).not.toContain('GPS_LAT');
    expect(Buffer.from(sharedJpeg).toString('ascii')).toContain('JFIF');

    const png = buildSyntheticPngWithExifAndText();
    const pkgPng = AdaptersPkg.stripPngMetadataChunks(png);
    const sharedPng = SharedAdapters.stripPngMetadataChunks(png);
    expect(Buffer.from(sharedPng).equals(Buffer.from(pkgPng))).toBe(true);
    expect(Buffer.from(sharedPng).toString('ascii')).not.toContain('eXIf');
    expect(Buffer.from(sharedPng).toString('ascii')).not.toContain('SecretGPS');
    expect(Buffer.from(sharedPng).toString('ascii')).toContain('IHDR');

    const realJpg = new Uint8Array(
      readFileSync(path.join(REPO_ROOT, 'fixtures/synthetic/photos/01_soma_recycling_pre_good.jpg'))
    );
    expect(
      Buffer.from(SharedAdapters.stripJpegMetadataSegments(realJpg)).equals(
        Buffer.from(AdaptersPkg.stripJpegMetadataSegments(realJpg))
      )
    ).toBe(true);
  });

  it('maintains identical Watchdog threshold evaluation and utterance parsing between packages/domain and base44/shared', () => {
    const tickets = [
      {
        id: '00000000-0000-4000-8000-000000000011',
        org_id: '11111111-1111-4111-8111-111111111111',
        site_id: '33333333-3333-4333-8333-333333333333',
        ticket_number: 'WT-180',
        hauler_name: 'Recology SF',
        material_code: 'MSW',
        stream: 'trash' as const,
        raw_weight: 180,
        raw_unit: 'kg' as const,
        normalized_kg: 180,
        destination_facility: 'Transfer',
        destination_verified: false,
        ticket_status: 'pending_destination' as const,
        allocation_method: 'measured' as const,
        transfer_date: '2026-12-04',
        manifest_ref: null,
        object_id: null,
        dedupe_fingerprint: 'fp-wt-180',
        created_at: '2026-12-04T10:00:00Z',
      },
      {
        id: '00000000-0000-4000-8000-000000000012',
        org_id: '11111111-1111-4111-8111-111111111111',
        site_id: '33333333-3333-4333-8333-333333333333',
        ticket_number: 'WT-20-EST',
        hauler_name: 'Recology SF',
        material_code: 'MSW',
        stream: 'trash' as const,
        raw_weight: 50,
        raw_unit: 'kg' as const,
        normalized_kg: 50,
        destination_facility: 'Transfer',
        destination_verified: false,
        ticket_status: 'verified' as const,
        allocation_method: 'estimated' as const,
        transfer_date: '2026-12-04',
        manifest_ref: null,
        object_id: null,
        dedupe_fingerprint: 'fp-wt-est',
        created_at: '2026-12-04T11:00:00Z',
      },
      {
        id: '00000000-0000-4000-8000-000000000013',
        org_id: '11111111-1111-4111-8111-111111111111',
        site_id: '33333333-3333-4333-8333-333333333333',
        ticket_number: 'WT-20-EXACT',
        hauler_name: 'Recology SF',
        material_code: 'MSW',
        stream: 'trash' as const,
        raw_weight: 20,
        raw_unit: 'kg' as const,
        normalized_kg: 20,
        destination_facility: 'Transfer',
        destination_verified: true,
        ticket_status: 'verified' as const,
        allocation_method: 'measured' as const,
        transfer_date: '2026-12-04',
        manifest_ref: null,
        object_id: null,
        dedupe_fingerprint: 'fp-wt-20',
        created_at: '2026-12-04T12:00:00Z',
      },
    ];

    const evalInput = {
      site_id: '33333333-3333-4333-8333-333333333333',
      civil_date: '2026-12-04',
      threshold_kg: 200,
      tickets,
    };
    const pkgBoundary = DomainPkg.evaluateDailyMeasuredWeightWatchdog(evalInput);
    const sharedBoundary = SharedDomain.evaluateDailyMeasuredWeightWatchdog(evalInput);
    expect(sharedBoundary).toEqual(pkgBoundary);
    expect(sharedBoundary.observed_kg).toBe(200);
    expect(sharedBoundary.exceeded).toBe(false);
    expect(sharedBoundary.evaluation_state).toBe('within_limit');

    const dummySite = {
      id: '33333333-3333-4333-8333-333333333333',
      org_id: '11111111-1111-4111-8111-111111111111',
      vendor_account_number: 'REC-1',
      vendor_name: 'Recology SF',
      name: 'SoMa Main Plaza',
      address_line1: '450 Howard',
      city: 'San Francisco',
      state: 'CA',
      postal_code: '94105',
      customer_class: 'commercial' as const,
      has_compactor: false,
      bins_config: [],
      service_config: {
        weekend_service: false,
        excess_cardboard_basis: null,
        service_days: ['Mon'],
        evergreen_notice_days: 60,
        renewal_effective_date: null,
        credit_window_days: 30,
        proration_weight: 1,
      },
      effective_from: '2026-01-01',
      effective_to: null,
      timezone: 'America/Los_Angeles',
    };
    const p1 = DomainPkg.parseWatchdogUtterance(
      'Avísame si hoy superamos los 200 kilos de residuos en este sitio',
      [dummySite],
      dummySite.id
    );
    const p2 = SharedDomain.parseWatchdogUtterance(
      'Avísame si hoy superamos los 200 kilos de residuos en este sitio',
      [dummySite],
      dummySite.id
    );
    expect(p2).toEqual(p1);
    expect(p2.threshold_kg).toBe(200);
    expect(p2.site_id).toBe(dummySite.id);
  });
});

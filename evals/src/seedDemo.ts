import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { Pool } from 'pg';
import { LocalObjectStore, sanitizeImageDerivative } from '@veriwaste/adapters';
import { evaluateInvoiceAudit, utcIsoToLocalCivilDate } from '@veriwaste/domain';
import { extractInvoiceDeterministically } from '../../apps/worker/dist/agents/extractor.js';
import type { InvoiceFixtureManifestItem, PhotoFixtureManifestItem } from './generateFixtures.js';
import { getFixturesRoot, resolveRepoPath } from './paths.js';

function deterministicUuid(seed: string): string {
  const hex = createHash('sha256').update(`veriwaste-seed-uuid:${seed}`).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

export async function runSeedDemo(options?: {
  readonly appDatabaseUrl?: string;
  readonly migratorDatabaseUrl?: string;
  readonly objectRoot?: string;
}): Promise<{
  organizations: number;
  sites: number;
  users: number;
  photos_seeded: number;
  tickets_seeded: number;
}> {
  const appDbUrl =
    options?.appDatabaseUrl ??
    process.env.DATABASE_URL ??
    'postgres://veriwaste_app:veriwaste_app_dev@127.0.0.1:55432/veriwaste';
  const migratorDbUrl =
    options?.migratorDatabaseUrl ??
    process.env.MIGRATOR_DATABASE_URL ??
    'postgres://veriwaste_migrator:veriwaste_migrator_dev@127.0.0.1:55432/veriwaste';
  const rawObjRoot = options?.objectRoot ?? process.env.OBJECT_ROOT ?? '.local/objects';
  const objectRoot = rawObjRoot.startsWith('/') ? rawObjRoot : resolveRepoPath(rawObjRoot);

  const fixturesRoot = getFixturesRoot();
  const seedManifest = JSON.parse(
    readFileSync(join(fixturesRoot, 'seed_manifest.json'), 'utf8')
  ) as {
    organizations: Array<{
      id: string;
      slug: string;
      name: string;
      currency: string;
      timezone: string;
      retention_days: number;
      is_synthetic: boolean;
      outbound_policy: Record<string, unknown>;
    }>;
    sites: Array<{
      id: string;
      org_id: string;
      vendor_account_number: string;
      vendor_name: string;
      name: string;
      address_line1: string;
      city: string;
      state: string;
      postal_code: string;
      customer_class: string;
      has_compactor: boolean | null;
      bins_config: unknown[];
      service_config: Record<string, unknown>;
      effective_from: string;
      effective_to: string | null;
    }>;
    users: Array<{
      id: string;
      email: string;
      display_name: string;
      password_hash: string;
      org_id: string;
      role: string;
      site_grants: string[];
      partner_grants: string[];
    }>;
    vendor_masters: Array<{
      id: string;
      org_id: string;
      site_id: string | null;
      vendor_name: string;
      vendor_account_number: string;
      remit_to_name: string;
      remit_to_address: string;
      bank_routing_last4: string;
      bank_account_fingerprint: string;
      approved_recipients: string[];
      status: string;
    }>;
    contract_rules: Array<{
      id: string;
      org_id: string;
      site_id: string;
      contract_code: string;
      revision: number;
      rule_id: string;
      rule_type: string;
      page_number: number;
      clause_text: string;
      typed_rule: Record<string, unknown>;
      unit: string;
      priority: number;
      effective_from: string;
      effective_to: string | null;
      status: string;
      citation: string;
      approved_by: string | null;
    }>;
    tariff_sources: Array<{
      id: string;
      jurisdiction: string;
      provider: string;
      customer_class: string;
      allowed_url: string;
      cadence: string;
      parser_id: string;
      owner: string;
      last_status: string;
    }>;
    public_tariff_snapshots: Array<{
      id: string;
      source_id: string;
      jurisdiction: string;
      source_url: string;
      customer_class: string;
      fetched_at: string;
      effective_from: string;
      effective_to: string | null;
      raw_object_sha256: string;
      parser_version: string;
      parsed_rules: Record<string, unknown>;
      raw_content_ref: string;
      is_live: boolean;
      is_replay: boolean;
      status: string;
      reviewed_by: string;
    }>;
    emission_factors: Array<{
      material_code: string;
      treatment: string;
      factor_kgco2e_per_tonne: number;
      unit: string;
      source_name: string;
      source_year: number;
      is_synthetic: boolean;
      effective_from: string;
      effective_to: string | null;
    }>;
    service_events: Array<{
      id: string;
      org_id: string;
      site_id: string;
      bin_id: string;
      stream: string;
      scheduled_start: string;
      scheduled_end: string;
      service_date: string;
      status: string;
    }>;
    factory_template_versions: Array<{
      id: string;
      template_name: string;
      version: string;
      status: string;
      changelog: string[];
      eval_metrics: Record<string, unknown>;
    }>;
  };

  const photoManifest = JSON.parse(
    readFileSync(join(fixturesRoot, 'photos', 'manifest.json'), 'utf8')
  ) as { items: PhotoFixtureManifestItem[] };

  const ticketFile = JSON.parse(
    readFileSync(join(fixturesRoot, 'tickets', 'weight_tickets.json'), 'utf8')
  ) as {
    tickets: Array<{
      id: string;
      site_id: string;
      ticket_number: string;
      hauler_name: string;
      hauler_account_number?: string | null;
      material_code: string;
      stream: string;
      raw_weight: number;
      raw_unit: string;
      normalized_kg: number;
      normalized_kg_exact?: string | null;
      destination_facility: string;
      declared_destination?: string | null;
      verified_destination?: string | null;
      verified_treatment?: string | null;
      destination_verified: boolean;
      ticket_status?: string;
      allocation_method: string;
      transfer_date: string;
      manifest_ref: string | null;
      dedupe_fingerprint: string;
      tags: string[];
    }>;
  };

  const invoiceManifest = JSON.parse(
    readFileSync(join(fixturesRoot, 'invoices', 'manifest.json'), 'utf8')
  ) as { items: InvoiceFixtureManifestItem[] };

  const objectStore = new LocalObjectStore(objectRoot);
  const migratorPool = new Pool({ connectionString: migratorDbUrl });
  const appPool = new Pool({ connectionString: appDbUrl });

  const siteToOrg = new Map<string, string>();
  for (const s of seedManifest.sites) {
    siteToOrg.set(s.id, s.org_id);
  }

  let photosSeeded = 0;
  let ticketsSeeded = 0;

  try {
    // -----------------------------------------------------------------------
    // 1. Organizations, Sites, Users, Grants, VendorMasters, Contracts (idempotent)
    // -----------------------------------------------------------------------
    const migClient = await migratorPool.connect();
    try {
      await migClient.query('BEGIN');

      for (const org of seedManifest.organizations) {
        await migClient.query(
          `INSERT INTO organizations (
             id, slug, name, currency, timezone, retention_days, outbound_policy, is_synthetic
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             outbound_policy = EXCLUDED.outbound_policy,
             is_synthetic = EXCLUDED.is_synthetic`,
          [
            org.id,
            org.slug,
            org.name,
            org.currency,
            org.timezone,
            org.retention_days,
            JSON.stringify(org.outbound_policy),
            org.is_synthetic,
          ]
        );
      }

      for (const site of seedManifest.sites) {
        await migClient.query(
          `INSERT INTO sites (
             id, org_id, vendor_account_number, vendor_name, name, address_line1,
             city, state, postal_code, customer_class, has_compactor, bins_config,
             service_config, effective_from, effective_to
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::date, $15::date)
           ON CONFLICT (id) DO UPDATE SET
             bins_config = EXCLUDED.bins_config,
             service_config = EXCLUDED.service_config,
             has_compactor = EXCLUDED.has_compactor`,
          [
            site.id,
            site.org_id,
            site.vendor_account_number,
            site.vendor_name,
            site.name,
            site.address_line1,
            site.city,
            site.state,
            site.postal_code,
            site.customer_class,
            site.has_compactor,
            JSON.stringify(site.bins_config),
            JSON.stringify(site.service_config),
            site.effective_from,
            site.effective_to,
          ]
        );
      }

      for (const u of seedManifest.users) {
        await migClient.query(
          `INSERT INTO users (id, email, password_hash, display_name)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (id) DO UPDATE SET
             password_hash = EXCLUDED.password_hash,
             display_name = EXCLUDED.display_name`,
          [u.id, u.email, u.password_hash, u.display_name]
        );

        await migClient.query(
          `INSERT INTO memberships (id, org_id, user_id, role, status)
           VALUES ($1, $2, $3, $4, 'active')
           ON CONFLICT (org_id, user_id) DO UPDATE SET
             role = EXCLUDED.role,
             status = 'active'`,
          [deterministicUuid(`membership:${u.org_id}:${u.id}`), u.org_id, u.id, u.role]
        );

        for (const siteId of u.site_grants) {
          await migClient.query(
            `INSERT INTO site_grants (id, org_id, user_id, site_id, scope)
             VALUES ($1, $2, $3, $4, 'read_write')
             ON CONFLICT (org_id, user_id, site_id) DO NOTHING`,
            [deterministicUuid(`site-grant:${u.org_id}:${u.id}:${siteId}`), u.org_id, u.id, siteId]
          );
        }

        for (const siteId of u.partner_grants) {
          await migClient.query(
            `INSERT INTO partner_grants (id, org_id, user_id, site_id, permissions)
             VALUES ($1, $2, $3, $4, '{"rsco":true,"evidence":true}'::jsonb)
             ON CONFLICT (org_id, user_id, site_id) DO NOTHING`,
            [deterministicUuid(`partner-grant:${u.org_id}:${u.id}:${siteId}`), u.org_id, u.id, siteId]
          );
        }
      }

      for (const vm of seedManifest.vendor_masters) {
        await migClient.query(
          `INSERT INTO vendor_masters (
             id, org_id, site_id, vendor_name, vendor_account_number, remit_to_name,
             remit_to_address, bank_routing_last4, bank_account_fingerprint, approved_recipients, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (org_id, vendor_name, vendor_account_number) DO UPDATE SET
             approved_recipients = EXCLUDED.approved_recipients`,
          [
            vm.id,
            vm.org_id,
            vm.site_id,
            vm.vendor_name,
            vm.vendor_account_number,
            vm.remit_to_name,
            vm.remit_to_address,
            vm.bank_routing_last4,
            vm.bank_account_fingerprint,
            JSON.stringify(vm.approved_recipients),
            vm.status,
          ]
        );
      }

      for (const cr of seedManifest.contract_rules) {
        await migClient.query(
          `INSERT INTO contract_rules (
             id, org_id, site_id, contract_code, revision, rule_id, rule_type,
             page_number, clause_text, typed_rule, unit, priority,
             effective_from, effective_to, status, citation, approved_by, approved_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::date, $14::date, $15, $16, $17, now())
           ON CONFLICT (id) DO UPDATE SET
             priority = EXCLUDED.priority,
             typed_rule = EXCLUDED.typed_rule,
             status = EXCLUDED.status`,
          [
            cr.id,
            cr.org_id,
            cr.site_id,
            cr.contract_code,
            cr.revision,
            cr.rule_id,
            cr.rule_type,
            cr.page_number,
            cr.clause_text,
            JSON.stringify(cr.typed_rule),
            cr.unit,
            cr.priority,
            cr.effective_from,
            cr.effective_to,
            cr.status,
            cr.citation,
            cr.approved_by,
          ]
        );
      }

      for (const ts of seedManifest.tariff_sources) {
        await migClient.query(
          `INSERT INTO tariff_sources (
             id, jurisdiction, provider, customer_class, allowed_url, cadence, parser_id, owner, last_status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (jurisdiction, provider, customer_class, allowed_url) DO NOTHING`,
          [
            ts.id,
            ts.jurisdiction,
            ts.provider,
            ts.customer_class,
            ts.allowed_url,
            ts.cadence,
            ts.parser_id,
            ts.owner,
            ts.last_status,
          ]
        );
      }

      for (const ft of seedManifest.factory_template_versions) {
        await migClient.query(
          `INSERT INTO factory_template_versions (
             id, template_name, version, status, changelog, eval_metrics
           ) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (template_name, version) DO NOTHING`,
          [
            ft.id,
            ft.template_name,
            ft.version,
            ft.status,
            JSON.stringify(ft.changelog),
            JSON.stringify(ft.eval_metrics),
          ]
        );
      }

      for (const ev of seedManifest.service_events) {
        await migClient.query(
          `INSERT INTO service_events (
             id, org_id, site_id, bin_id, stream, scheduled_start, scheduled_end, service_date, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9)
           ON CONFLICT (id) DO NOTHING`,
          [
            ev.id,
            ev.org_id,
            ev.site_id,
            ev.bin_id,
            ev.stream,
            ev.scheduled_start,
            ev.scheduled_end,
            ev.service_date,
            ev.status,
          ]
        );
      }

      for (const tk of ticketFile.tickets.filter((t) => t.tags.includes('seeded'))) {
        const orgId = siteToOrg.get(tk.site_id)!;
        const res = await migClient.query(
          `INSERT INTO weight_tickets (
             id, org_id, site_id, ticket_number, hauler_name, hauler_account_number, material_code, stream,
             raw_weight, raw_unit, normalized_kg, normalized_kg_exact, destination_facility,
             declared_destination, verified_destination, verified_treatment, destination_verified,
             ticket_status, allocation_method, transfer_date, manifest_ref, dedupe_fingerprint
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20::date, $21, $22)
           ON CONFLICT (org_id, site_id, dedupe_fingerprint) DO UPDATE SET
             verified_treatment = EXCLUDED.verified_treatment,
             verified_destination = EXCLUDED.verified_destination,
             ticket_status = EXCLUDED.ticket_status,
             normalized_kg_exact = EXCLUDED.normalized_kg_exact`,
          [
            tk.id,
            orgId,
            tk.site_id,
            tk.ticket_number,
            tk.hauler_name,
            tk.hauler_account_number ?? null,
            tk.material_code,
            tk.stream,
            tk.raw_weight,
            tk.raw_unit,
            tk.normalized_kg,
            tk.normalized_kg_exact ?? String(tk.normalized_kg),
            tk.destination_facility,
            tk.declared_destination ?? tk.destination_facility,
            tk.verified_destination ?? (tk.destination_verified ? tk.destination_facility : null),
            tk.verified_treatment ?? null,
            tk.destination_verified,
            tk.ticket_status ?? (tk.destination_verified ? 'verified' : 'pending_destination'),
            tk.allocation_method,
            tk.transfer_date,
            tk.manifest_ref,
            tk.dedupe_fingerprint,
          ]
        );
        if ((res.rowCount ?? 0) > 0) ticketsSeeded += 1;
      }

      await migClient.query('COMMIT');
    } catch (err) {
      await migClient.query('ROLLBACK');
      throw err;
    } finally {
      migClient.release();
    }

    // -----------------------------------------------------------------------
    // 2. Public Tariffs & Emission Factors via veriwaste_app + admin_smartwaste SECURITY DEFINER
    // -----------------------------------------------------------------------
    const somaOrg = seedManifest.organizations.find((o) => o.slug === 'org_soma')!;
    const somaAdmin = seedManifest.users.find((u) => u.email === 'soma.admin@veriwaste.local')!;

    const appClient = await appPool.connect();
    try {
      await appClient.query('BEGIN');
      await appClient.query(
        `SELECT
           set_config('app.org_id', $1, true),
           set_config('app.user_id', $2, true),
           set_config('app.role', 'admin_smartwaste', true)`,
        [somaOrg.id, somaAdmin.id]
      );

      for (const snap of seedManifest.public_tariff_snapshots) {
        const srcLookup = await appClient.query<{ id: string }>(
          `SELECT id FROM tariff_sources WHERE allowed_url = $1 LIMIT 1`,
          [snap.source_url]
        );
        const sourceId = srcLookup.rows[0]?.id ?? snap.source_id;

        const upRes = await appClient.query<{ id: string }>(
          `SELECT upsert_public_tariff_snapshot(
             $1, $2, $3, $4, $5::timestamptz, $6::date, $7::date, $8, $9, $10::jsonb, $11, $12, $13, 'candidate'
           ) AS id`,
          [
            sourceId,
            snap.jurisdiction,
            snap.source_url,
            snap.customer_class,
            snap.fetched_at,
            snap.effective_from,
            snap.effective_to,
            snap.raw_object_sha256,
            snap.parser_version,
            JSON.stringify(snap.parsed_rules),
            snap.raw_content_ref,
            snap.is_live,
            snap.is_replay,
          ]
        );
        const snapId = upRes.rows[0]?.id;
        if (snapId) {
          await appClient.query(
            `SELECT publish_public_tariff_snapshot($1, $2)`,
            [snapId, snap.reviewed_by]
          );
        }
      }

      for (const ef of seedManifest.emission_factors) {
        await appClient.query(
          `SELECT upsert_public_emission_factor(
             $1, $2, $3, $4, $5, $6, $7, $8::date, $9::date
           )`,
          [
            ef.material_code,
            ef.treatment,
            ef.factor_kgco2e_per_tonne,
            ef.unit,
            ef.source_name,
            ef.source_year,
            ef.is_synthetic,
            ef.effective_from,
            ef.effective_to,
          ]
        );
      }

      await appClient.query('COMMIT');
    } catch (err) {
      await appClient.query('ROLLBACK');
      throw err;
    } finally {
      appClient.release();
    }

    // -----------------------------------------------------------------------
    // 3. Seed representative sample photos + golden Format B demo audit (idempotent)
    // -----------------------------------------------------------------------
    const demoPhotos = photoManifest.items.slice(0, 6);
    for (const ph of demoPhotos) {
      const orgId = siteToOrg.get(ph.site_id)!;
      const objId = deterministicUuid(`seed-photo-obj:${ph.id}`);
      const evId = deterministicUuid(`seed-photo-ev:${ph.id}`);

      const existsCheck = await migratorPool.query<{ id: string }>(
        `SELECT id FROM stored_objects WHERE id = $1`,
        [objId]
      );
      if (existsCheck.rows.length === 0) {
        const rawBytes = readFileSync(join(fixturesRoot, ph.rel_path));
        const ing = await objectStore.ingestStream({
          orgId,
          objectId: objId,
          filename: ph.filename,
          claimedMimeType: ph.mime_type,
          stream: Readable.from([rawBytes]),
        });
        const san = await sanitizeImageDerivative({
          objectRoot,
          orgId,
          objectId: objId,
          sourceBytes: rawBytes,
          mimeType: ph.mime_type,
        });

        await migratorPool.query(
          `INSERT INTO stored_objects (
             id, org_id, site_id, purpose, filename, mime_type, byte_size,
             sha256, storage_rel_path, sanitized_rel_path, gps_precision, status, created_by
           ) VALUES ($1, $2, $3, 'bin_photo', $4, $5, $6, $7, $8, $9, 'stripped', 'committed', $10)
           ON CONFLICT (id) DO NOTHING`,
          [
            objId,
            orgId,
            ph.site_id,
            ph.filename,
            ph.mime_type,
            ing.byte_size,
            ing.sha256,
            ing.storage_rel_path,
            san.sanitized_rel_path,
            somaAdmin.id,
          ]
        );
      }

      const confStatus =
        ph.tags.includes('duplicate_sha256')
          ? 'rejected_duplicate'
          : ph.quality_status !== 'ok' && ph.quality_status !== 'empty'
            ? 'abstained'
            : 'confirmed';

      const evRes = await migratorPool.query(
        `INSERT INTO bin_photo_evidence (
           id, org_id, site_id, bin_id, stream, captured_at_utc, captured_local_date,
           phase, object_id, sanitized_object_id, image_sha256, quality_status, fill_band,
           proposed_labels, confirmed_labels, confirmation_status, abstention_reason,
           expected_version, confirmed_by, confirmed_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6::timestamptz, $7::date,
           $8, $9, $9, $10, $11, $12,
           $13, $13, $14, $15,
           1, $16, now()
         )
         ON CONFLICT (id) DO NOTHING`,
        [
          evId,
          orgId,
          ph.site_id,
          ph.bin_id,
          ph.stream,
          ph.captured_at_utc,
          utcIsoToLocalCivilDate(ph.captured_at_utc, 'America/Los_Angeles'),
          ph.phase,
          objId,
          ph.sha256,
          ph.quality_status,
          ph.fill_band,
          JSON.stringify(ph.proposed_labels),
          confStatus,
          confStatus === 'abstained'
            ? `PHOTO_QUALITY_${ph.quality_status.toUpperCase()}`
            : confStatus === 'rejected_duplicate'
              ? 'EXACT_SHA256_DUPLICATE'
              : null,
          somaAdmin.id,
        ]
      );
      if ((evRes.rowCount ?? 0) > 0) photosSeeded += 1;
    }

    // Seed Format B golden invoice audit on SoMa Main Plaza (leaving Format A free for smoke upload)
    const demoInv = invoiceManifest.items.find((i) => i.id === 'inv_dev_02_golden_b');
    if (demoInv) {
      const orgId = siteToOrg.get(demoInv.site_id)!;
      const pdfObjId = deterministicUuid(`seed-inv-obj:${demoInv.id}`);
      const auditId = deterministicUuid(`seed-inv-audit:${demoInv.id}`);
      const revId = deterministicUuid(`seed-inv-rev:${demoInv.id}`);
      const lineId = deterministicUuid(`seed-inv-line1:${demoInv.id}`);
      const findingId = deterministicUuid(`seed-inv-find1:${demoInv.id}`);
      const runId = deterministicUuid(`seed-inv-run:${demoInv.id}`);

      const existingInvObj = await migratorPool.query<{ id: string; sha256: string }>(
        `SELECT id, sha256 FROM stored_objects WHERE id = $1`,
        [pdfObjId]
      );
      const pdfBytes = readFileSync(join(fixturesRoot, demoInv.rel_path));
      if (existingInvObj.rows.length === 0 || existingInvObj.rows[0]!.sha256 !== demoInv.sha256) {
        const ing = await objectStore.ingestStream({
          orgId,
          objectId: pdfObjId,
          filename: '02_golden_700_format_b_alt_typo.pdf',
          claimedMimeType: 'application/pdf',
          stream: Readable.from([pdfBytes]),
        });
        await migratorPool.query(
          `INSERT INTO stored_objects (
             id, org_id, site_id, purpose, filename, mime_type, byte_size,
             sha256, storage_rel_path, status, created_by
           ) VALUES ($1, $2, $3, 'invoice_pdf', $4, 'application/pdf', $5, $6, $7, 'committed', $8)
           ON CONFLICT (id) DO UPDATE SET
             byte_size = EXCLUDED.byte_size,
             sha256 = EXCLUDED.sha256,
             storage_rel_path = EXCLUDED.storage_rel_path`,
          [
            pdfObjId,
            orgId,
            demoInv.site_id,
            '02_golden_700_format_b_alt_typo.pdf',
            ing.byte_size,
            ing.sha256,
            ing.storage_rel_path,
            somaAdmin.id,
          ]
        );
        await migratorPool.query(
          `UPDATE invoice_revisions SET object_sha256 = $2 WHERE id = $1`,
          [revId, ing.sha256]
        );
      }

      const ext = await extractInvoiceDeterministically(pdfBytes, { replayMode: true });
      const evalRes = evaluateInvoiceAudit({
        customer_class: 'commercial',
        as_of_date: '2026-11-01',
        balance_bridge: {
          prior_balance_minor: 0,
          current_charges_minor: 70000,
          taxes_minor: 0,
          discounts_minor: 0,
          payments_minor: 0,
          credits_minor: 0,
          adjustments_minor: 0,
          total_due_minor: 70000,
          line_billed_sum_minor: 70000,
        },
        lines: [
          {
            line_id: lineId,
            line_number: 1,
            service_date: '2026-10-15',
            stream: 'recycling',
            description: 'Commercial Volumetric & Diversion',
            quantity: 42,
            unit: 'CY/wk',
            billed_minor: 70000,
            expected_minor: 60000,
            applied_base_minor: 100000,
            rule_id: 'REC_SF_DIVERSION_DISCOUNT_2026_10',
            rule_version: '1',
            finding_code: 'INSUFFICIENT_DIVERSION_DISCOUNT',
            category: 'diversion_discount',
          },
        ],
      });

      await migratorPool.query(
        `INSERT INTO invoice_audits (
           id, org_id, site_id, vendor_name, vendor_account_number, invoice_number,
           latest_revision, billing_period_start, billing_period_end, invoice_issue_date,
           total_billed_minor, total_expected_minor, total_delta_minor, status, active_run_id,
           calculation_manifest
         ) VALUES ($1, $2, $3, 'Recology SF', 'REC-SOMA-001', 'INV-SOMA-2026-1001-ALT', 1, '2026-10-01', '2026-10-31', '2026-11-01', 70000, 60000, 10000, 'ready', $4, $5)
         ON CONFLICT (id) DO NOTHING`,
        [auditId, orgId, demoInv.site_id, runId, JSON.stringify(evalRes.manifest)]
      );

      await migratorPool.query(
        `INSERT INTO invoice_revisions (
           id, org_id, audit_id, revision_number, object_id, object_sha256,
           prior_balance_minor, current_charges_minor, taxes_minor, discounts_minor,
           payments_minor, credits_minor, adjustments_minor, total_due_minor, extracted_payload, manifest
         ) VALUES ($1, $2, $3, 1, $4, $5, 0, 70000, 0, 0, 0, 0, 0, 70000, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [
          revId,
          orgId,
          auditId,
          pdfObjId,
          demoInv.sha256,
          JSON.stringify(ext.payload),
          JSON.stringify(evalRes.manifest),
        ]
      );

      await migratorPool.query(
        `INSERT INTO invoice_lines (
           id, org_id, audit_id, revision_id, line_number, service_date, stream,
           description, quantity, unit, billed_minor, expected_minor, delta_minor,
           currency, rule_id, rule_version, applied_base_minor, evidence_status, deadline_status
         ) VALUES ($1, $2, $3, $4, 1, '2026-10-15', 'recycling', 'Commercial Volumetric & Diversion', 42, 'CY/wk', 70000, 60000, 10000, 'USD', 'REC_SF_DIVERSION_DISCOUNT_2026_10', '1', 100000, 'NOT_REQUIRED', 'eligible')
         ON CONFLICT (id) DO NOTHING`,
        [lineId, orgId, auditId, revId]
      );

      await migratorPool.query(
        `INSERT INTO findings (
           id, org_id, audit_id, revision_id, line_id, finding_code, category,
           severity, possible_minor, validated_minor, status, summary, formula_text, evidence_status
         ) VALUES ($1, $2, $3, $4, $5, 'INSUFFICIENT_DIVERSION_DISCOUNT', 'diversion_discount', 'high', 10000, 10000, 'validated', 'Commercial Volumetric & Diversion: billed $700.00, expected $600.00', '100000 + 10000 - round_half_up(100000 * 0.50) = 60000', 'NOT_REQUIRED')
         ON CONFLICT (id) DO NOTHING`,
        [findingId, orgId, auditId, revId, lineId]
      );
    }

    return {
      organizations: seedManifest.organizations.length,
      sites: seedManifest.sites.length,
      users: seedManifest.users.length,
      photos_seeded: photosSeeded,
      tickets_seeded: ticketsSeeded,
    };
  } finally {
    await appPool.end();
    await migratorPool.end();
  }
}

const isDirect = process.argv[1]?.endsWith('seedDemo.js');
if (isDirect) {
  runSeedDemo()
    .then((summary) => {
      console.log('[seed-demo] Idempotent seed complete:', JSON.stringify(summary));
    })
    .catch((err) => {
      console.error('[seed-demo] FAILED:', err);
      process.exit(1);
    });
}

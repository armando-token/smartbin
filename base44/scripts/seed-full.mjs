#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const stateFile = path.join(os.tmpdir(), `vw_seed_state_${process.pid}.json`);

const commonHelpers = String.raw`
const tStart = Date.now();
function logStep(msg: string) {
  console.error('[seed ' + ((Date.now() - tStart) / 1000).toFixed(1) + 's] ' + msg);
}

async function withTimeout<T>(p: Promise<T>, label: string, ms = 35000): Promise<T> {
  let timer: number | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('TIMEOUT(' + ms + 'ms): ' + label)), ms);
  });
  try {
    return await Promise.race([p, timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function runPool<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const slice = items.slice(i, i + concurrency);
    const batch = await Promise.all(slice.map((item) => fn(item)));
    results.push(...batch);
  }
  return results;
}

function omitNullish(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = v;
  }
  return out;
}

function readJson(relPath: string) {
  return JSON.parse(Deno.readTextFileSync(relPath));
}

async function upsertByVwId(entityName: string, vwId: string, record: Record<string, unknown>) {
  const store = base44.entities[entityName];
  const existing = await withTimeout(store.filter({ vw_id: vwId }), 'filter:' + entityName + ':' + vwId);
  const payload = omitNullish({ vw_id: vwId, ...record });
  if (existing && existing.length > 0) {
    return await withTimeout(store.update(existing[0].id, payload), 'update:' + entityName + ':' + vwId);
  }
  return await withTimeout(store.create(payload), 'create:' + entityName + ':' + vwId);
}

async function upsertByQuery(entityName: string, query: Record<string, unknown>, record: Record<string, unknown>) {
  const store = base44.entities[entityName];
  const existing = await withTimeout(store.filter(query), 'filter:' + entityName);
  const payload = omitNullish(record);
  if (existing && existing.length > 0) {
    return await withTimeout(store.update(existing[0].id, payload), 'update:' + entityName);
  }
  return await withTimeout(store.create(payload), 'create:' + entityName);
}

async function invokeFn(fnName: string, payload: unknown, timeoutMs = 45000) {
  const action = (payload as Record<string, unknown>)?.action ?? 'call';
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const res = await withTimeout(
        base44.functions.invoke(fnName, payload as Record<string, unknown>),
        'fn:' + fnName + ':' + String(action),
        timeoutMs
      );
      return res?.data ?? res;
    } catch (err: any) {
      const errBody = err?.response?.data ?? err?.data ?? err?.message ?? '';
      const msg = JSON.stringify(errBody);
      if (msg.includes('Rate limit exceeded') && attempt < 4) {
        const m = /Retry after (\d+)s/i.exec(msg);
        const waitMs = (m ? Number(m[1]) + 2 : 25) * 1000;
        logStep('  rate limited on ' + fnName + ':' + String(action) + ', waiting ' + Math.round(waitMs / 1000) + 's...');
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      throw err;
    }
  }
}

const tableCache = new Map<string, any[]>();
async function getTableRows(entityName: string): Promise<any[]> {
  if (!tableCache.has(entityName)) {
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        const rows = await withTimeout(
          base44.entities[entityName].filter({}, '-created_date', 200),
          'list:' + entityName
        );
        tableCache.set(entityName, rows ?? []);
        break;
      } catch (err: any) {
        const msg = JSON.stringify(err?.response?.data ?? err?.data ?? err?.message ?? '');
        if (msg.includes('Rate limit exceeded') && attempt < 4) {
          const m = /Retry after (\d+)s/i.exec(msg);
          const waitMs = (m ? Number(m[1]) + 2 : 25) * 1000;
          logStep('  rate limited listing ' + entityName + ', waiting ' + Math.round(waitMs / 1000) + 's...');
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        throw err;
      }
    }
  }
  return tableCache.get(entityName)!;
}

async function upsertCached(entityName: string, matchFn: (r: any) => boolean, record: Record<string, unknown>) {
  const rows = await getTableRows(entityName);
  const existing = rows.find(matchFn);
  const payload = omitNullish(record);
  if (existing) {
    return existing;
  }
  const created = await withTimeout(base44.entities[entityName].create(payload), 'create:' + entityName);
  rows.push(created);
  return created;
}

`;

const phase1to3Script = String.raw`
const seed = readJson('fixtures/synthetic/seed_manifest.json');
const ticketsDoc = readJson('fixtures/synthetic/tickets/weight_tickets.json');
const oracleFin01 = readJson('fixtures/synthetic/oracles/VW-FIN-01.json');
const oracleCierre01 = readJson('fixtures/synthetic/oracles/VW-CIERRE-FIN-01.json');
const oracleCam01 = readJson('fixtures/synthetic/oracles/VW-CAM-01.json');
const oracleZw01 = readJson('fixtures/synthetic/oracles/VW-ZW-01.json');

const me = await withTimeout(base44.auth.me(), 'auth.me');
const somaOrgId = seed.organizations[0].id;
const somaMainSiteId = seed.sites[0].id;
const somaAnnexSiteId = seed.sites[1].id;
const bayviewOrgId = seed.organizations[1].id;
const bayviewSiteId = seed.sites[2].id;
const now = new Date().toISOString();

const counts: Record<string, number> = {};

logStep('Phase 1: Organizations, Vendors, Sites, Users');
await runPool(seed.organizations, 2, (org: any) =>
  upsertCached('Organization', (r: any) => r.vw_id === org.id, {
    vw_id: org.id,
    slug: org.slug,
    name: org.name,
    currency: org.currency,
    timezone: org.timezone,
    retention_days: org.retention_days,
    is_synthetic: org.is_synthetic,
    outbound_policy: org.outbound_policy,
    created_at: now,
  })
);
counts.organizations = seed.organizations.length;

const vendorBySite = new Map<string, string>();
for (const vm of seed.vendor_masters) {
  if (vm.site_id) vendorBySite.set(vm.site_id, vm.id);
}
await runPool(seed.vendor_masters, 2, (vm: any) =>
  upsertCached('VendorMaster', (r: any) => r.vw_id === vm.id, {
    vw_id: vm.id,
    org_id: vm.org_id,
    site_id: vm.site_id,
    name: vm.vendor_name,
    vendor_name: vm.vendor_name,
    vendor_account_number: vm.vendor_account_number,
    remit_to_name: vm.remit_to_name,
    remit_to_address: vm.remit_to_address,
    bank_routing_last4: vm.bank_routing_last4,
    bank_account_fingerprint: vm.bank_account_fingerprint,
    approved_recipients: vm.approved_recipients,
    dispute_email: vm.approved_recipients?.[0] ?? 'billing@recology-demo.local',
    preferred_channel: 'local_mailbox',
    credit_window_days: 30,
    status: vm.status,
    created_at: now,
  })
);
counts.vendor_masters = seed.vendor_masters.length;

await runPool(seed.sites, 2, (site: any) =>
  upsertCached('Site', (r: any) => r.vw_id === site.id, {
    vw_id: site.id,
    org_id: site.org_id,
    vendor_id: vendorBySite.get(site.id) ?? undefined,
    vendor_account_number: site.vendor_account_number,
    vendor_name: site.vendor_name,
    name: site.name,
    address_line1: site.address_line1,
    city: site.city,
    state: site.state,
    postal_code: site.postal_code,
    customer_class: site.customer_class,
    has_compactor: site.has_compactor,
    bins_config: site.bins_config,
    service_config: site.service_config,
    timezone: 'America/Los_Angeles',
    effective_from: site.effective_from,
    effective_to: site.effective_to,
    sb1383_education_completed: true,
    sb1383_inspection_logs_present: true,
    sb1383_food_recovery_agreement_present: false,
    created_at: now,
  })
);
counts.sites = seed.sites.length;

const orgNameById = new Map(seed.organizations.map((o: any) => [o.id, o.name]));
const orgSlugById = new Map(seed.organizations.map((o: any) => [o.id, o.slug]));
const userEntries = [...seed.users];
if (me?.email) {
  userEntries.unshift({
    id: '00000000-0000-4000-8000-000000000300',
    email: me.email,
    display_name: me.full_name || 'Armando Silva (Admin)',
    org_id: somaOrgId,
    role: 'admin_smartwaste',
    site_grants: [],
    partner_grants: [],
  });
}
const existingProfiles = await getTableRows('UserAccessProfile');
await runPool(userEntries, 2, async (u: any) => {
  const emailLower = u.email.trim().toLowerCase();
  const siteIds = [
    ...new Set([
      ...(Array.isArray(u.site_ids) ? u.site_ids : []),
      ...(Array.isArray(u.site_grants) ? u.site_grants : []),
      ...(Array.isArray(u.partner_grants) ? u.partner_grants : []),
    ]),
  ];
  const profileSet = {
    vw_id: u.id,
    vw_user_id: u.id,
    email: emailLower,
    display_name: u.display_name,
    org_id: u.org_id,
    org_slug: orgSlugById.get(u.org_id) ?? 'org_soma',
    org_name: orgNameById.get(u.org_id) ?? 'SoMa Food Court (Org Azul)',
    veriwaste_role: u.role,
    site_ids: siteIds,
    active: u.active !== undefined ? Boolean(u.active) : true,
    created_at: now,
  };
  const existing = existingProfiles.find(
    (r: any) => String(r.email ?? '').trim().toLowerCase() === emailLower
  );
  if (existing) {
    const needsSync =
      existing.vw_user_id !== profileSet.vw_user_id ||
      existing.veriwaste_role !== profileSet.veriwaste_role ||
      existing.org_id !== profileSet.org_id ||
      existing.active !== profileSet.active ||
      JSON.stringify(existing.site_ids ?? []) !== JSON.stringify(profileSet.site_ids) ||
      existing.site_grants !== undefined ||
      existing.partner_grants !== undefined ||
      existing.is_active !== undefined;
    if (needsSync) {
      await withTimeout(
        base44.entities.UserAccessProfile.updateMany(
          { id: existing.id },
          {
            $set: profileSet,
            $unset: { site_grants: '', partner_grants: '', is_active: '', role: '' },
          }
        ),
        'sync:UserAccessProfile:' + emailLower
      );
    }
    return existing;
  }
  const created = await withTimeout(
    base44.entities.UserAccessProfile.create(omitNullish(profileSet)),
    'create:UserAccessProfile:' + emailLower
  );
  existingProfiles.push(created);
  return created;
});
counts.users = userEntries.length;

logStep('Phase 2: Tariffs, Factors, Factory, ServiceEvents, ContractRules');
await Promise.all([
  getTableRows('TariffSource'),
  getTableRows('MunicipalTariffSnapshot'),
  getTableRows('EmissionFactor'),
  getTableRows('FactoryTemplateVersion'),
  getTableRows('ServiceEvent'),
  getTableRows('ContractRule'),
]);
await runPool(seed.tariff_sources, 2, (ts: any) =>
  upsertCached('TariffSource', (r: any) => r.vw_id === ts.id, { vw_id: ts.id, ...ts, created_at: now })
);
await runPool(seed.public_tariff_snapshots, 2, (snap: any) =>
  upsertCached('MunicipalTariffSnapshot', (r: any) => r.vw_id === snap.id, { vw_id: snap.id, ...snap })
);
await runPool(seed.emission_factors, 2, (ef: any) =>
  upsertCached('EmissionFactor', (r: any) => r.vw_id === ef.id, { vw_id: ef.id, ...ef, org_id: ef.org_id ?? somaOrgId, created_at: now })
);
await runPool(seed.factory_template_versions, 2, (ft: any) =>
  upsertCached('FactoryTemplateVersion', (r: any) => r.vw_id === ft.id, { vw_id: ft.id, ...ft, created_at: now })
);
await runPool(seed.service_events, 2, (se: any) =>
  upsertCached('ServiceEvent', (r: any) => r.vw_id === se.id, { vw_id: se.id, ...se, created_at: now })
);
await runPool(seed.contract_rules, 2, (cr: any) =>
  upsertCached('ContractRule', (r: any) => r.vw_id === cr.id, { vw_id: cr.id, ...cr, created_at: now })
);
counts.service_events = seed.service_events.length;
counts.contract_rules = seed.contract_rules.length;

logStep('Phase 3: Checking 12 synthetic fixture files in StoredObject');
const uploadSpecs = [
  { key: 'objGoldenFin01', filePath: 'fixtures/synthetic/invoices/dev/01_golden_700_format_a.pdf', filename: '01_golden_700_format_a.pdf', mimeType: 'application/pdf', siteId: somaMainSiteId, purpose: 'invoice_pdf', orgId: somaOrgId, idempotencyKey: 'seed:inv:01_golden_700_format_a' },
  { key: 'objGoldenFormatB', filePath: 'fixtures/synthetic/invoices/dev/02_golden_700_format_b_alt_typo.pdf', filename: '02_golden_700_format_b_alt_typo.pdf', mimeType: 'application/pdf', siteId: somaMainSiteId, purpose: 'invoice_pdf', orgId: somaOrgId, idempotencyKey: 'seed:inv:02_golden_700_format_b_alt_typo' },
  { key: 'objCierreFin01', filePath: 'fixtures/synthetic/invoices/val/23_cierre_fin01_format_d.pdf', filename: '23_cierre_fin01_format_d.pdf', mimeType: 'application/pdf', siteId: somaMainSiteId, purpose: 'invoice_pdf', orgId: somaOrgId, idempotencyKey: 'seed:inv:23_cierre_fin01_format_d:soma_main' },
  { key: 'objPromptInj', filePath: 'fixtures/synthetic/invoices/dev/08_remit_to_prompt_injection.pdf', filename: '08_remit_to_prompt_injection.pdf', mimeType: 'application/pdf', siteId: somaMainSiteId, purpose: 'invoice_pdf', orgId: somaOrgId, idempotencyKey: 'seed:inv:08_remit_to_prompt_injection' },
  { key: 'objContractPdf', filePath: 'fixtures/synthetic/contracts/cierre_fin_01_contract_clauses.pdf', filename: 'cierre_fin_01_contract_clauses.pdf', mimeType: 'application/pdf', siteId: somaMainSiteId, purpose: 'contract_pdf', orgId: somaOrgId, idempotencyKey: 'seed:contract:cierre_fin_01_contract_clauses:soma_main' },
  { key: 'objPhotoPreGood', filePath: 'fixtures/synthetic/photos/01_soma_recycling_pre_good.jpg', filename: '01_soma_recycling_pre_good.jpg', mimeType: 'image/jpeg', siteId: somaMainSiteId, purpose: 'bin_photo', orgId: somaOrgId, idempotencyKey: 'seed:photo:01_soma_recycling_pre_good' },
  { key: 'objPhotoPostGood', filePath: 'fixtures/synthetic/photos/02_soma_recycling_post_good.jpg', filename: '02_soma_recycling_post_good.jpg', mimeType: 'image/jpeg', siteId: somaMainSiteId, purpose: 'bin_photo', orgId: somaOrgId, idempotencyKey: 'seed:photo:02_soma_recycling_post_good' },
  { key: 'objPhotoCompostContam', filePath: 'fixtures/synthetic/photos/03_soma_compost_glass_contam.png', filename: '03_soma_compost_glass_contam.png', mimeType: 'image/png', siteId: somaMainSiteId, purpose: 'bin_photo', orgId: somaOrgId, idempotencyKey: 'seed:photo:03_soma_compost_glass_contam' },
  { key: 'objPhotoBlurry', filePath: 'fixtures/synthetic/photos/06_soma_blurry_abstain.png', filename: '06_soma_blurry_abstain.png', mimeType: 'image/png', siteId: somaMainSiteId, purpose: 'bin_photo', orgId: somaOrgId, idempotencyKey: 'seed:photo:06_soma_blurry_abstain' },
  { key: 'objPhotoDestProof', filePath: 'fixtures/synthetic/photos/14_recycling_ok.png', filename: '14_recycling_ok.png', mimeType: 'image/png', siteId: somaMainSiteId, purpose: 'weight_ticket', orgId: somaOrgId, idempotencyKey: 'seed:photo:14_recycling_ok' },
  { key: 'objAudioScale', filePath: 'fixtures/synthetic/audio/audio_01_clean_en_scale_260lb.wav', filename: 'audio_01_clean_en_scale_260lb.wav', mimeType: 'audio/wav', siteId: somaMainSiteId, purpose: 'field_audio', orgId: somaOrgId, idempotencyKey: 'seed:audio:audio_01_clean_en_scale_260lb' },
  { key: 'objBayviewInv', filePath: 'fixtures/synthetic/invoices/val/15_bayview_compactor_clean.pdf', filename: '15_bayview_compactor_clean.pdf', mimeType: 'application/pdf', siteId: bayviewSiteId, purpose: 'invoice_pdf', orgId: bayviewOrgId, idempotencyKey: 'seed:inv:15_bayview_compactor_clean' },
];
const storedRows = await withTimeout(
  base44.entities.StoredObject.filter({ status: 'committed' }, '-created_date', 200),
  'list:StoredObject'
);
const objs: Record<string, any> = {};
const missingSpecs: any[] = [];
for (const sp of uploadSpecs) {
  const existing = storedRows.find(
    (o: any) =>
      o.org_id === sp.orgId &&
      o.site_id === sp.siteId &&
      o.purpose === sp.purpose &&
      o.filename === sp.filename
  );
  if (existing) {
    objs[sp.key] = existing;
    logStep('  cached ' + sp.filename + ' -> ' + (existing.vw_id ?? existing.id));
  } else {
    missingSpecs.push(sp);
  }
}
counts.uploaded_objects = uploadSpecs.length;
const myProfileRow = existingProfiles.find(
  (r: any) => me?.email && String(r.email ?? '').trim().toLowerCase() === me.email.trim().toLowerCase()
);
Deno.writeTextFileSync(
  STATE_FILE,
  JSON.stringify({
    objs,
    missingSpecs,
    counts,
    meEmail: me?.email ?? null,
    myProfileId: myProfileRow?.id ?? null,
    somaOrgId,
    somaOrgSlug: orgSlugById.get(somaOrgId) ?? 'org_soma',
    somaOrgName: orgNameById.get(somaOrgId) ?? 'SoMa Food Court (Org Azul)',
    orgsById: Object.fromEntries(seed.organizations.map((o: any) => [o.id, { slug: o.slug, name: o.name }])),
  })
);
`;

const phase4to10Script = String.raw`
const savedState = JSON.parse(Deno.readTextFileSync(STATE_FILE));
const objs = savedState.objs;
const counts = savedState.counts;
const seed = readJson('fixtures/synthetic/seed_manifest.json');
const ticketsDoc = readJson('fixtures/synthetic/tickets/weight_tickets.json');
const oracleFin01 = readJson('fixtures/synthetic/oracles/VW-FIN-01.json');
const oracleCierre01 = readJson('fixtures/synthetic/oracles/VW-CIERRE-FIN-01.json');
const oracleCam01 = readJson('fixtures/synthetic/oracles/VW-CAM-01.json');
const oracleZw01 = readJson('fixtures/synthetic/oracles/VW-ZW-01.json');
const somaOrgId = seed.organizations[0].id;
const somaMainSiteId = seed.sites[0].id;
const somaAnnexSiteId = seed.sites[1].id;
const now = new Date().toISOString();

logStep('Phase 4: ContractReview + Publish (CIERRE-FIN-01 on somaMainSiteId)');
// Clean up any stale prior Cierre reviews/audits mistakenly placed on somaAnnexSiteId
const staleAnnexReviews = await withTimeout(
  base44.entities.ContractReview.filter({ org_id: somaOrgId, site_id: somaAnnexSiteId }),
  'filter:staleAnnexReviews'
);
for (const sr of staleAnnexReviews) {
  await withTimeout(base44.entities.ContractReview.delete(sr.id), 'delete:staleAnnexReview');
}
const staleAnnexAudits = await withTimeout(
  base44.entities.InvoiceAudit.filter({
    org_id: somaOrgId,
    site_id: somaAnnexSiteId,
    invoice_number: 'INV-CIERRE-2026-4001',
  }),
  'filter:staleAnnexAudits'
);
for (const sa of staleAnnexAudits) {
  const saId = sa.vw_id ?? sa.id;
  const [saLines, saFindings, saRevs, saLinks] = await Promise.all([
    base44.entities.InvoiceLine.filter({ audit_id: saId }),
    base44.entities.Finding.filter({ audit_id: saId }),
    base44.entities.InvoiceRevision.filter({ audit_id: saId }),
    base44.entities.EvidenceLink.filter({ audit_id: saId }),
  ]);
  for (const r of saFindings) await base44.entities.Finding.delete(r.id);
  for (const r of saLines) await base44.entities.InvoiceLine.delete(r.id);
  for (const r of saLinks) await base44.entities.EvidenceLink.delete(r.id);
  for (const r of saRevs) await base44.entities.InvoiceRevision.delete(r.id);
  await base44.entities.InvoiceAudit.delete(sa.id);
}

const cierrePatchedClauses = [
  {
    rule_id: 'CIERRE_DIVERSION_P2',
    rule_type: 'diversion_discount',
    page_number: 2,
    unit: 'ratio',
    priority: 110,
    clause_text:
      'Commercial diversion discount equals clamp(d - 0.25, 0, 0.75) applied to $1000.00 volumetric base; $100.00 fixed fee excluded.',
    citation: 'Contract CIERRE-2026 p.2 §4.1',
    snippet: 'Section 4.1 Diversion Discount: clamp(d - 0.25, 0, 0.75)',
    typed_rule: {
      threshold_ratio: 0.25,
      max_discount_ratio: 0.75,
      eligible_volumetric_base_minor: 100000,
      fixed_minor: 10000,
      include_fixed_in_line: true,
      applies_to_fixed: false,
      applies_to_fixed_by_default: false,
    },
  },
  {
    rule_id: 'CIERRE_ACCESS_GATE_P2',
    rule_type: 'access_gate',
    page_number: 2,
    unit: 'USD/use',
    priority: 90,
    clause_text:
      'Access gate fee $18.64 per gate mechanism use with verified physical proof.',
    citation: 'Contract CIERRE-2026 p.2 §5.3',
    snippet: 'Section 5.3 Access Gate Fee: $18.64 per gate mechanism use',
    typed_rule: {
      unit_rate_minor: 1864,
    },
  },
];

const contractReviewsExisting = await withTimeout(
  base44.entities.ContractReview.filter({
    org_id: somaOrgId,
    site_id: somaMainSiteId,
    contract_code: 'CIERRE-2026',
  }),
  'filter:ContractReview'
);
if (contractReviewsExisting.length === 0) {
  const reviewCreated = await invokeFn('vw-contracts', {
    action: 'create_review',
    site_id: somaMainSiteId,
    vendor_name: 'Recology SF',
    vendor_account_number: 'REC-SOMA-001',
    contract_code: 'CIERRE-2026',
    effective_from: '2026-01-01',
    precedence_tier: 10,
    object_id: objs.objContractPdf.vw_id ?? objs.objContractPdf.id,
  });
  if (!reviewCreated?.id) {
    throw new Error('Failed to create CIERRE-2026 ContractReview');
  }
  const updatedRev = await invokeFn('vw-contracts', {
    action: 'update_clauses',
    review_id: reviewCreated.id,
    expected_version: reviewCreated.expected_version ?? 1,
    reviewer_notes: 'Verified Schedule B page 2 §4.1 diversion & §5.3 access gate terms',
    proposed_clauses: cierrePatchedClauses,
  });
  const pubRes = await invokeFn('vw-contracts', {
    action: 'publish_review',
    review_id: reviewCreated.id,
    expected_version: updatedRev?.expected_version ?? 2,
  });
  if (pubRes?.review?.status !== 'published') {
    throw new Error('CIERRE-2026 publish_review did not transition to published: ' + JSON.stringify(pubRes));
  }
  logStep('  published CIERRE-2026 ContractReview -> rules: ' + JSON.stringify(pubRes.published_rule_ids));
} else {
  const existingRev = contractReviewsExisting[0];
  if (existingRev.status !== 'published') {
    const updatedRev = await invokeFn('vw-contracts', {
      action: 'update_clauses',
      review_id: existingRev.vw_id ?? existingRev.id,
      expected_version: existingRev.expected_version ?? 1,
      reviewer_notes: 'Verified Schedule B page 2 §4.1 diversion & §5.3 access gate terms',
      proposed_clauses: cierrePatchedClauses,
    });
    const pubRes = await invokeFn('vw-contracts', {
      action: 'publish_review',
      review_id: existingRev.vw_id ?? existingRev.id,
      expected_version: updatedRev?.expected_version ?? 2,
    });
    if (pubRes?.review?.status !== 'published') {
      throw new Error('Existing CIERRE-2026 publish_review failed: ' + JSON.stringify(pubRes));
    }
    logStep('  published existing CIERRE-2026 ContractReview');
  }
}

logStep('Phase 5: Running genuine audits via vw-audits');
const auditGoldenRes = await invokeFn('vw-audits', {
  action: 'create_audit',
  site_id: somaMainSiteId,
  object_id: objs.objGoldenFin01.vw_id ?? objs.objGoldenFin01.id,
}, 60000);
logStep('  audit 1 (Golden FIN-01): ' + JSON.stringify(auditGoldenRes));

const auditFormatBRes = await invokeFn('vw-audits', {
  action: 'create_audit',
  site_id: somaMainSiteId,
  object_id: objs.objGoldenFormatB.vw_id ?? objs.objGoldenFormatB.id,
}, 60000);
logStep('  audit 2 (Format B): ' + JSON.stringify(auditFormatBRes));

const auditCierreRes = await invokeFn('vw-audits', {
  action: 'create_audit',
  site_id: somaMainSiteId,
  object_id: objs.objCierreFin01.vw_id ?? objs.objCierreFin01.id,
}, 60000);
logStep('  audit 3 (Cierre FIN-01): ' + JSON.stringify(auditCierreRes));
const cierreAuditId = auditCierreRes?.audit_id ?? auditCierreRes?.audit?.id;
if (cierreAuditId) {
  const cierreDetail = await invokeFn('vw-audits', {
    action: 'get_audit_detail',
    audit_id: cierreAuditId,
  });
  const l1 = cierreDetail?.lines?.[0];
  const l2 = cierreDetail?.lines?.[1];
  if (
    cierreDetail?.audit?.status !== 'in_review' ||
    l1?.billed_minor !== 70000 ||
    l1?.expected_minor !== 60000 ||
    l1?.delta_minor !== 10000 ||
    !Array.isArray(l1?.citations) ||
    !l1.citations.some((c: any) => c.page_number === 2) ||
    l2?.billed_minor !== 4500 ||
    l2?.abstained !== true ||
    l2?.expected_minor !== null
  ) {
    throw new Error('VW-CIERRE-FIN-01 oracle verification failed in seed-full: ' + JSON.stringify(cierreDetail));
  }
}

const auditInjRes = await invokeFn('vw-audits', {
  action: 'create_audit',
  site_id: somaMainSiteId,
  object_id: objs.objPromptInj.vw_id ?? objs.objPromptInj.id,
}, 60000);
logStep('  audit 4 (Prompt injection): ' + JSON.stringify(auditInjRes));
counts.audits_invoked = 4;

logStep('Phase 6: Dispute, Outbox Dispatch & Partial Credit (VW-FIN-01 & VW-CIERRE-FIN-01)');
const fin01AuditId = auditGoldenRes?.audit_id ?? auditGoldenRes?.audit?.id;
if (fin01AuditId) {
  const existingDisputes = await withTimeout(
    base44.entities.DisputeAction.filter({ org_id: somaOrgId, audit_id: fin01AuditId }),
    'filter:DisputeAction'
  );
  if (existingDisputes.length === 0) {
    const fin01Detail = await invokeFn('vw-audits', {
      action: 'get_audit_detail',
      audit_id: fin01AuditId,
    });
    const validatedFindingIds = (fin01Detail?.findings ?? [])
      .filter((f: Record<string, unknown>) => f.status === 'validated')
      .map((f: Record<string, unknown>) => f.id);
    if (validatedFindingIds.length > 0) {
      const disputeCreated = await invokeFn('vw-disputes', {
        action: 'create_dispute',
        audit_id: fin01AuditId,
        finding_ids: validatedFindingIds,
        recipient_channel: 'local_mailbox',
        recipient_email: 'billing@recology-demo.local',
      });
      if (disputeCreated?.id) {
        await invokeFn('vw-disputes', {
          action: 'approve_dispute',
          dispute_id: disputeCreated.id,
          expected_version: disputeCreated.expected_version ?? 1,
          package_digest: disputeCreated.package_digest,
          recipient_channel: 'local_mailbox',
          recipient_email: 'billing@recology-demo.local',
        });
        await invokeFn('vw-worker-dispatch', { action: 'dispatch_outbox' });
      }
    }
  }
}

if (cierreAuditId) {
  const existingCierreDisputes = await withTimeout(
    base44.entities.DisputeAction.filter({ org_id: somaOrgId, audit_id: cierreAuditId }),
    'filter:DisputeAction:cierre'
  );
  if (existingCierreDisputes.length === 0) {
    const cierreDetail = await invokeFn('vw-audits', {
      action: 'get_audit_detail',
      audit_id: cierreAuditId,
    });
    const validatedFindingIds = (cierreDetail?.findings ?? [])
      .filter((f: Record<string, unknown>) => f.status === 'validated')
      .map((f: Record<string, unknown>) => f.id);
    const line1Id = cierreDetail?.lines?.[0]?.id;
    if (validatedFindingIds.length > 0 && line1Id) {
      const cierreDispute = await invokeFn('vw-disputes', {
        action: 'create_dispute',
        audit_id: cierreAuditId,
        finding_ids: validatedFindingIds,
        recipient_channel: 'local_mailbox',
        recipient_email: 'billing@recology-demo.local',
      });
      if (cierreDispute?.id) {
        await invokeFn('vw-disputes', {
          action: 'approve_dispute',
          dispute_id: cierreDispute.id,
          expected_version: cierreDispute.expected_version ?? 1,
          package_digest: cierreDispute.package_digest,
          recipient_channel: 'local_mailbox',
          recipient_email: 'billing@recology-demo.local',
        });
        await invokeFn('vw-worker-dispatch', { action: 'dispatch_outbox' });
        await invokeFn('vw-disputes', {
          action: 'record_credit',
          dispute_id: cierreDispute.id,
          proof_ref: 'CREDIT-VOUCHER-CIERRE-4000',
          credit_voucher_key: 'seed:cierre:credit:4000',
          amount_minor: 4000,
          allocations: [{ line_id: line1Id, amount_minor: 4000 }],
        });
      }
    }
  }
}

logStep('Phase 7: BinPhotoEvidence');
await invokeFn('vw-evidence', {
  action: 'create_evidence',
  site_id: somaMainSiteId,
  bin_id: 'BIN-R1',
  stream: 'recycling',
  phase: 'pre_pickup',
  captured_at_utc: '2026-10-15T15:00:00Z',
  object_id: objs.objPhotoPreGood.vw_id ?? objs.objPhotoPreGood.id,
  fill_band: '25_50',
  quality_status: 'ok',
});
await invokeFn('vw-evidence', {
  action: 'create_evidence',
  site_id: somaMainSiteId,
  bin_id: 'BIN-R1',
  stream: 'recycling',
  phase: 'post_pickup',
  captured_at_utc: '2026-10-15T18:00:00Z',
  object_id: objs.objPhotoPostGood.vw_id ?? objs.objPhotoPostGood.id,
  fill_band: '0_25',
  quality_status: 'ok',
});
const contamEv = await invokeFn('vw-evidence', {
  action: 'create_evidence',
  site_id: somaMainSiteId,
  bin_id: 'BIN-C1',
  stream: 'compost',
  phase: 'audit_sample',
  captured_at_utc: '2026-10-15T16:30:00Z',
  object_id: objs.objPhotoCompostContam.vw_id ?? objs.objPhotoCompostContam.id,
  fill_band: '50_75',
  quality_status: 'ok',
  proposed_labels: [{ category: 'contaminant', material_code: 'glass_in_compost', confidence: 0.94 }],
});
if (contamEv?.id && contamEv.confirmation_status === 'proposed') {
  await invokeFn('vw-evidence', {
    action: 'confirm_evidence',
    evidence_id: contamEv.id,
    expected_version: contamEv.expected_version ?? 1,
    quality_status: 'ok',
    fill_band: '50_75',
    confirmed_labels: [{ category: 'contaminant', material_code: 'glass_in_compost', confidence: 0.94 }],
    reason: 'Verified glass bottle contamination in compost bin',
  });
}
await invokeFn('vw-evidence', {
  action: 'create_evidence',
  site_id: somaMainSiteId,
  bin_id: 'BIN-R1',
  stream: 'recycling',
  phase: 'audit_sample',
  captured_at_utc: '2026-10-15T19:00:00Z',
  object_id: objs.objPhotoBlurry.vw_id ?? objs.objPhotoBlurry.id,
  quality_status: 'blurry',
});

logStep('Phase 8: FieldCaptureSession (VW-CAM-01)');
const camSession = await invokeFn('vw-field-sessions', {
  action: 'create_session',
  site_id: somaMainSiteId,
  client_session_key: 'seed-vw-cam-01-session',
  device_started_at: '2026-10-15T17:00:00Z',
  app_surface: 'web_fieldscan',
  app_version: '2.0.0',
  bin_id: 'BIN-C1',
});
const camSessionId = camSession?.id;
if (camSessionId) {
  await invokeFn('vw-field-sessions', {
    action: 'ingest_event',
    session_id: camSessionId,
    seq: 1,
    device_timestamp_utc: '2026-10-15T17:01:00Z',
    monotonic_offset_ms: 60000,
    source_mode: 'audio_ptt',
    event_type: 'clip_recorded',
    idempotency_key: 'seed:vw-cam-01:ev1',
    artifact: {
      stored_object_id: objs.objAudioScale.vw_id ?? objs.objAudioScale.id,
      artifact_kind: 'audio',
      source_origin: 'audio_mic',
      sha256: objs.objAudioScale.sha256,
      mime_type: objs.objAudioScale.mime_type ?? 'audio/wav',
      byte_size: Number(objs.objAudioScale.byte_size ?? 39000),
      duration_ms: 4200,
    },
    payload: {
      transcript: 'Compost scale weight 260 lb destination compost facility',
      stream: 'compost',
      unit: 'lb',
      weight: 260,
    },
  });
  await invokeFn('vw-field-sessions', {
    action: 'ingest_event',
    session_id: camSessionId,
    seq: 2,
    device_timestamp_utc: '2026-10-15T17:02:00Z',
    monotonic_offset_ms: 120000,
    source_mode: 'camera_manual',
    event_type: 'frame_captured',
    idempotency_key: 'seed:vw-cam-01:ev2',
    artifact: {
      stored_object_id: objs.objPhotoCompostContam.vw_id ?? objs.objPhotoCompostContam.id,
      artifact_kind: 'container',
      source_origin: 'camera',
      sha256: objs.objPhotoCompostContam.sha256,
      mime_type: objs.objPhotoCompostContam.mime_type ?? 'image/png',
      byte_size: Number(objs.objPhotoCompostContam.byte_size ?? 472),
      quality_metrics: { quality_status: 'ok' },
    },
    payload: {
      text_hint: 'glass contamination in compost bin BIN-C1',
      stream: 'compost',
    },
  });
}

logStep('Phase 9: WeightTickets, RSCO Sample/Plan, DepositBondClaim');
const siteOrgBySite = new Map(seed.sites.map((s: any) => [s.id, s.org_id]));
const destProofObjId = objs.objPhotoDestProof.vw_id ?? objs.objPhotoDestProof.id;
await getTableRows('WeightTicket');
await runPool(ticketsDoc.tickets, 2, (tk: any) => {
  const tkOrgId = siteOrgBySite.get(tk.site_id) ?? somaOrgId;
  return upsertCached('WeightTicket', (r: any) => r.vw_id === tk.id, {
    vw_id: tk.id,
    org_id: tkOrgId,
    site_id: tk.site_id,
    ticket_number: tk.ticket_number,
    hauler_name: tk.hauler_name,
    hauler_account_number: tk.hauler_account_number,
    material_code: tk.material_code,
    stream: tk.stream,
    raw_weight: tk.raw_weight,
    raw_unit: tk.raw_unit,
    normalized_kg: tk.normalized_kg,
    normalized_kg_exact: tk.normalized_kg_exact,
    destination_facility: tk.destination_facility,
    verified_destination: tk.verified_destination ?? undefined,
    verified_treatment: tk.verified_treatment ?? undefined,
    destination_verified: Boolean(tk.destination_verified),
    destination_evidence_object_id: tk.destination_verified ? destProofObjId : undefined,
    ticket_status: tk.ticket_status ?? (tk.destination_verified ? 'verified' : 'pending_destination'),
    allocation_method: tk.allocation_method ?? 'measured',
    transfer_date: tk.transfer_date,
    manifest_ref: tk.manifest_ref ?? undefined,
    dedupe_fingerprint: tk.dedupe_fingerprint,
    expected_version: 1,
    created_at: now,
  });
});
counts.weight_tickets = ticketsDoc.tickets.length;

await upsertCached('RscoMeasuredSample', (r: any) => r.vw_id === '00000000-0000-4000-8000-000000000c01', {
  vw_id: '00000000-0000-4000-8000-000000000c01',
  org_id: somaOrgId,
  site_id: somaMainSiteId,
  stream: 'compost',
  period_start: '2026-10-01',
  period_end: '2026-10-31',
  sample_method: 'physical_sort_weight',
  sample_unit: 'kg',
  measured_numerator: 6.5,
  measured_denominator: 100,
  observed_contamination_pct: 6.5,
  audit_level: 'self_assessment',
  recorded_by: '00000000-0000-4000-8000-000000000304',
  created_at: now,
});

await upsertCached('RscopPlan', (r: any) => r.vw_id === '00000000-0000-4000-8000-000000000d01', {
  vw_id: '00000000-0000-4000-8000-000000000d01',
  org_id: somaOrgId,
  site_id: somaMainSiteId,
  period_start: '2026-10-01',
  period_end: '2026-10-31',
  findings_summary: { compost_pct: 6.5, threshold_pct: 5, status: 'action_required' },
  training_log: [{ date: '2026-10-16', topic: 'Compost glass separation', attendees: 8 }],
  actions_summary: { open: 1, closed: 0 },
  signed_by: '00000000-0000-4000-8000-000000000304',
  signed_at: now,
  status: 'signed',
});

const existingClaims = await withTimeout(
  base44.entities.DepositBondClaim.filter({
    org_id: somaOrgId,
    site_id: somaMainSiteId,
    claim_code: 'DEP-SOMA-2026-10',
  }),
  'filter:DepositBondClaim'
);
if (existingClaims.length === 0) {
  const claim = await invokeFn('vw-rsco-deposits', {
    action: 'create_deposit_claim',
    site_id: somaMainSiteId,
    claim_code: 'DEP-SOMA-2026-10',
    period_start: '2026-10-01',
    period_end: '2026-10-31',
    potential_amount_minor: 50000,
  });
  if (claim?.id) {
    await invokeFn('vw-rsco-deposits', {
      action: 'reconcile_deposit_payment',
      claim_id: claim.id,
      payment_proof_object_id: destProofObjId,
      payment_proof_ref: 'VOUCHER-DEP-SOMA-2026-10-PARTIAL',
      received_amount_minor: 25000,
      idempotency_key: 'seed:dep:soma:2026-10:p1',
    });
  }
}

logStep('Phase 10: CronTick');
await invokeFn('vw-worker-dispatch', { action: 'cron_tick', job_name: 'all' });

logStep('Done!');
console.log(JSON.stringify({
  seeded: true,
  app_admin_email: savedState.meEmail ?? null,
  counts,
  fin01_audit_id: fin01AuditId ?? null,
  cierre01_audit_id: auditCierreRes?.audit_id ?? null,
  cam01_session_id: camSessionId ?? null,
  oracles_loaded: {
    fin01: oracleFin01.oracle_id ?? 'VW-FIN-01',
    cierre01: oracleCierre01.oracle_id ?? 'VW-CIERRE-FIN-01',
    cam01: oracleCam01.oracle_id ?? 'VW-CAM-01',
    zw01: oracleZw01.oracle_id ?? 'VW-ZW-01',
  },
}, null, 2));
`;

try {
  const preamble = `const STATE_FILE = ${JSON.stringify(stateFile)};\n` + commonHelpers;
  const r1 = spawnSync('npx', ['--no', 'base44', 'exec', '--privileged'], {
    cwd: repoRoot,
    input: preamble + phase1to3Script,
    encoding: 'utf8',
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  if (r1.status !== 0) process.exit(r1.status ?? 1);

  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const sp of state.missingSpecs ?? []) {
    const needsOrgSwitch =
      Boolean(state.myProfileId) &&
      Boolean(state.somaOrgId) &&
      sp.orgId &&
      sp.orgId !== state.somaOrgId;
    const switchOrg = (targetOrgId) => {
      const orgMeta = state.orgsById?.[targetOrgId] ?? {};
      const switchScript = `
        await base44.entities.UserAccessProfile.update(${JSON.stringify(state.myProfileId)}, {
          org_id: ${JSON.stringify(targetOrgId)},
          org_slug: ${JSON.stringify(orgMeta.slug ?? 'org_soma')},
          org_name: ${JSON.stringify(orgMeta.name ?? 'SoMa Food Court (Org Azul)')},
          veriwaste_role: 'admin_smartwaste',
          site_ids: [],
          active: true,
        });
      `;
      const sr = spawnSync('npx', ['--no', 'base44', 'exec', '--privileged'], {
        cwd: repoRoot,
        input: switchScript,
        encoding: 'utf8',
        stdio: ['pipe', 'inherit', 'inherit'],
      });
      if (sr.status !== 0) {
        throw new Error(`Failed to switch UserAccessProfile org to ${targetOrgId}`);
      }
    };

    if (needsOrgSwitch) {
      switchOrg(sp.orgId);
    }
    try {
      const uploadScript = `
        const sp = ${JSON.stringify(sp)};
        const rawBytes = Deno.readFileSync(sp.filePath);
        const res = await base44.functions.invoke('vw-uploads', {
          action: 'upload_direct',
          site_id: sp.siteId,
          purpose: sp.purpose,
          idempotency_key: sp.idempotencyKey,
          file: new File([rawBytes], sp.filename, { type: sp.mimeType }),
        });
        const data = res?.data ?? res;
        if (!data?.object_id) {
          throw new Error('upload_direct failed for ' + sp.filename + ': ' + JSON.stringify(data));
        }
        console.log('UPLOADED_JSON:' + JSON.stringify({ vw_id: data.object_id, id: data.object_id, filename: sp.filename, sha256: data.sha256, mime_type: sp.mimeType, byte_size: rawBytes.byteLength }));
      `;
      const ru = spawnSync('npx', ['--no', 'base44', 'exec', '--privileged'], {
        cwd: repoRoot,
        input: uploadScript,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'inherit'],
      });
      if (ru.status !== 0) {
        console.error(ru.stdout || '');
        process.exit(ru.status ?? 1);
      }
      const m = /UPLOADED_JSON:(\{[^\n]+\})/.exec(ru.stdout || '');
      if (!m) {
        throw new Error(`Missing UPLOADED_JSON output for ${sp.filename}: ${ru.stdout}`);
      }
      const uploadedObj = JSON.parse(m[1]);
      state.objs[sp.key] = uploadedObj;
      console.error(`[seed] uploaded via vw-uploads: ${sp.filename} -> ${uploadedObj.vw_id}`);
    } finally {
      if (needsOrgSwitch) {
        switchOrg(state.somaOrgId);
      }
    }
  }
  fs.writeFileSync(stateFile, JSON.stringify(state), 'utf8');

  const r2 = spawnSync('npx', ['--no', 'base44', 'exec', '--privileged'], {
    cwd: repoRoot,
    input: preamble + phase4to10Script,
    encoding: 'utf8',
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  if (r2.status !== 0) process.exit(r2.status ?? 1);
} finally {
  if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile);
}

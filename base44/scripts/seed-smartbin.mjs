#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');

const SMARTBIN_ORG_ID = '10000000-0000-4000-8000-000000000101';
const BAYFRONT_SITE_ID = '10000000-0000-4000-8000-000000000201';
const SOMA_KITCHEN_SITE_ID = '10000000-0000-4000-8000-000000000202';
const OAKLAND_SITE_ID = '10000000-0000-4000-8000-000000000203';

function runExec(script, label, captureStdout = false) {
  console.log(`==> ${label}`);
  const res = spawnSync('npx', ['--no', 'base44', 'exec', '--privileged'], {
    cwd: repoRoot,
    input: script,
    encoding: 'utf8',
    stdio: ['pipe', captureStdout ? 'pipe' : 'inherit', 'inherit'],
  });
  if (res.status !== 0) {
    if (captureStdout && res.stdout) console.error(res.stdout);
    throw new Error(`${label} failed with exit code ${res.status}`);
  }
  return res.stdout ?? '';
}

const seedOrgSitesUsersScript = String.raw`
const ORG_ID = '${SMARTBIN_ORG_ID}';
const BAYFRONT_SITE_ID = '${BAYFRONT_SITE_ID}';
const SOMA_KITCHEN_SITE_ID = '${SOMA_KITCHEN_SITE_ID}';
const OAKLAND_SITE_ID = '${OAKLAND_SITE_ID}';
const now = new Date().toISOString();

async function upsertByVwId(entityName: string, vwId: string, record: Record<string, unknown>) {
  const store = base44.entities[entityName];
  const existing = await store.filter({ vw_id: vwId });
  if (existing && existing.length > 0) {
    return await store.update(existing[0].id, { vw_id: vwId, ...record });
  }
  return await store.create({ vw_id: vwId, ...record });
}

await upsertByVwId('Organization', ORG_ID, {
  slug: 'org_smartbin_sf',
  name: 'SmartBin SF Pilot',
  currency: 'USD',
  timezone: 'America/Los_Angeles',
  retention_days: 2555,
  is_synthetic: true,
  outbound_policy: {
    allowed_channels: ['local_mailbox', 'manual_export'],
    allowed_recipient_domains: ['smartbin.local'],
    require_cfo_approval: true,
    voice_enabled: false,
    recording_blocked: true,
  },
  created_at: now,
});

const sites = [
  {
    vw_id: BAYFRONT_SITE_ID,
    org_id: ORG_ID,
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
      {
        bin_id: 'BIN-T1',
        stream: 'trash',
        bin_count: 1,
        bin_capacity_cy: 2,
        pickups_per_week: 2,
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
    timezone: 'America/Los_Angeles',
    effective_from: '2026-01-01',
    created_at: now,
  },
  {
    vw_id: SOMA_KITCHEN_SITE_ID,
    org_id: ORG_ID,
    vendor_account_number: 'SB-SF-002',
    vendor_name: 'Recology SF',
    name: 'SoMa Test Kitchen · SF',
    address_line1: '780 Valencia St',
    city: 'San Francisco',
    state: 'CA',
    postal_code: '94110',
    customer_class: 'commercial',
    has_compactor: false,
    bins_config: [
      {
        bin_id: 'BIN-K-C1',
        stream: 'compost',
        bin_count: 2,
        bin_capacity_cy: 2,
        pickups_per_week: 3,
        has_compactor: false,
        location_type: 'interior',
        distance_ft: 40,
        elevation_ft: 0,
      },
      {
        bin_id: 'BIN-K-T1',
        stream: 'trash',
        bin_count: 1,
        bin_capacity_cy: 2,
        pickups_per_week: 2,
        has_compactor: false,
        location_type: 'interior',
        distance_ft: 40,
        elevation_ft: 0,
      },
    ],
    service_config: {
      weekend_service: false,
      excess_cardboard_basis: 'exact_prorate',
      service_days: ['Tue', 'Thu'],
      evergreen_notice_days: 60,
      renewal_effective_date: '2027-01-01',
      credit_window_days: 30,
      proration_weight: 0.3,
    },
    timezone: 'America/Los_Angeles',
    effective_from: '2026-01-01',
    created_at: now,
  },
  {
    vw_id: OAKLAND_SITE_ID,
    org_id: ORG_ID,
    vendor_account_number: 'SB-OAK-001',
    vendor_name: 'East Bay Demo Hauler',
    name: 'Oakland Depot · Non-SF',
    address_line1: '1200 Broadway',
    city: 'Oakland',
    state: 'CA',
    postal_code: '94612',
    customer_class: 'commercial',
    has_compactor: false,
    bins_config: [
      {
        bin_id: 'BIN-OAK-R1',
        stream: 'recycling',
        bin_count: 2,
        bin_capacity_cy: 3,
        pickups_per_week: 2,
        has_compactor: false,
        location_type: 'exterior',
        distance_ft: 75,
        elevation_ft: 0,
      },
      {
        bin_id: 'BIN-OAK-T1',
        stream: 'trash',
        bin_count: 1,
        bin_capacity_cy: 3,
        pickups_per_week: 2,
        has_compactor: false,
        location_type: 'exterior',
        distance_ft: 75,
        elevation_ft: 0,
      },
    ],
    service_config: {
      weekend_service: false,
      excess_cardboard_basis: 'ceil_8cuft',
      service_days: ['Mon', 'Thu'],
      evergreen_notice_days: 60,
      renewal_effective_date: '2027-01-01',
      credit_window_days: 30,
      proration_weight: 1.0,
    },
    timezone: 'America/Los_Angeles',
    effective_from: '2026-01-01',
    created_at: now,
  },
];

for (const site of sites) {
  await upsertByVwId('Site', site.vw_id, site);
}

const me = await base44.auth.me();
const profiles = [
  ...(me?.email
    ? [
        {
          vw_id: '10000000-0000-4000-8000-000000000300',
          vw_user_id: '10000000-0000-4000-8000-000000000300',
          email: me.email.trim().toLowerCase(),
          display_name: me.full_name || 'Armando Silva (Admin)',
          org_id: ORG_ID,
          org_slug: 'org_smartbin_sf',
          org_name: 'SmartBin SF Pilot',
          veriwaste_role: 'admin_smartwaste',
          site_ids: [BAYFRONT_SITE_ID, SOMA_KITCHEN_SITE_ID, OAKLAND_SITE_ID],
          active: true,
        },
      ]
    : []),
  {
    vw_id: '10000000-0000-4000-8000-000000000301',
    vw_user_id: '10000000-0000-4000-8000-000000000301',
    email: 'armando.silva.guizado@gmail.com',
    display_name: 'Armando Silva (Pilot Owner)',
    org_id: ORG_ID,
    org_slug: 'org_smartbin_sf',
    org_name: 'SmartBin SF Pilot',
    veriwaste_role: 'admin_smartwaste',
    site_ids: [BAYFRONT_SITE_ID, SOMA_KITCHEN_SITE_ID, OAKLAND_SITE_ID],
    active: true,
  },
  {
    vw_id: '10000000-0000-4000-8000-000000000302',
    vw_user_id: '10000000-0000-4000-8000-000000000302',
    email: 'worker@smartbin.local',
    display_name: 'SF Line Worker',
    org_id: ORG_ID,
    org_slug: 'org_smartbin_sf',
    org_name: 'SmartBin SF Pilot',
    veriwaste_role: 'site_ops',
    site_ids: [BAYFRONT_SITE_ID],
    active: true,
  },
  {
    vw_id: '10000000-0000-4000-8000-000000000303',
    vw_user_id: '10000000-0000-4000-8000-000000000303',
    email: 'supervisor@smartbin.local',
    display_name: 'SF Site Supervisor',
    org_id: ORG_ID,
    org_slug: 'org_smartbin_sf',
    org_name: 'SmartBin SF Pilot',
    veriwaste_role: 'zwf_partner',
    site_ids: [BAYFRONT_SITE_ID, SOMA_KITCHEN_SITE_ID],
    active: true,
  },
];

for (const profile of profiles) {
  const existingByEmail = await base44.entities.UserAccessProfile.filter({
    email: profile.email,
  });
  if (existingByEmail && existingByEmail.length > 0) {
    await base44.entities.UserAccessProfile.update(existingByEmail[0].id, profile);
  } else {
    await upsertByVwId('UserAccessProfile', profile.vw_id, profile);
  }
}

console.log('Seeded SmartBin org, 3 sites, and ' + profiles.length + ' user access profiles.');
`;

const uploadSeedPhotoScript = String.raw`
const rawBytes = Deno.readFileSync('fixtures/synthetic/photos/03_soma_compost_glass_contam.png');
const res = await base44.functions.invoke('vw-uploads', {
  action: 'upload_direct',
  site_id: '${BAYFRONT_SITE_ID}',
  purpose: 'bin_photo',
  idempotency_key: 'smartbin-seed:glass-in-compost:01',
  file: new File([rawBytes], 'seed_glass_in_compost.png', { type: 'image/png' }),
});
const data = res?.data ?? res;
if (!data?.object_id) {
  throw new Error('Failed to upload seed photo: ' + JSON.stringify(data));
}
console.log('SEED_OBJECT_ID:' + data.object_id);
`;

runExec(seedOrgSitesUsersScript, '1. Seeding SmartBin Organization, SF/Oakland Sites & Access Profiles');
const uploadOut = runExec(uploadSeedPhotoScript, '2. Uploading initial synthetic bin photo', true);
const match = /SEED_OBJECT_ID:([0-9a-f-]+)/i.exec(uploadOut);
if (!match) {
  throw new Error(`Could not parse SEED_OBJECT_ID from output:\n${uploadOut}`);
}
const seedObjectId = match[1];

const seedEvidenceScript = String.raw`
const existingSummary = await base44.functions.invoke('vw-rsco-deposits', {
  action: 'get_rsco_summary',
  site_id: '${BAYFRONT_SITE_ID}',
});
const summaryData = existingSummary?.data ?? existingSummary;
const alreadySeeded = (summaryData?.evidence ?? []).some((e: any) => e.object_id === '${seedObjectId}');

if (!alreadySeeded) {
  const created = await base44.functions.invoke('vw-evidence', {
    action: 'create_evidence',
    site_id: '${BAYFRONT_SITE_ID}',
    bin_id: 'BIN-C1',
    stream: 'compost',
    phase: 'pre_pickup',
    captured_at_utc: '2026-12-05T18:00:00.000Z',
    object_id: '${seedObjectId}',
    fill_band: '50_75',
    quality_status: 'ok',
    proposed_labels: [],
  });
  const ev = created?.data ?? created;
  await base44.functions.invoke('vw-evidence', {
    action: 'confirm_evidence',
    evidence_id: ev.id,
    expected_version: ev.expected_version,
    confirmed_labels: [
      { material_code: 'CONTAM_GLASS_IN_COMPOST', category: 'prohibited', confidence: 0.95 },
    ],
    quality_status: 'ok',
    fill_band: '50_75',
    reason: 'Seeded SF pilot observation: glass bottle in compost prior to SmartBin switch',
  });
  console.log('Created and confirmed seed BinPhotoEvidence + auto CorrectiveAction for BIN-C1.');
} else {
  console.log('Seed BinPhotoEvidence already exists for object ' + '${seedObjectId}');
}
`;

runExec(seedEvidenceScript, '3. Seeding initial confirmed BinPhotoEvidence & CorrectiveAction');
console.log('SmartBin seed completed cleanly.');

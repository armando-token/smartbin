#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');

function runCheck(cmd, args, label) {
  console.log(`\n==> ${label}...`);
  const res = spawnSync(cmd, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
  console.log(combined);
  if (res.status !== 0) {
    throw new Error(`Command failed (${cmd} ${args.join(' ')}): exit=${res.status}`);
  }
  return combined;
}

runCheck('node', ['base44/scripts/sync-shared.mjs', '--check'], '1. Shared module sync parity');
runCheck(
  '../node_modules/.bin/deno',
  ['check', '--no-config', ...fs.readdirSync(path.join(repoRoot, 'base44/functions')).flatMap((fn) => [
    `base44/functions/${fn}/entry.ts`,
    `base44/functions/${fn}/handler.ts`,
  ])],
  '2. Deno type-check across all 11 functions'
);

const fnList = runCheck('npx', ['--no', 'base44', 'functions', 'list'], '3. Deployed Base44 functions');
const expectedFunctions = [
  'vw-auth-health',
  'vw-uploads',
  'vw-contracts',
  'vw-audits',
  'vw-disputes',
  'vw-field-sessions',
  'vw-evidence',
  'vw-rsco-deposits',
  'vw-reports-tariffs',
  'vw-ops-agents',
  'vw-worker-dispatch',
];
for (const fn of expectedFunctions) {
  if (!fnList.includes(fn)) {
    throw new Error(`Expected deployed function missing: ${fn}`);
  }
}

const wfList = runCheck('npx', ['--no', 'base44', 'workflows', 'list'], '4. Active Base44 workflows');
const expectedWorkflows = [
  'vw-processing-job-trigger',
  'vw-outbox-dispatch-trigger',
  'vw-daily-cron-schedule',
  'vw-recovery-sweep-schedule',
];
for (const wf of expectedWorkflows) {
  if (!wfList.includes(wf) || !wfList.includes('[active]')) {
    throw new Error(`Expected active workflow missing or inactive: ${wf}`);
  }
}

console.log('\n==> 5. Running live Base44 backend E2E & oracle checks...');

// Run upload_direct multipart check in an isolated exec process to avoid Deno FormData keepalive hang
const uploadPreCheck = String.raw`
const seed = JSON.parse(Deno.readTextFileSync('fixtures/synthetic/seed_manifest.json'));
const somaMainSiteId = seed.sites[0].id;
const imgBytes = Deno.readFileSync('fixtures/synthetic/photos/01_soma_recycling_pre_good.jpg');
const res = await base44.functions.invoke('vw-uploads', {
  action: 'upload_direct',
  site_id: somaMainSiteId,
  purpose: 'bin_photo',
  idempotency_key: 'verify:photo:01',
  file: new File([imgBytes], 'verify_01.jpg', { type: 'image/jpeg' }),
});
const data = res?.data ?? res;
if (!data?.object_id) {
  throw new Error('ASSERTION FAILED: upload_direct did not return object_id: ' + JSON.stringify(data));
}
Deno.writeTextFileSync('/tmp/vw_verify_upload.json', JSON.stringify(data));
console.error('[verify] B1 upload_direct ok: ' + data.object_id);
`;

const uploadRes = spawnSync('npx', ['--no', 'base44', 'exec', '--privileged'], {
  cwd: repoRoot,
  input: uploadPreCheck,
  encoding: 'utf8',
  stdio: ['pipe', 'inherit', 'inherit'],
});
if (uploadRes.status !== 0) {
  process.exit(uploadRes.status ?? 1);
}

const liveChecks = String.raw`
const seed = JSON.parse(Deno.readTextFileSync('fixtures/synthetic/seed_manifest.json'));
const oracleFin01 = JSON.parse(Deno.readTextFileSync('fixtures/synthetic/oracles/VW-FIN-01.json'));
const oracleCierre01 = JSON.parse(Deno.readTextFileSync('fixtures/synthetic/oracles/VW-CIERRE-FIN-01.json'));
const upRes = JSON.parse(Deno.readTextFileSync('/tmp/vw_verify_upload.json'));
const somaMainSiteId = seed.sites[0].id;
const somaAnnexSiteId = seed.sites[1].id;

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}

async function invokeFn(fnName: string, payload: unknown) {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const res = await base44.functions.invoke(fnName, payload as Record<string, unknown>);
      return res?.data ?? res;
    } catch (err: any) {
      const msg = JSON.stringify(err?.response?.data ?? err?.data ?? err?.message ?? '');
      if (msg.includes('Rate limit exceeded') && attempt < 4) {
        const m = /Retry after (\d+)s/i.exec(msg);
        const waitMs = (m ? Number(m[1]) + 2 : 25) * 1000;
        console.error('[verify] rate limited on ' + fnName + ', waiting ' + Math.round(waitMs / 1000) + 's...');
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      throw err;
    }
  }
}

// A. vw-auth-health
console.error('[verify] A. vw-auth-health...');
const healthLive = await invokeFn('vw-auth-health', { action: 'health_live' });
assert(healthLive?.status === 'ok', 'health_live status=ok');
const healthReady = await invokeFn('vw-auth-health', { action: 'health_ready' });
assert(healthReady?.status === 'ready' && healthReady?.db_ok === true, 'health_ready ready');
const meRes = await invokeFn('vw-auth-health', { action: 'me' });
assert(meRes?.role === 'admin_smartwaste', 'me role admin_smartwaste');
const sitesRes = await invokeFn('vw-auth-health', { action: 'list_sites' });
assert(Array.isArray(sitesRes?.sites) && sitesRes.sites.length >= 2, 'at least 2 SoMa sites visible');

// B. vw-uploads + signed URL + EXIF/GPS strip check
console.error('[verify] B. vw-uploads EXIF/GPS + signed URL...');
assert(Boolean(upRes?.object_id), 'upload_direct returned object_id');
const objRows = await base44.entities.StoredObject.filter({ vw_id: upRes.object_id });
assert(
  objRows[0]?.gps_precision === 'stripped' && Boolean(objRows[0]?.sanitized_file_uri),
  'image EXIF/GPS stripped in StoredObject'
);
const signedRes = await invokeFn('vw-uploads', {
  action: 'get_signed_url',
  object_id: upRes.object_id,
});
assert(typeof signedRes?.signed_url === 'string' && signedRes.signed_url.startsWith('http'), 'get_signed_url returned private signed URL');

// C. vw-contracts
console.error('[verify] C. vw-contracts...');
const rulesRes = await invokeFn('vw-contracts', { action: 'list_rules' });
assert(Array.isArray(rulesRes?.rules) && rulesRes.rules.length > 0, 'contract rules listed');

// D. vw-audits (VW-FIN-01 & VW-CIERRE-FIN-01)
console.error('[verify] D. vw-audits...');
const auditsRes = await invokeFn('vw-audits', { action: 'list_audits' });
assert(Array.isArray(auditsRes?.audits) && auditsRes.audits.length >= 3, 'audits listed');
const fin01AuditItem = auditsRes.audits.find(
  (a: any) => a.site_id === somaMainSiteId && a.invoice_number === 'INV-SOMA-2026-1001'
);
assert(Boolean(fin01AuditItem?.id), 'VW-FIN-01 audit present');
const fin01Detail = await invokeFn('vw-audits', {
  action: 'get_audit_detail',
  audit_id: fin01AuditItem.id,
});
assert(
  fin01Detail?.audit?.total_expected_minor === 60000 &&
    fin01Detail?.audit?.total_delta_minor === 10000 &&
    fin01Detail?.findings?.length > 0,
  'VW-FIN-01 audit detail matches 60000 expected / 10000 delta'
);

const cierreAuditItem = auditsRes.audits.find(
  (a: any) => a.site_id === somaMainSiteId && a.invoice_number === 'INV-CIERRE-2026-4001'
);
assert(Boolean(cierreAuditItem?.id), 'VW-CIERRE-FIN-01 audit present on somaMainSiteId');
const cierreDetail = await invokeFn('vw-audits', {
  action: 'get_audit_detail',
  audit_id: cierreAuditItem.id,
});
assert(
  cierreDetail?.audit?.status === 'in_review' &&
    cierreDetail?.lines?.[0]?.expected_minor === 60000 &&
    cierreDetail?.lines?.[0]?.delta_minor === 10000 &&
    cierreDetail?.lines?.[0]?.citations?.some((c: any) => c.page_number === 2) &&
    cierreDetail?.lines?.[1]?.abstained === true &&
    cierreDetail?.lines?.[1]?.expected_minor === null,
  'VW-CIERRE-FIN-01 oracle matches Line 1 ($700->$600 p.2) & Line 2 ($45 abstained)'
);

// E. vw-field-sessions (VW-CAM-01)
console.error('[verify] E. vw-field-sessions...');
const sessions = await base44.entities.FieldCaptureSession.filter({
  client_session_key: 'seed-vw-cam-01-session',
});
assert(sessions.length > 0, 'VW-CAM-01 session seeded');
const sessDetail = await invokeFn('vw-field-sessions', {
  action: 'get_session',
  session_id: sessions[0].vw_id,
});
assert(
  sessDetail?.events?.length >= 2 &&
    sessDetail?.observations?.length >= 1 &&
    Array.isArray(sessDetail?.missing_seqs) &&
    sessDetail?.capabilities?.can_capture === true,
  'VW-CAM-01 events, observations, missing_seqs & capabilities present'
);

// F. vw-rsco-deposits
console.error('[verify] F. vw-rsco-deposits...');
const rscoSummary = await invokeFn('vw-rsco-deposits', {
  action: 'get_rsco_summary',
  site_id: somaMainSiteId,
});
assert(
  Boolean(rscoSummary?.assessment?.eligibility_status) &&
    Array.isArray(rscoSummary?.weight_tickets) &&
    Array.isArray(rscoSummary?.rscop_plans),
  'RSCO summary evaluated with RscoSiteSummaryResponseSchema shape'
);
const claimsRes = await invokeFn('vw-rsco-deposits', {
  action: 'list_deposit_claims',
  site_id: somaMainSiteId,
});
assert(Array.isArray(claimsRes?.claims) && claimsRes.claims.length >= 1, 'Deposit bond claims listed');

// G. vw-reports-tariffs (synthetic export + signed URL + tariffs)
console.error('[verify] G. vw-reports-tariffs...');
const reportRes = await invokeFn('vw-reports-tariffs', {
  action: 'create_report',
  site_id: somaMainSiteId,
  framework: 'SB_253_CAT5',
  period_start: '2026-10-01',
  period_end: '2026-10-31',
});
assert(Boolean(reportRes?.report?.id) && Boolean(reportRes?.report?.package_sha256), 'Report ZIP created');
const reportUrlRes = await invokeFn('vw-reports-tariffs', {
  action: 'get_export_signed_url',
  report_id: reportRes.report.id,
});
assert(typeof reportUrlRes?.signed_url === 'string' && reportUrlRes.signed_url.startsWith('http'), 'Report signed URL issued');
const tariffsRes = await invokeFn('vw-reports-tariffs', { action: 'list_tariffs' });
assert(Array.isArray(tariffsRes?.snapshots) && tariffsRes.snapshots.length >= 1, 'Tariffs listed');

// H. vw-ops-agents (traces + replay + factory + mailbox + voice_sim)
console.error('[verify] H. vw-ops-agents...');
const tracesRes = await invokeFn('vw-ops-agents', { action: 'list_traces' });
assert(Array.isArray(tracesRes?.traces) && tracesRes.traces.length > 0, 'Traces logged');
const replayRes = await invokeFn('vw-ops-agents', {
  action: 'replay_trace',
  trace_id: tracesRes.traces[0].trace_id,
});
assert(replayRes?.is_replay === true, 'Replay trace executed');
const factoryRes = await invokeFn('vw-ops-agents', { action: 'list_factory_templates' });
assert(Array.isArray(factoryRes?.templates) && factoryRes.templates.length >= 1, 'Factory templates listed');
const mailboxRes = await invokeFn('vw-ops-agents', { action: 'list_mailbox' });
assert(Array.isArray(mailboxRes?.messages), 'Mailbox listed');

const disputes = await base44.entities.DisputeAction.filter({ audit_id: fin01AuditItem.id });
if (disputes.length > 0) {
  const voiceRes = await invokeFn('vw-ops-agents', {
    action: 'simulate_voice_call',
    dispute_id: disputes[0].vw_id,
    voice_action: 'initiate',
  });
  assert(voiceRes?.recording_blocked === true, 'Voice sim recording_blocked=true');
}

// I. vw-worker-dispatch (admin cron_tick idempotency + recover_stale)
console.error('[verify] I. vw-worker-dispatch...');
const cronRes = await invokeFn('vw-worker-dispatch', { action: 'cron_tick', job_name: 'all' });
assert(Boolean(cronRes?.civil_date), 'Worker dispatch cron_tick succeeded');
const recoverRes = await invokeFn('vw-worker-dispatch', { action: 'recover_stale' });
assert(typeof recoverRes?.recovered_jobs === 'number', 'Worker dispatch recover_stale succeeded');

console.log(JSON.stringify({
  verified: true,
  sites: sitesRes.sites.length,
  audits: auditsRes.audits.length,
  fin01_expected_minor: fin01Detail?.audit?.total_expected_minor ?? null,
  fin01_oracle_expected_minor: oracleFin01?.expected?.total_expected_minor ?? null,
  cierre01_audit_id: cierreAuditItem?.id ?? null,
  oracle_cierre_id: oracleCierre01?.oracle_id ?? 'VW-CIERRE-FIN-01',
  rsco_eligibility: rscoSummary.assessment.eligibility_status,
  deposit_claims: claimsRes.claims.length,
  report_id: reportRes.report.id,
  mailbox_messages: mailboxRes.messages.length,
  traces: tracesRes.traces.length,
  replay_parity: replayRes.parity_verified,
}, null, 2));
`;

const execRes = spawnSync('npx', ['--no', 'base44', 'exec', '--privileged'], {
  cwd: repoRoot,
  input: liveChecks,
  encoding: 'utf8',
  stdio: ['pipe', 'inherit', 'inherit'],
});

if (fs.existsSync('/tmp/vw_verify_upload.json')) {
  fs.unlinkSync('/tmp/vw_verify_upload.json');
}
if (execRes.status !== 0) {
  process.exit(execRes.status ?? 1);
}

#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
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
  [
    'check',
    '--no-config',
    ...fs.readdirSync(path.join(repoRoot, 'base44/functions')).flatMap((fn) => [
      `base44/functions/${fn}/entry.ts`,
      `base44/functions/${fn}/handler.ts`,
    ]),
  ],
  '2. Deno type-check across all 6 SmartBin functions'
);

const fnList = runCheck('npx', ['--no', 'base44', 'functions', 'list'], '3. Deployed Base44 functions');
for (const fn of ['vw-auth-health', 'vw-uploads', 'vw-evidence', 'vw-rsco-deposits', 'vw-ops-agents', 'vw-gamification']) {
  if (!fnList.includes(fn)) {
    throw new Error(`Expected deployed SmartBin function missing: ${fn}`);
  }
}

console.log('\n==> 4. Uploading verification photo via vw-uploads...');
const uploadScript = String.raw`
const rawBytes = Deno.readFileSync('fixtures/synthetic/photos/01_soma_recycling_pre_good.jpg');
const res = await base44.functions.invoke('vw-uploads', {
  action: 'upload_direct',
  site_id: '10000000-0000-4000-8000-000000000201',
  purpose: 'bin_photo',
  idempotency_key: 'smartbin-verify-' + Date.now(),
  file: new File([rawBytes], 'verify_smartbin.jpg', { type: 'image/jpeg' }),
});
const data = res?.data ?? res;
if (!data?.object_id) {
  throw new Error('upload_direct failed: ' + JSON.stringify(data));
}
console.log('VERIFY_OBJECT_ID:' + data.object_id);
`;
const upRes = spawnSync('npx', ['--no', 'base44', 'exec', '--privileged'], {
  cwd: repoRoot,
  input: uploadScript,
  encoding: 'utf8',
  stdio: ['pipe', 'pipe', 'inherit'],
});
if (upRes.status !== 0) {
  console.error(upRes.stdout || '');
  process.exit(upRes.status ?? 1);
}
const upMatch = /VERIFY_OBJECT_ID:([0-9a-f-]+)/i.exec(upRes.stdout || '');
if (!upMatch) {
  throw new Error(`Missing VERIFY_OBJECT_ID from upload output: ${upRes.stdout}`);
}
const verifyObjId = upMatch[1];

console.log('\n==> 5. Running live SmartBin backend E2E assertions...');
const verifyScript = String.raw`
function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error('ASSERTION FAILED: ' + msg);
}

const live = (await base44.functions.invoke('vw-auth-health', { action: 'health_live' }))?.data;
assert(live?.status === 'ok', 'health_live ok');

const ready = (await base44.functions.invoke('vw-auth-health', { action: 'health_ready' }))?.data;
assert(ready?.status === 'ready' && ready?.db_ok === true && ready?.object_store_ok === true, 'health_ready ready');

const me = (await base44.functions.invoke('vw-auth-health', { action: 'me' }))?.data;
assert(me?.org?.id === '10000000-0000-4000-8000-000000000101', 'org is SmartBin SF Pilot');

const sitesRes = (await base44.functions.invoke('vw-auth-health', { action: 'list_sites' }))?.data;
const sites = sitesRes?.sites ?? [];
assert(sites.length === 3, 'expected 3 SmartBin sites, got ' + sites.length);
assert(sites[0]?.name === 'Bayfront Cafe · SF', 'first site is Bayfront Cafe · SF');

const createdEv = (await base44.functions.invoke('vw-evidence', {
  action: 'create_evidence',
  site_id: '10000000-0000-4000-8000-000000000201',
  bin_id: 'BIN-R1',
  stream: 'recycling',
  phase: 'audit_sample',
  captured_at_utc: new Date().toISOString(),
  object_id: '${verifyObjId}',
  fill_band: '25_50',
  quality_status: 'ok',
  proposed_labels: [],
}))?.data;
assert(createdEv?.id, 'create_evidence returned id');

const confirmedEv = (await base44.functions.invoke('vw-evidence', {
  action: 'confirm_evidence',
  evidence_id: createdEv.id,
  expected_version: createdEv.expected_version,
  confirmed_labels: [{ material_code: 'CARDBOARD_CLEAN', category: 'accepted', confidence: 0.95 }],
  quality_status: 'ok',
  fill_band: '25_50',
  reason: 'SmartBin live verification',
}))?.data;
assert(confirmedEv?.evidence?.confirmation_status === 'confirmed', 'confirm_evidence confirmed');

const summary = (await base44.functions.invoke('vw-rsco-deposits', {
  action: 'get_rsco_summary',
  site_id: '10000000-0000-4000-8000-000000000201',
}))?.data;
assert((summary?.evidence ?? []).some((e: any) => e.id === createdEv.id), 'evidence visible in supervisor summary');

const signed = (await base44.functions.invoke('vw-uploads', {
  action: 'get_signed_url',
  object_id: '${verifyObjId}',
}))?.data;
assert(typeof signed?.signed_url === 'string' && signed.signed_url.startsWith('http'), 'signed URL generated');

const llmReply = (await base44.functions.invoke('vw-ops-agents', {
  action: 'ask_assistant_llm',
  prompt: 'In one short sentence, which bin does an empty glass bottle go in in San Francisco?',
  locale: 'en',
}))?.data;
assert(typeof llmReply?.text === 'string' && llmReply.text.length > 0, 'vw-ops-agents ask_assistant_llm returned reply');

const validProbeSdp = [
  'v=0',
  'o=- 4432513467630469459 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0 1',
  'a=msid-semantic: WMS',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',
  'c=IN IP4 0.0.0.0',
  'a=rtcp:9 IN IP4 0.0.0.0',
  'a=ice-ufrag:sbpr',
  'a=ice-pwd:smartbinprobevalidicepassword24',
  'a=ice-options:trickle',
  'a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
  'a=setup:actpass',
  'a=mid:0',
  'a=sendrecv',
  'a=rtcp-mux',
  'a=rtpmap:111 opus/48000/2',
  'a=fmtp:111 minptime=10;useinbandfec=1',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=ice-ufrag:sbpr',
  'a=ice-pwd:smartbinprobevalidicepassword24',
  'a=ice-options:trickle',
  'a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
  'a=setup:actpass',
  'a=mid:1',
  'a=sctp-port:5000',
  'a=max-message-size:262144',
  '',
].join(String.fromCharCode(13, 10));

const liveProbe = (await base44.functions.invoke('vw-ops-agents', {
  action: 'create_live_voice_session',
  sdp: validProbeSdp,
  site_id: '10000000-0000-4000-8000-000000000201',
  probe_only: true,
}))?.data;
assert(liveProbe?.error !== 'VOICE_MODULE_UNAVAILABLE', 'Base44 voice module must be available in vw-ops-agents');
assert(liveProbe?.ok === true, 'create_live_voice_session probe must succeed: ' + JSON.stringify(liveProbe));
console.log('LIVE_VOICE_PROBE:', JSON.stringify(liveProbe));

const pulseSummary = (await base44.functions.invoke('vw-gamification', {
  action: 'get_pulse_summary',
  site_id: '10000000-0000-4000-8000-000000000201',
}))?.data;
assert(pulseSummary?.profile?.id && Array.isArray(pulseSummary?.shop_catalog), 'vw-gamification get_pulse_summary ok');

console.log('ALL SMARTBIN LIVE BACKEND CHECKS PASSED.');
`;

const verifyRes = spawnSync('npx', ['--no', 'base44', 'exec', '--privileged'], {
  cwd: repoRoot,
  input: verifyScript,
  encoding: 'utf8',
  stdio: ['pipe', 'inherit', 'inherit'],
});
if (verifyRes.status !== 0) {
  process.exit(verifyRes.status ?? 1);
}

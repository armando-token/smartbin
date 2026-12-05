import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { generateSyntheticInvoicePdf } from './generators/pdfGenerator.js';

interface HttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  text: string;
  json<T = Record<string, unknown>>(): T;
}

function requestRaw(
  rawUrl: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: Buffer | string;
  } = {}
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(rawUrl);
    const isHttps = parsed.protocol === 'https:';
    const lib = isHttps ? https : http;
    const reqOpts: https.RequestOptions = {
      hostname: parsed.hostname,
      port: parsed.port || (isHttps ? 443 : 80),
      path: `${parsed.pathname}${parsed.search}`,
      method: options.method ?? 'GET',
      headers: options.headers ?? {},
      ...(isHttps ? { rejectUnauthorized: false } : {}),
    };

    const req = lib.request(reqOpts, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        const text = body.toString('utf8');
        resolve({
          statusCode: res.statusCode ?? 0,
          headers: res.headers,
          body,
          text,
          json<T = Record<string, unknown>>() {
            return JSON.parse(text) as T;
          },
        });
      });
    });

    req.on('error', reject);
    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

function buildMultipart(params: {
  siteId: string;
  purpose: string;
  filename: string;
  mimeType: string;
  fileBytes: Buffer;
}) {
  const boundary = `----VeriWasteSmoke${randomUUID().replace(/-/g, '')}`;
  const chunks: Buffer[] = [];
  const pushStr = (s: string) => chunks.push(Buffer.from(s, 'utf8'));

  pushStr(`--${boundary}\r\nContent-Disposition: form-data; name="site_id"\r\n\r\n${params.siteId}\r\n`);
  pushStr(`--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\n${params.purpose}\r\n`);
  pushStr(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${params.filename}"\r\nContent-Type: ${params.mimeType}\r\n\r\n`
  );
  chunks.push(params.fileBytes);
  pushStr(`\r\n--${boundary}--\r\n`);

  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  };
}

function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const c of list) {
    if (c.startsWith('vw_session=')) return c.split(';')[0]!;
  }
  throw new Error('Missing vw_session Set-Cookie header');
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function runSmokeCheck(): Promise<void> {
  const appOrigin = (process.env.APP_ORIGIN || 'https://127.0.0.1:8443').replace(/\/$/, '');
  const apiPort = process.env.API_PORT || '3001';
  const apiOrigin = `http://127.0.0.1:${apiPort}`;

  // 1. Direct API health checks
  const live = await requestRaw(`${apiOrigin}/health/live`);
  assert.equal(live.statusCode, 200, `Expected /health/live 200, got ${live.statusCode}`);
  assert.equal(live.json().status, 'ok');

  const ready = await requestRaw(`${apiOrigin}/health/ready`);
  assert.equal(ready.statusCode, 200, `Expected /health/ready 200, got ${ready.statusCode}: ${ready.text}`);
  const readyJson = ready.json<{
    db_ok: boolean;
    object_store_ok: boolean;
    worker_heartbeat_ok: boolean;
  }>();
  assert.equal(readyJson.db_ok, true);
  assert.equal(readyJson.object_store_ok, true);
  assert.equal(readyJson.worker_heartbeat_ok, true);

  // 2. HTTPS Proxy serves apps/web/dist and proxies /health/ready
  const webRoot = await requestRaw(`${appOrigin}/`);
  assert.equal(webRoot.statusCode, 200, `Expected HTTPS proxy / == 200, got ${webRoot.statusCode}`);
  assert.ok(
    webRoot.text.includes('<div id="root">') || webRoot.text.includes('VeriWaste'),
    'Expected built web HTML from apps/web/dist'
  );

  const proxyReady = await requestRaw(`${appOrigin}/health/ready`);
  assert.equal(proxyReady.statusCode, 200);

  // 3. Login as SoMa CFO over HTTPS proxy
  const loginSoma = await requestRaw(`${appOrigin}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'soma.cfo@veriwaste.local',
      password: 'VeriWasteDemo2026!',
    }),
  });
  assert.equal(loginSoma.statusCode, 200, `SoMa CFO login failed: ${loginSoma.text}`);
  const somaCookie = extractSessionCookie(loginSoma.headers['set-cookie']);
  const somaCsrf = loginSoma.json<{ csrf_token: string; site_ids: string[] }>().csrf_token;

  const sitesRes = await requestRaw(`${appOrigin}/api/v1/sites`, {
    headers: { cookie: somaCookie },
  });
  assert.equal(sitesRes.statusCode, 200);
  const sites = sitesRes.json<{ sites: Array<{ id: string; name: string }> }>().sites;
  const somaMain = sites.find((s) => s.name === 'SoMa Main Plaza') ?? sites[0];
  assert.ok(somaMain, 'SoMa Main Plaza site not found');

  // 4. Upload unique golden $700 PDF -> Audit -> Worker -> Dispute -> Approve -> Outbox -> $40 partial credit
  const smokeSuffix = randomUUID().slice(0, 8);
  const goldenPdf = generateSyntheticInvoicePdf({
    format: 'format_a',
    lines: [
      'Vendor: Recology SF',
      'Account Number: REC-SOMA-001',
      `Invoice #: INV-SMOKE-${smokeSuffix}`,
      'Billing Period: 2026-10-01 to 2026-10-31',
      'Issue Date: 2026-11-01',
      'Remit To: Recology San Francisco',
      'Remit Address: PO Box 7000, San Francisco, CA 94120',
      'Routing Last4: 4321',
      'Bank Fingerprint: fp_recology_sf_auth_2026',
      'Prior Balance: $0.00',
      'Current Charges: $700.00',
      'Total Due: $700.00',
      'Line 1 | 2026-10-15 | recycling | Smoke Golden Diversion | qty=42 | unit=CY/wk | billed=$700.00',
    ],
  });

  const form = buildMultipart({
    siteId: somaMain.id,
    purpose: 'invoice_pdf',
    filename: `smoke_golden_${smokeSuffix}.pdf`,
    mimeType: 'application/pdf',
    fileBytes: goldenPdf,
  });

  const upRes = await requestRaw(`${appOrigin}/api/v1/uploads`, {
    method: 'POST',
    headers: {
      cookie: somaCookie,
      'x-csrf-token': somaCsrf,
      'idempotency-key': `smoke-up-${smokeSuffix}`,
      'content-type': form.contentType,
    },
    body: form.body,
  });
  assert.equal(upRes.statusCode, 201, `Upload failed: ${upRes.text}`);
  const objectId = upRes.json<{ object_id: string }>().object_id;

  const auditCreate = await requestRaw(`${appOrigin}/api/v1/audits`, {
    method: 'POST',
    headers: {
      cookie: somaCookie,
      'x-csrf-token': somaCsrf,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ object_id: objectId, site_id: somaMain.id }),
  });
  assert.equal(auditCreate.statusCode, 202, `Audit create failed: ${auditCreate.text}`);
  const auditId = auditCreate.json<{ audit_id: string }>().audit_id;

  // Poll until worker completes audit (up to 15s)
  interface SmokeAuditDetail {
    audit: {
      status: string;
      total_billed_minor: number | null;
      total_expected_minor: number | null;
      total_delta_minor: number | null;
    };
    findings: Array<{ id: string; status: string; validated_minor: number }>;
    lines: Array<{ id: string }>;
    disputes: Array<{ id: string; status: string; expected_version: number; package_digest: string }>;
  }
  let detail: SmokeAuditDetail | null = null;

  for (let i = 0; i < 60; i += 1) {
    const dRes = await requestRaw(`${appOrigin}/api/v1/audits/${auditId}`, {
      headers: { cookie: somaCookie },
    });
    assert.equal(dRes.statusCode, 200);
    const parsed = dRes.json<SmokeAuditDetail>();
    if (parsed.audit.status === 'ready') {
      detail = parsed;
      break;
    }
    if (parsed.audit.status === 'in_review' || parsed.audit.status === 'blocked') {
      throw new Error(`Smoke audit entered unexpected terminal state ${parsed.audit.status}: ${dRes.text}`);
    }
    await sleep(250);
  }
  assert.ok(detail, 'Timed out waiting for worker to complete golden smoke audit');
  assert.equal(detail.audit.total_billed_minor, 70000);
  assert.equal(detail.audit.total_expected_minor, 60000);
  assert.equal(detail.audit.total_delta_minor, 10000);

  const finding = detail.findings.find((f) => f.status === 'validated');
  assert.ok(finding, 'Expected validated finding on golden audit');
  const lineId = detail.lines[0]!.id;

  // Create dispute & approve
  const dispCreate = await requestRaw(`${appOrigin}/api/v1/disputes`, {
    method: 'POST',
    headers: {
      cookie: somaCookie,
      'x-csrf-token': somaCsrf,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      audit_id: auditId,
      finding_ids: [finding.id],
      recipient_email: 'billing@recology.example',
      recipient_channel: 'local_mailbox',
    }),
  });
  assert.equal(dispCreate.statusCode, 201, `Create dispute failed: ${dispCreate.text}`);
  const disp = dispCreate.json<{
    id: string;
    expected_version: number;
    package_digest: string;
    claimed_minor: number;
  }>();
  assert.equal(disp.claimed_minor, 10000);

  const dispApprove = await requestRaw(`${appOrigin}/api/v1/disputes/${disp.id}/approve`, {
    method: 'POST',
    headers: {
      cookie: somaCookie,
      'x-csrf-token': somaCsrf,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      expected_version: disp.expected_version,
      package_digest: disp.package_digest,
      recipient_email: 'billing@recology.example',
      recipient_channel: 'local_mailbox',
    }),
  });
  assert.equal(dispApprove.statusCode, 200, `Approve dispute failed: ${dispApprove.text}`);

  // Poll until worker dispatches outbox -> dispute status === 'sent'
  let sentDispute = false;
  for (let i = 0; i < 60; i += 1) {
    const dRes = await requestRaw(`${appOrigin}/api/v1/audits/${auditId}`, {
      headers: { cookie: somaCookie },
    });
    const dJson = dRes.json<{ disputes: Array<{ id: string; status: string }> }>();
    const found = dJson.disputes.find((x) => x.id === disp.id);
    if (found?.status === 'sent') {
      sentDispute = true;
      break;
    }
    await sleep(250);
  }
  assert.ok(sentDispute, 'Timed out waiting for worker outbox dispatch');

  // Record $40 partial credit -> remaining $60
  const creditRes = await requestRaw(`${appOrigin}/api/v1/disputes/${disp.id}/credits`, {
    method: 'POST',
    headers: {
      cookie: somaCookie,
      'x-csrf-token': somaCsrf,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      proof_ref: `SMOKE-CM-${smokeSuffix}`,
      amount_minor: 4000,
      allocations: [{ line_id: lineId, amount_minor: 4000 }],
    }),
  });
  assert.equal(creditRes.statusCode, 200, `Credit reconciliation failed: ${creditRes.text}`);
  const creditJson = creditRes.json<{
    credited_minor: number;
    remaining_minor: number;
    dispute: { status: string };
  }>();
  assert.equal(creditJson.credited_minor, 4000);
  assert.equal(creditJson.remaining_minor, 6000);
  assert.equal(creditJson.dispute.status, 'credited_partial');

  // 5. Cross-org BayView CFO isolation check (403/404)
  const loginBv = await requestRaw(`${appOrigin}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'bayview.cfo@veriwaste.local',
      password: 'VeriWasteDemo2026!',
    }),
  });
  assert.equal(loginBv.statusCode, 200);
  const bvCookie = extractSessionCookie(loginBv.headers['set-cookie']);

  const crossAudit = await requestRaw(`${appOrigin}/api/v1/audits/${auditId}`, {
    headers: { cookie: bvCookie },
  });
  assert.ok(
    crossAudit.statusCode === 403 || crossAudit.statusCode === 404,
    `Expected cross-org audit read 403/404, got ${crossAudit.statusCode}`
  );

  const crossDownload = await requestRaw(`${appOrigin}/api/v1/objects/${objectId}/download`, {
    headers: { cookie: bvCookie },
  });
  assert.ok(
    crossDownload.statusCode === 403 || crossDownload.statusCode === 404,
    `Expected cross-org object download 403/404, got ${crossDownload.statusCode}`
  );

  console.log(
    `[smoke] PASSED: API/HTTPS proxy=200, golden $700->$600->$100->$40 (rem $60) & cross-org isolation verified (audit=${auditId})`
  );
}

const isDirect = process.argv[1]?.endsWith('smoke.js');
if (isDirect) {
  runSmokeCheck().catch((err) => {
    console.error('[smoke] FAILED:', err);
    process.exit(1);
  });
}

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const authMeMock = vi.fn();
const loginViaEmailPasswordMock = vi.fn();
const loginWithProviderMock = vi.fn();
const logoutMock = vi.fn();

vi.mock('@base44/sdk', () => ({
  getAccessToken: () => 'mock-access-token',
  createClient: () => ({
    auth: {
      me: authMeMock,
      loginViaEmailPassword: loginViaEmailPasswordMock,
      loginWithProvider: loginWithProviderMock,
      logout: logoutMock,
    },
    functions: {
      invoke: invokeMock,
    },
  }),
}));

import { apiClient, ApiClientError, isBase44Mode } from '../src/api/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');

const SITE_ID = '33333333-3333-4333-8333-333333333333';
const OBJ_ID = '44444444-4444-4444-8444-444444444444';
const REPORT_ID = '55555555-5555-4555-8555-555555555555';
const DISPUTE_ID = '66666666-6666-4666-8666-666666666666';

function collectDistFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectDistFiles(full));
    } else if (entry.isFile() && /\.(js|mjs|html|css)$/i.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

describe('apps/web apiClient Base44 mode routing & bundle safety (M4)', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_BASE44_APP_ID', 'test-veriwaste-app-id');
    (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_BASE44_APP_ID =
      'test-veriwaste-app-id';
    invokeMock.mockReset();
    authMeMock.mockReset();
    loginViaEmailPasswordMock.mockReset();
  });

  afterEach(() => {
    delete (import.meta as unknown as { env: Record<string, string | undefined> }).env
      .VITE_BASE44_APP_ID;
    vi.unstubAllEnvs();
  });

  it('routes all module operations to vw-* backend functions per FUNCTION_CONTRACT.md', async () => {
    expect(isBase44Mode()).toBe(true);

    authMeMock.mockResolvedValue({ id: 'u-1', email: 'admin@veriwaste.local' });
    invokeMock.mockImplementation(async (fnName: string, payload: Record<string, unknown>) => {
      if (fnName === 'vw-auth-health' && payload.action === 'me') {
        return {
          data: {
            user: { id: '22222222-2222-4222-8222-222222222222', email: 'admin@veriwaste.local', display_name: 'Admin' },
            org: { id: '11111111-1111-4111-8111-111111111111', slug: 'org_soma', name: 'SoMa', currency: 'USD', timezone: 'America/Los_Angeles', is_synthetic: true },
            role: 'admin_smartwaste',
            csrf_token: 'base44-native-session',
            site_ids: [SITE_ID],
          },
        };
      }
      if (fnName === 'vw-uploads' && payload.action === 'get_signed_url') {
        return { data: { signed_url: 'https://private.base44.test/obj?sig=1', expires_in: 300 } };
      }
      if (fnName === 'vw-reports-tariffs' && payload.action === 'get_export_signed_url') {
        return { data: { signed_url: 'https://private.base44.test/report.zip?sig=2', expires_in: 300 } };
      }
      return { data: {} };
    });

    await apiClient.getHealthLive();
    expect(invokeMock).toHaveBeenLastCalledWith('vw-auth-health', { action: 'health_live' });

    await apiClient.getHealthReady();
    expect(invokeMock).toHaveBeenLastCalledWith('vw-auth-health', { action: 'health_ready' });

    const me = await apiClient.getMe();
    expect(me.role).toBe('admin_smartwaste');
    expect(invokeMock).toHaveBeenLastCalledWith('vw-auth-health', { action: 'me' });

    await apiClient.listSites();
    expect(invokeMock).toHaveBeenLastCalledWith('vw-auth-health', { action: 'list_sites' });

    // Blob wrapped into File for vw-uploads
    const blob = new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], { type: 'application/pdf' });
    await apiClient.uploadFile({
      siteId: SITE_ID,
      purpose: 'invoice_pdf',
      file: blob,
      filename: 'invoice.pdf',
      idempotencyKey: 'idem-web-1',
    });
    const uploadCall = invokeMock.mock.calls.at(-1)!;
    expect(uploadCall[0]).toBe('vw-uploads');
    expect(uploadCall[1].action).toBe('upload_direct');
    expect(uploadCall[1].file).toBeInstanceOf(File);
    expect((uploadCall[1].file as File).name).toBe('invoice.pdf');

    const objUrl = await apiClient.getObjectSignedUrl(OBJ_ID);
    expect(objUrl).toBe('https://private.base44.test/obj?sig=1');
    expect(invokeMock).toHaveBeenLastCalledWith('vw-uploads', {
      action: 'get_signed_url',
      object_id: OBJ_ID,
    });

    const reportUrl = await apiClient.getReportExportSignedUrl(REPORT_ID);
    expect(reportUrl).toBe('https://private.base44.test/report.zip?sig=2');
    expect(invokeMock).toHaveBeenLastCalledWith('vw-reports-tariffs', {
      action: 'get_export_signed_url',
      report_id: REPORT_ID,
    });

    await apiClient.createAudit({ site_id: SITE_ID, object_id: OBJ_ID }, 'idem-audit-1');
    expect(invokeMock).toHaveBeenLastCalledWith('vw-audits', {
      action: 'create_audit',
      site_id: SITE_ID,
      object_id: OBJ_ID,
      idempotency_key: 'idem-audit-1',
    });

    await apiClient.listContractReviews();
    expect(invokeMock).toHaveBeenLastCalledWith('vw-contracts', { action: 'list_reviews' });

    await apiClient.createDispute({ audit_id: OBJ_ID, finding_ids: [SITE_ID], recipient_channel: 'local_mailbox' });
    expect(invokeMock).toHaveBeenLastCalledWith('vw-disputes', {
      action: 'create_dispute',
      audit_id: OBJ_ID,
      finding_ids: [SITE_ID],
      recipient_channel: 'local_mailbox',
    });

    await apiClient.getRscoSiteSummary(SITE_ID);
    expect(invokeMock).toHaveBeenLastCalledWith('vw-rsco-deposits', {
      action: 'get_rsco_summary',
      site_id: SITE_ID,
    });

    // simulateVoiceCall maps `action` -> `voice_action`
    await apiClient.simulateVoiceCall({ dispute_id: DISPUTE_ID, action: 'initiate' });
    expect(invokeMock).toHaveBeenLastCalledWith('vw-ops-agents', {
      action: 'simulate_voice_call',
      voice_action: 'initiate',
      dispute_id: DISPUTE_ID,
    });

    await apiClient.getDemoPresenterStatus();
    expect(invokeMock).toHaveBeenLastCalledWith('vw-auth-health', {
      action: 'demo_presenter_status',
    });

    await apiClient.listWatchdogs({ site_id: SITE_ID });
    expect(invokeMock).toHaveBeenLastCalledWith('vw-ops-agents', {
      action: 'list_watchdogs',
      site_id: SITE_ID,
    });

    await apiClient.createWatchdogRule({
      site_id: SITE_ID,
      metric: 'daily_measured_weight_kg',
      threshold_kg: 200,
      source: 'voice_live',
    });
    expect(invokeMock).toHaveBeenLastCalledWith('vw-ops-agents', {
      action: 'create_watchdog_rule',
      site_id: SITE_ID,
      metric: 'daily_measured_weight_kg',
      threshold_kg: 200,
      source: 'voice_live',
    });

    await apiClient.toggleWatchdogRule(OBJ_ID, { status: 'paused', expected_version: 1 });
    expect(invokeMock).toHaveBeenLastCalledWith('vw-ops-agents', {
      action: 'toggle_watchdog_rule',
      rule_id: OBJ_ID,
      status: 'paused',
      expected_version: 1,
    });

    await apiClient.acknowledgeWatchdogAlert(REPORT_ID, { expected_version: 1 });
    expect(invokeMock).toHaveBeenLastCalledWith('vw-ops-agents', {
      action: 'acknowledge_watchdog_alert',
      alert_id: REPORT_ID,
      expected_version: 1,
    });
  });

  it('unwraps VW_* errors from Base44 functions into ApiClientError', async () => {
    invokeMock.mockRejectedValueOnce({
      response: {
        status: 403,
        headers: { 'x-trace-id': 'trace-forbidden-1' },
        data: {
          error: {
            code: 'VW_FORBIDDEN',
            message: 'Role site_ops cannot access deposits',
            details: { capability: 'createDeposit' },
          },
        },
      },
    });

    await expect(apiClient.listDepositClaims(SITE_ID)).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 403,
      code: 'VW_FORBIDDEN',
      traceId: 'trace-forbidden-1',
      details: { capability: 'createDeposit' },
    });

    invokeMock.mockRejectedValueOnce({
      response: {
        status: 409,
        data: {
          error: {
            code: 'VW_IDEMPOTENCY_CONFLICT',
            message: 'Duplicate key with different amount',
          },
        },
      },
    });
    try {
      await apiClient.reconcileDepositPayment(DISPUTE_ID, {
        received_amount_minor: 1000,
        payment_proof_object_id: OBJ_ID,
        payment_proof_ref: 'REF-1',
      });
    } catch (err) {
      expect(err).toBeInstanceOf(ApiClientError);
      expect((err as ApiClientError).code).toBe('VW_IDEMPOTENCY_CONFLICT');
    }
  });

  it('verifies apps/web/dist contains zero auth bridge secrets, zero workflow secrets, and zero rehearsal components', () => {
    const distDir = path.join(WEB_ROOT, 'dist');
    const distFiles = collectDistFiles(distDir);
    expect(distFiles.length).toBeGreaterThan(0);

    for (const filePath of distFiles) {
      const content = readFileSync(filePath, 'utf8');
      expect(content).not.toContain('VITE_VERIWASTE_AUTH_BRIDGE_TOKEN');
      expect(content).not.toContain('VW_WORKFLOW_SECRET');
      expect(content).not.toContain('NativeAuditShell');
      expect(content).not.toContain('AuditCaseView');
    }
  });
});

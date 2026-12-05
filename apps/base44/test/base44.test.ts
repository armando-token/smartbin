import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type {
  AuthMeResponse,
  FieldSessionDetailResponse,
  Site,
} from '@veriwaste/contracts';
import {
  Base44SdkAdapter,
  buildSemanticManifest,
  ChunkedOfflineQueue,
  compareSemanticManifests,
  FieldScanAdapterError,
  FieldSessionController,
  MemoryIDBAdapter,
  VeriWasteLocalAdapter,
} from '@veriwaste/fieldscan-ui';
import {
  Base44App,
  isUnauthorized401Error,
  loginBase44Operator,
  logoutBase44Operator,
} from '../src/App.js';
import { resolveBase44Config } from '../src/config.js';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const USER_A = '22222222-2222-4222-8222-222222222222';
const SITE_A = '33333333-3333-4333-8333-333333333333';
const SESSION_LOCAL_ID = '55555555-5555-4555-8555-555555555551';
const SESSION_B44_ID = '55555555-5555-4555-8555-555555555552';

const TEST_SITE: Site = {
  id: SITE_A,
  org_id: ORG_A,
  vendor_account_number: 'ACC-001',
  vendor_name: 'Recology SF',
  name: 'Dock A',
  address_line1: '100 Main St',
  city: 'San Francisco',
  state: 'CA',
  postal_code: '94105',
  customer_class: 'commercial',
  has_compactor: false,
  bins_config: [
    {
      bin_id: 'BIN-COMPOST-1',
      stream: 'compost',
      bin_count: 1,
      bin_capacity_cy: 4,
      pickups_per_week: 3,
      has_compactor: false,
      location_type: 'exterior',
      distance_ft: null,
      elevation_ft: null,
      gate_id: null,
      shared_gate_bin_count: null,
    },
  ],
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
  created_at: '2026-01-01T00:00:00Z',
};

const TEST_SESSION: AuthMeResponse = {
  user: { id: USER_A, email: 'ops@synthetic.test', display_name: 'Field Operator' },
  org: {
    id: ORG_A,
    slug: 'synthetic-org',
    name: 'Synthetic Bay Co',
    currency: 'USD',
    timezone: 'America/Los_Angeles',
    is_synthetic: true,
  },
  role: 'site_ops',
  csrf_token: 'csrf-tok-123',
  site_ids: [SITE_A],
};

function makeFixtureDetail(sessionId: string, surface: 'veriwaste_web' | 'base44_app'): FieldSessionDetailResponse {
  const ts = surface === 'veriwaste_web' ? '2026-12-02T20:00:00Z' : '2026-12-02T20:05:00Z';
  return {
    session: {
      id: sessionId,
      org_id: ORG_A,
      site_id: SITE_A,
      operator_user_id: USER_A,
      bin_id: 'BIN-COMPOST-1',
      batch_ref: 'BATCH-VW-CAM-01',
      client_session_key: `key-${surface}`,
      run_profile: 'synthetic_local',
      app_surface: surface,
      app_version: '1.0.0',
      status: 'finalized',
      device_started_at: ts,
      server_started_at: ts,
      device_ended_at: ts,
      server_ended_at: ts,
      expected_version: 2,
      metadata: {},
      created_at: ts,
      updated_at: ts,
    },
    events: [],
    missing_seqs: [2],
    artifacts: [],
    observations: [
      {
        id: surface === 'veriwaste_web'
          ? '77777777-7777-4777-8777-777777777701'
          : '77777777-7777-4777-8777-777777777702',
        org_id: ORG_A,
        site_id: SITE_A,
        session_id: sessionId,
        artifact_id: '88888888-8888-4888-8888-888888888888',
        observation_type: 'scale_weight',
        field_name: 'net_weight',
        raw_value: '260',
        raw_unit: 'lb',
        normalized_value: '117.9340162',
        normalized_unit: 'kg',
        weight_kind: 'net',
        exact_source_ref: { stored_object_id: '99999999-9999-4999-8999-999999999999' },
        proposed_payload: { raw_value: '260', raw_unit: 'lb' },
        confirmed_payload: { raw_value: '260', raw_unit: 'lb' },
        status: 'confirmed',
        contradiction_details: null,
        prior_value: null,
        correction_reason: null,
        expected_version: 2,
        proposed_by_source: 'deterministic_ocr',
        confirmed_by: USER_A,
        confirmed_at: ts,
        published_entity_type: 'weight_ticket',
        published_entity_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        created_at: ts,
        updated_at: ts,
      },
    ],
    capabilities: {
      can_capture: true,
      can_confirm: true,
      can_view_financials: false,
    },
  };
}

describe('Base44 Operator App & Semantic Parity (M06 B44-03, B44-04)', () => {
  it('requires explicit VITE_VERIWASTE_API_ORIGIN with zero hardcoded localhost fallback and never reads VITE_VERIWASTE_AUTH_BRIDGE_TOKEN', () => {
    expect(() => resolveBase44Config({})).toThrow(/VITE_VERIWASTE_API_ORIGIN/);
    const envWithExtra = {
      VITE_VERIWASTE_API_ORIGIN: 'https://api.veriwaste-synthetic.example:8443/v1',
      VITE_VERIWASTE_AUTH_BRIDGE_TOKEN: 'should-never-be-read',
    } as Record<string, string>;
    const cfg = resolveBase44Config(envWithExtra);
    expect(cfg).toEqual({
      apiOrigin: 'https://api.veriwaste-synthetic.example:8443',
    });
    expect('bearerToken' in cfg).toBe(false);

    // Ensure source files, manifest, and any built dist/ contain zero VITE_VERIWASTE_AUTH_BRIDGE_TOKEN
    const base44Root = join(import.meta.dirname, '..');
    const manifestText = readFileSync(join(base44Root, 'base44.manifest.json'), 'utf8');
    const configText = readFileSync(join(base44Root, 'src/config.ts'), 'utf8');
    const appText = readFileSync(join(base44Root, 'src/App.tsx'), 'utf8');
    const forbiddenEnvKey = ['VITE_VERIWASTE', 'AUTH_BRIDGE_TOKEN'].join('_');

    expect(manifestText).not.toContain(forbiddenEnvKey);
    expect(configText).not.toContain(forbiddenEnvKey);
    expect(appText).not.toContain(forbiddenEnvKey);
    expect(appText).not.toContain('localStorage');
    expect(appText).not.toContain('sessionStorage');

    const distAssetsDir = join(base44Root, 'dist/assets');
    if (existsSync(distAssetsDir)) {
      for (const file of readdirSync(distAssetsDir)) {
        if (file.endsWith('.js') || file.endsWith('.map')) {
          const content = readFileSync(join(distAssetsDir, file), 'utf8');
          expect(content).not.toContain(forbiddenEnvKey);
        }
      }
    }
  });

  it('verifies semantic manifest parity between VeriWasteLocalAdapter and Base44SdkAdapter (B44-03)', async () => {
    const requestedUrls: string[] = [];
    const seenAuthHeaders: Array<string | null> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get('Authorization'));

      if (url.endsWith('/api/v1/auth/me')) {
        return new Response(JSON.stringify(TEST_SESSION), { status: 200 });
      }
      if (url.includes(SESSION_LOCAL_ID)) {
        return new Response(
          JSON.stringify(makeFixtureDetail(SESSION_LOCAL_ID, 'veriwaste_web')),
          { status: 200 }
        );
      }
      if (url.includes(SESSION_B44_ID)) {
        return new Response(
          JSON.stringify(makeFixtureDetail(SESSION_B44_ID, 'base44_app')),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ error: { code: 'VW_NOT_FOUND', message: 'Not found' } }), {
        status: 404,
      });
    };

    const localAdapter = new VeriWasteLocalAdapter({
      apiOrigin: 'https://portal.veriwaste-synthetic.example',
      fetchImpl: fakeFetch,
    });
    const base44Adapter = new Base44SdkAdapter({
      apiOrigin: 'https://api.veriwaste-synthetic.example',
      fetchImpl: fakeFetch,
      getBearerToken: () => 'bridge-tok-abc',
    });

    await localAdapter.getMe();
    await base44Adapter.getMe();

    const localDetail = await localAdapter.getFieldSession(SESSION_LOCAL_ID);
    const base44Detail = await base44Adapter.getFieldSession(SESSION_B44_ID);

    const localManifest = buildSemanticManifest({
      surface: 'veriwaste_web',
      sessionDetail: localDetail,
    });
    const base44Manifest = buildSemanticManifest({
      surface: 'base44_app',
      sessionDetail: base44Detail,
    });

    const parity = compareSemanticManifests(localManifest, base44Manifest);
    expect(parity.equivalent).toBe(true);
    expect(parity.differences).toEqual([]);
    expect(seenAuthHeaders).toContain('Bearer bridge-tok-abc');
    expect(requestedUrls.some((u) => u.includes('127.0.0.1') || u.includes('local' + 'host'))).toBe(
      false
    );
  });

  it('rejects cross-org / revoked-grant requests (403) and blocks queue sync cleanly (B44-04)', async () => {
    const revokedFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'VW_FORBIDDEN',
            message: 'Cross-org grant or site authorization revoked',
          },
        }),
        { status: 403 }
      );

    const adapter = new Base44SdkAdapter({
      apiOrigin: 'https://api.veriwaste-synthetic.example',
      fetchImpl: revokedFetch,
      getBearerToken: () => 'revoked-token',
    });

    await expect(
      adapter.getFieldSession('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    ).rejects.toBeInstanceOf(FieldScanAdapterError);

    const queue = new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() });
    const controller = new FieldSessionController({
      adapter,
      queue,
      orgId: ORG_A,
      userId: USER_A,
      sites: [TEST_SITE],
      online: false,
    });

    await controller.startSession();
    await controller.submitManualMeasurement({
      fieldName: 'net_weight',
      rawValue: '260',
      rawUnit: 'lb',
    });
    expect(controller.getState().queue_status.pending_count).toBe(2);

    // Come online with revoked grant -> sync halts & sets auth_revoked_blocked
    controller.setOnline(true);
    await controller.syncOfflineQueue();
    expect(controller.getState().queue_status.auth_revoked_blocked).toBe(true);
    expect(controller.getState().last_error).toContain('VW_FORBIDDEN');
  });

  it('renders <Base44App /> via renderToStaticMarkup with <CaptureSession /> and Sign Out when authenticated, and login form when unauthenticated', () => {
    const unauthHtml = renderToStaticMarkup(
      createElement(Base44App, {
        env: { VITE_VERIWASTE_API_ORIGIN: 'https://api.veriwaste-synthetic.example' },
      })
    );
    expect(unauthHtml).toContain('data-testid="b44-login-form"');
    expect(unauthHtml).toContain('type="email"');
    expect(unauthHtml).toContain('type="password"');
    expect(unauthHtml).toContain('Dev/Pilot Runtime Bridge Token');
    expect(unauthHtml).not.toContain('<details class="mt-md" data-testid="b44-runtime-bridge-details" open=""');

    const html = renderToStaticMarkup(
      createElement(Base44App, {
        env: { VITE_VERIWASTE_API_ORIGIN: 'https://api.veriwaste-synthetic.example' },
        initialSession: TEST_SESSION,
        initialSites: [TEST_SITE],
      })
    );
    expect(html).toContain('VeriWaste FieldScan — Base44 Operator');
    expect(html).toContain('https://api.veriwaste-synthetic.example');
    expect(html).toContain('data-surface="base44_app"');
    expect(html).toContain('FieldScan Capture Session');
    expect(html).toContain('data-testid="b44-logout-btn"');
  });

  it('performs runtime /api/v1/auth/login with x-veriwaste-bridge header, logout with queue wipe, and 401 expiry detection', async () => {
    const calls: Array<{ url: string; method?: string; headers: Headers; credentials?: RequestCredentials }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      calls.push({ url, method: init?.method, headers, credentials: init?.credentials });

      if (url.endsWith('/api/v1/auth/login')) {
        return new Response(
          JSON.stringify({
            ...TEST_SESSION,
            bridge_token: 'runtime-short-lived-bridge-token',
            bridge_token_expires_at: '2026-12-03T04:00:00Z',
          }),
          { status: 200 }
        );
      }
      if (url.endsWith('/api/v1/auth/logout')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ error: { code: 'VW_UNAUTHENTICATED', message: 'Expired' } }),
        { status: 401 }
      );
    };

    const loginRes = await loginBase44Operator({
      apiOrigin: 'https://api.veriwaste-synthetic.example',
      email: 'ops@synthetic.test',
      password: 'demo-password',
      fetchImpl: mockFetch,
    });
    expect(loginRes.bridge_token).toBe('runtime-short-lived-bridge-token');
    expect(calls[0]?.url).toBe('https://api.veriwaste-synthetic.example/api/v1/auth/login');
    expect(calls[0]?.credentials).toBe('include');
    expect(calls[0]?.headers.get('x-veriwaste-bridge')).toBe('true');

    // Queue an offline entry, then logout -> calls /api/v1/auth/logout & wipes controller queue
    const adapter = new Base44SdkAdapter({
      apiOrigin: 'https://api.veriwaste-synthetic.example',
      fetchImpl: mockFetch,
      getBearerToken: () => loginRes.bridge_token ?? null,
    });
    const queue = new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() });
    const controller = new FieldSessionController({
      adapter,
      queue,
      orgId: ORG_A,
      userId: USER_A,
      sites: [TEST_SITE],
      online: false,
    });
    await controller.startSession();
    expect(controller.getState().queue_status.pending_count).toBe(1);

    await logoutBase44Operator({
      apiOrigin: 'https://api.veriwaste-synthetic.example',
      bridgeToken: loginRes.bridge_token ?? null,
      csrfToken: loginRes.csrf_token,
      controller,
      fetchImpl: mockFetch,
    });

    expect(calls[1]?.url).toBe('https://api.veriwaste-synthetic.example/api/v1/auth/logout');
    expect(calls[1]?.headers.get('Authorization')).toBe('Bearer runtime-short-lived-bridge-token');
    expect(calls[1]?.headers.get('X-CSRF-Token')).toBe('csrf-tok-123');
    expect(controller.getState().session).toBeNull();
    expect(queue.getActiveUserScope()).toBeNull();

    // 401 expiry check
    await expect(adapter.getMe()).rejects.toSatisfy((err: unknown) => isUnauthorized401Error(err));
  });
});

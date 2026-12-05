import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { MunicipalTariffSnapshot } from '@veriwaste/contracts';
import {
  createApifyMcpRunner,
  createBedrockModelRunner,
  createOcrHookFromConfig,
  createOutboundChannelAdapter,
  extractContractClauseProposals,
  extractWithOcrFallback,
  fetchPublicTariffViaMcp,
  M1ModelRouter,
  reconcileDeliveryUnknown,
  signAwsSigV4Request,
} from '../src/index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vw-int-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function buildMinimalImageOrTextPdf(pages: Array<{ text?: string; imageOnly?: boolean }>): Buffer {
  const objects: string[] = [];
  const pageIds: number[] = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('');
  let nextId = 3;

  for (const p of pages) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageIds.push(pageId);
    if (p.imageOnly) {
      const imgId = nextId++;
      const body = 'q 100 0 0 100 0 0 cm /Im1 Do Q';
      objects.push(
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
      );
      objects.push(`${contentId} 0 obj\n<< /Length ${body.length} >>\nstream\n${body}\nendstream\nendobj\n`);
      objects.push(
        `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width 10 /Height 10 /Length 4 >>\nstream\n1234\nendstream\nendobj\n`
      );
    } else {
      const text = p.text ?? '';
      objects.push(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /Contents ${contentId} 0 R >>\nendobj\n`);
      objects.push(`${contentId} 0 obj\n<< /Length ${text.length} >>\nstream\n${text}\nendstream\nendobj\n`);
    }
  }
  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`;
  return Buffer.from(`%PDF-1.4\n${objects.join('')}`, 'latin1');
}

describe('OCR Hook & Contract Clause Proposals (INT-02, CAM-08)', () => {
  it('supports synthetic_replay OCR, single-page tesseract/pdftoppm hook, and cites failed page numbers on illegible pages', async () => {
    const pdf = buildMinimalImageOrTextPdf([{ imageOnly: true }, { imageOnly: true }]);

    // 1. Replay mode uses frozen replayOcrByPage and cites missing page 2
    const replayHook = createOcrHookFromConfig({
      runProfile: 'synthetic_replay',
      replayOcrByPage: {
        1: { segments: [{ text: 'Weight Ticket #WT-100 Net 260 lb' }] },
      },
      checkBinaryAvailable: () => {
        throw new Error('Should not check binaries in replay mode');
      },
    });
    const replayRes = await extractWithOcrFallback(pdf, {
      runProfile: 'synthetic_replay',
      ocrHook: replayHook,
      replayOcrByPage: {
        1: { segments: [{ text: 'Weight Ticket #WT-100 Net 260 lb' }] },
      },
    });
    expect(replayRes.is_replay).toBe(true);
    expect(replayRes.ocr_applied_pages).toEqual([1]);
    expect(replayRes.failed_pages).toEqual([2]);
    expect(replayRes.needs_manual_review).toBe(true);

    // 2. Single-page pdftoppm + tesseract simulation
    const execCalls: Array<{ file: string; args: readonly string[] }> = [];
    const localHook = createOcrHookFromConfig({
      runProfile: 'synthetic_local',
      checkBinaryAvailable: () => true,
      execFileFn: async (file, args) => {
        execCalls.push({ file, args });
        if (file === 'pdftoppm') {
          const prefix = args[args.length - 1]!;
          writeFileSync(`${prefix}.png`, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
          return { stdout: '', stderr: '' };
        }
        // Page 1 legible, Page 2 illegible empty OCR
        const pngArg = args[0]!;
        if (execCalls.filter((c) => c.file === 'tesseract').length === 1) {
          expect(pngArg.endsWith('.png')).toBe(true);
          return { stdout: 'Scale Net: 260 lb\n', stderr: '' };
        }
        return { stdout: '   \n', stderr: '' };
      },
    });

    const localRes = await extractWithOcrFallback(pdf, {
      runProfile: 'synthetic_local',
      ocrHook: localHook,
    });
    expect(localRes.ocr_applied_pages).toEqual([1]);
    expect(localRes.failed_pages).toEqual([2]);
    expect(localRes.needs_manual_review).toBe(true);
    expect(execCalls.filter((c) => c.file === 'pdftoppm').every((c) => c.args.includes('-singlefile'))).toBe(true);
  });

  it('extracts non-authoritative contract clause proposals with page_number and snippet', async () => {
    const contractPdf = buildMinimalImageOrTextPdf([
      { text: 'BT /F1 12 Tf 72 720 Td (Commercial Service Agreement Fixed Monthly Fee: $100.00) Tj ET' },
      { text: 'BT /F1 12 Tf 72 720 Td (Diversion Discount: up to 50% off volumetric haul rate) Tj 0 -20 Td (Evergreen renewal requires 60-day notice prior to renewal) Tj ET' },
    ]);

    const res = await extractContractClauseProposals(contractPdf);
    expect(res.authoritative).toBe(false);
    expect(res.proposals.length).toBeGreaterThanOrEqual(3);
    expect(res.proposals.find((p) => p.rule_type === 'fixed_fee')?.page_number).toBe(1);
    const divProp = res.proposals.find((p) => p.rule_type === 'diversion_discount');
    expect(divProp?.page_number).toBe(2);
    expect(divProp?.snippet).toContain('Diversion Discount');
    const evProp = res.proposals.find((p) => p.rule_type === 'evergreen_renewal');
    expect(evProp?.page_number).toBe(2);
  });
});

describe('Bedrock SigV4 Adapter, Network Isolation, Budget & Telemetry (CAM-18, INT-01, INT-13)', () => {
  it('blocks outbound calls in synthetic_local and synthetic_replay, enforces budgets, validates Zod/semantic schemas, and signs SigV4', async () => {
    const schema = z.object({
      weight: z.number().positive(),
      unit: z.enum(['lb', 'kg']),
    });

    let fetchCalled = 0;
    const offlineRunner = createBedrockModelRunner({
      runProfile: 'synthetic_local',
      bedrockEnabled: true,
      fetchFn: async () => {
        fetchCalled += 1;
        throw new Error('Must never call network in synthetic_local');
      },
    });
    const offlineRes = await offlineRunner.invokeStructured({
      prompt: 'Extract weight',
      outputSchema: schema,
    });
    expect(fetchCalled).toBe(0);
    expect(offlineRes.ok).toBe(false);
    expect(offlineRes.status).toBe('needs_review');
    expect(offlineRes.auto_confirmed).toBe(false);
    expect(offlineRes.telemetry.status).toBe('blocked_policy');

    // SigV4 header check (verifying non-S3 double-URI encoding ':' -> '%253A')
    const sigUrl =
      'https://bedrock-runtime.us-west-2.amazonaws.com/model/anthropic.claude-3-haiku-20240307-v1%3A0/converse';
    const sigDate = new Date('2026-12-02T12:00:00Z');
    const signed = signAwsSigV4Request({
      method: 'POST',
      url: sigUrl,
      region: 'us-west-2',
      service: 'bedrock',
      headers: { 'content-type': 'application/json' },
      body: '{"test":true}',
      credentials: { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret-example' },
      now: sigDate,
    });
    expect(signed.Authorization).toContain('AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261202/us-west-2/bedrock/aws4_request');
    const signedColon = signAwsSigV4Request({
      method: 'POST',
      url: 'https://bedrock-runtime.us-west-2.amazonaws.com/model/anthropic.claude-3-haiku-20240307-v1:0/converse',
      region: 'us-west-2',
      service: 'bedrock',
      headers: { 'content-type': 'application/json' },
      body: '{"test":true}',
      credentials: { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret-example' },
      now: sigDate,
    });
    expect(signed.Authorization).toBe(signedColon.Authorization);

    // Connected run with unknown cost -> telemetry reports 'unknown', freezes replay
    const telemetryLog: unknown[] = [];
    const connectedRunner = createBedrockModelRunner({
      runProfile: 'synthetic_connected',
      bedrockEnabled: true,
      credentials: { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret-example' },
      maxJobCostUsd: 0.25,
      orgDailyBudgetUsd: 1.0,
      onTelemetry: (t) => {
        telemetryLog.push(t);
      },
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            output: { message: { content: [{ text: '{"weight": 260, "unit": "lb"}' }] } },
            usage: { inputTokens: 100, outputTokens: 20 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    });

    const okRes = await connectedRunner.invokeStructured({
      prompt: 'Read scale',
      replayKey: 'scale-260',
      outputSchema: schema,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.status).toBe('proposed');
    expect(okRes.auto_confirmed).toBe(false);
    expect(okRes.output).toEqual({ weight: 260, unit: 'lb' });
    expect(okRes.telemetry.cost_usd).toBeNull();
    expect(okRes.telemetry.cost_display).toBe('unknown');

    // Replay from frozen archive makes zero network calls
    const replayRunner = createBedrockModelRunner({
      runProfile: 'synthetic_replay',
      replayArchive: connectedRunner.getFrozenReplayArchive(),
      fetchFn: async () => {
        throw new Error('Must never call fetch in synthetic_replay');
      },
    });
    const replayHit = await replayRunner.invokeStructured({
      prompt: 'Read scale',
      replayKey: 'scale-260',
      outputSchema: schema,
    });
    expect(replayHit.ok).toBe(true);
    expect(replayHit.telemetry.is_replay).toBe(true);
    expect(replayHit.telemetry.status).toBe('replay_hit');

    // Invalid JSON / Zod failure -> needs_review with rejected_fields
    const badJsonRunner = createBedrockModelRunner({
      runProfile: 'synthetic_connected',
      bedrockEnabled: true,
      credentials: { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret-example' },
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            output: { message: { content: [{ text: '{"weight": -5, "unit": "grams"}' }] } },
          }),
          { status: 200 }
        ),
    });
    const badRes = await badJsonRunner.invokeStructured({
      prompt: 'Read scale',
      outputSchema: schema,
    });
    expect(badRes.ok).toBe(false);
    expect(badRes.status).toBe('needs_review');
    expect(badRes.rejected_fields).toContain('weight');
    expect(badRes.rejected_fields).toContain('unit');

    // Budget exceeded -> VW_BUDGET_EXCEEDED and M1ModelRouter escalates to in_review
    const router = new M1ModelRouter({
      runProfile: 'synthetic_connected',
      bedrockEnabled: true,
      cloudModelId: 'anthropic.claude-3-haiku-20240307-v1:0',
    });
    const overBudgetRunner = createBedrockModelRunner({
      runProfile: 'synthetic_connected',
      bedrockEnabled: true,
      credentials: { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret-example' },
      maxJobCostUsd: 0.05,
      onTelemetry: (t) => {
        telemetryLog.push(t);
      },
    });
    const routerOut = await router.execute({
      task_type: 'vision_bin',
      role: 'VisualAnalyst',
      image_count: 1,
      site_cloud_authorized: true,
      deterministicFallback: async () => ({ weight: 0 }),
      liveModelRunner: overBudgetRunner.createLiveModelRunner({
        buildRequest: () => ({
          prompt: 'Read scale',
          estimatedCostUsd: 0.25,
          outputSchema: schema,
        }),
      }),
    });
    expect(routerOut.status).toBe('in_review');
    expect(routerOut.escalated_to_manual_review).toBe(true);
    expect(routerOut.reason_code).toBe('VW_BUDGET_EXCEEDED');
    expect(telemetryLog.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Apify MCP Runner & Channels Adapter (INT-03, INT-04, INT-08, INT-09)', () => {
  it('enforces ALLOWED_SOURCE_HOSTS, computes diff_from_prior, and preserves published snapshot on altered format', async () => {
    const existingApproved: MunicipalTariffSnapshot = {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
      org_id: null,
      source_id: '33333333-3333-4333-8333-333333333333',
      jurisdiction: 'San Francisco, CA',
      source_url: 'https://www.recology.com/recology-san-francisco/rates/',
      customer_class: 'commercial',
      fetched_at: '2026-10-01T00:00:00Z',
      effective_from: '2026-10-01',
      effective_to: null,
      raw_object_sha256: 'b'.repeat(64),
      parser_version: '1.0.0',
      parsed_rules: { base_rate_minor: 10000, diversion_discount: true },
      raw_content_ref: 'tariffs/raw/b.txt',
      is_live: true,
      is_replay: false,
      status: 'approved',
      reviewed_by: null,
      reviewed_at: null,
      created_at: '2026-10-01T00:00:00Z',
    };

    const runner = createApifyMcpRunner({
      runProfile: 'synthetic_connected',
      apifyToken: 'test-apify-token',
      allowedHosts: ['www.recology.com'],
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            result: {
              finalUrl: 'https://www.recology.com/recology-san-francisco/rates/',
              statusCode: 200,
              contentType: 'text/html',
              body: 'Commercial base rate $110.00 effective 2026-11-01',
            },
          }),
          { status: 200 }
        ),
    });

    // Disallowed URL rejected
    await expect(
      runner({
        url: 'https://evil.example.com/rates',
        tool: 'web-fetch',
        maxBytes: 1024,
        timeoutMs: 1000,
      })
    ).rejects.toMatchObject({ code: 'VW_FORBIDDEN' });

    // Valid live fetch computes diff_from_prior
    const syncOk = await fetchPublicTariffViaMcp({
      source_id: existingApproved.source_id,
      jurisdiction: 'San Francisco, CA',
      customer_class: 'commercial',
      url: 'https://www.recology.com/recology-san-francisco/rates/',
      parser_version: '1.1.0',
      effective_from: '2026-11-01',
      runProfile: 'synthetic_connected',
      existingApprovedSnapshot: existingApproved,
      mcpRunner: runner,
      parseRules: () => ({ base_rate_minor: 11000, new_tier: '2026-11' }),
    });
    expect(syncOk.status).toBe('candidate_created');
    expect(syncOk.diff_from_prior?.changed_keys).toEqual(['base_rate_minor']);
    expect(syncOk.diff_from_prior?.added_keys).toEqual(['new_tier']);
    expect(syncOk.diff_from_prior?.removed_keys).toEqual(['diversion_discount']);

    // Altered format throwing in parseRules -> upstream_error_preserved
    const altered = await fetchPublicTariffViaMcp({
      source_id: existingApproved.source_id,
      jurisdiction: 'San Francisco, CA',
      customer_class: 'commercial',
      url: 'https://www.recology.com/recology-san-francisco/rates/',
      parser_version: '1.1.0',
      effective_from: '2026-11-01',
      runProfile: 'synthetic_connected',
      existingApprovedSnapshot: existingApproved,
      mcpRunner: runner,
      parseRules: () => {
        throw new Error('Unexpected HTML layout');
      },
    });
    expect(altered.status).toBe('upstream_error_preserved');
    expect(altered.preserve_published).toBe(true);
    expect(altered.candidate_snapshot).toBeNull();
  });

  it('enforces ALLOWED_RECIPIENT_DOMAINS on webhook_email, isolates voice_sim, and reconciles delivery_unknown before retry', async () => {
    const dir = createTempDir();
    const mboxPath = join(dir, 'mailbox.jsonl');

    const adapter = createOutboundChannelAdapter({
      runProfile: 'synthetic_connected',
      dispatchEnabled: true,
      channelMode: 'live_restricted',
      mailboxLogPath: mboxPath,
      webhookEmailUrl: 'https://receptor.veriwaste.local/hook',
      allowedRecipientDomains: ['recology.example', 'veriwaste.local'],
      fetchFn: async () => new Response('{"accepted":true}', { status: 202 }),
    });

    // Reject unknown recipient domain
    await expect(
      adapter.send({
        channel: 'webhook_email',
        org_id: 'org_soma',
        dispute_id: 'disp-1',
        outbox_id: 'outbox-1',
        idempotency_key: 'idem-1',
        recipient: 'attacker@evil.example',
        subject: 'Dispute',
        body_text: 'Body',
      })
    ).rejects.toMatchObject({ code: 'VW_CHANNEL_DISABLED' });

    // Allowed recipient succeeds
    const sentWebhook = await adapter.send({
      channel: 'webhook_email',
      org_id: 'org_soma',
      dispute_id: 'disp-1',
      outbox_id: 'outbox-1',
      idempotency_key: 'idem-1',
      recipient: 'billing@recology.example',
      subject: 'Dispute',
      body_text: 'Body',
    });
    expect(sentWebhook.delivery_status).toBe('sent');

    // in_app_notice & voice_sim
    const notice = await adapter.send({
      channel: 'in_app_notice',
      org_id: 'org_soma',
      dispute_id: 'disp-1',
      outbox_id: 'outbox-2',
      idempotency_key: 'idem-2',
      subject: 'Review needed',
      body_text: 'Check dispute',
    });
    expect(notice.delivery_status).toBe('sent');
    expect(notice.in_app_notice?.title).toBe('Review needed');

    const voice = await adapter.send({
      channel: 'voice_sim',
      org_id: 'org_soma',
      dispute_id: 'disp-1',
      outbox_id: 'outbox-3',
      idempotency_key: 'idem-3',
      voiceAction: 'press_1',
    });
    expect(voice.constitutes_financial_approval).toBe(false);
    expect(voice.voice_event?.recording_blocked).toBe(true);

    // Uncertain delivery reconciliation against local mailbox sink prevents duplicate retry (INT-08)
    const unknownOut = await adapter.send({
      channel: 'local_mailbox',
      org_id: 'org_soma',
      dispute_id: 'disp-2',
      outbox_id: 'outbox-99',
      idempotency_key: 'idem-99',
      recipient: 'ap@recology.example',
      simulateTimeoutAfterSubmit: true,
    });
    expect(unknownOut.delivery_status).toBe('delivery_unknown');

    const reconciled = await reconcileDeliveryUnknown({
      outbox_id: 'outbox-99',
      external_ref: unknownOut.external_ref,
      mailboxLogPath: mboxPath,
    });
    expect(reconciled.action).toBe('mark_sent');
    expect(reconciled.duplicate_prevented).toBe(true);

    // Never reached sink or provider -> safe_to_retry
    const retryable = await reconcileDeliveryUnknown({
      outbox_id: 'outbox-never-sent',
      mailboxLogPath: mboxPath,
      lookupProviderReceipt: async () => ({ status: 'not_found' }),
    });
    expect(retryable.action).toBe('safe_to_retry');
    expect(retryable.duplicate_prevented).toBe(false);
  });
});

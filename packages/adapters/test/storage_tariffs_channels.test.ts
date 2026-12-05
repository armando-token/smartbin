import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import type { MunicipalTariffSnapshot } from '@veriwaste/contracts';
import {
  evaluateChannelPolicy,
  fetchPublicTariffViaMcp,
  loadArchivedTariffSnapshot,
  LocalObjectStore,
  readLocalMailboxSink,
  sanitizeImageDerivative,
  sendLocalMailbox,
  simulateVoiceCallEvent,
  validateAllowedPublicUrl,
} from '../src/index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vw-adapters-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('LocalObjectStore & Image Sanitizer', () => {
  it('streams valid PDF/PNG/JPEG atomically, enforces 413/415, signed tokens, orphan reconciliation, and retention purge', async () => {
    const root = createTempDir();
    const store = new LocalObjectStore(root);

    // 1. Valid PDF ingest
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n', 'ascii');
    const ingested = await store.ingestStream({
      orgId: 'org_soma',
      objectId: 'obj-1',
      filename: 'invoice.pdf',
      claimedMimeType: 'application/pdf',
      stream: Readable.from([pdfBytes.subarray(0, 10), pdfBytes.subarray(10)]),
    });
    expect(ingested.mime_type).toBe('application/pdf');
    expect(ingested.byte_size).toBe(pdfBytes.length);
    expect(ingested.storage_rel_path).toContain('originals/org_soma/');

    // Cross-org read blocked
    expect(() => store.readBytes('org_bayview', ingested.storage_rel_path)).toThrowError(/Cross-organization/);

    // 2. Payload too large (413)
    await expect(
      store.ingestStream({
        orgId: 'org_soma',
        filename: 'huge.pdf',
        maxBytes: 10,
        stream: Readable.from([pdfBytes]),
      })
    ).rejects.toMatchObject({ code: 'VW_PAYLOAD_TOO_LARGE', statusCode: 413 });

    // 3. Unsupported media type / magic byte mismatch (415)
    await expect(
      store.ingestStream({
        orgId: 'org_soma',
        filename: 'fake.pdf',
        claimedMimeType: 'application/pdf',
        stream: Readable.from([Buffer.from('MZ\x90\x00not a pdf')]),
      })
    ).rejects.toMatchObject({ code: 'VW_UNSUPPORTED_MEDIA_TYPE', statusCode: 415 });

    // 4. Signed download token bound to (user_id, org_id, object_id, purpose, exp)
    const secret = 'test-signing-secret';
    const tok = store.createDownloadToken({
      userId: 'user-1',
      orgId: 'org_soma',
      objectId: 'obj-1',
      purpose: 'invoice_pdf',
      ttlSeconds: 60,
      secret,
      nowEpochSeconds: 1000,
    });
    const verified = store.verifyDownloadToken(tok, secret, {
      userId: 'user-1',
      orgId: 'org_soma',
      objectId: 'obj-1',
      purpose: 'invoice_pdf',
      nowEpochSeconds: 1030,
    });
    expect(verified.object_id).toBe('obj-1');

    // Wrong org fails
    expect(() =>
      store.verifyDownloadToken(tok, secret, { orgId: 'org_bayview', nowEpochSeconds: 1030 })
    ).toThrowError(/org mismatch/);

    // Expired token fails
    expect(() =>
      store.verifyDownloadToken(tok, secret, { nowEpochSeconds: 1061 })
    ).toThrowError(/expired/);

    // 5. Orphan staging reconciliation
    const oldPart = join(store.stagingDir, 'orphan.part');
    const freshPart = join(store.stagingDir, 'active.part');
    writeFileSync(oldPart, 'stale');
    writeFileSync(freshPart, 'fresh');
    const oldTime = new Date(Date.now() - 3600_000);
    utimesSync(oldPart, oldTime, oldTime);
    const recon = store.reconcileOrphanStaging(60_000);
    expect(recon.deleted_files).toEqual(['orphan.part']);
    expect(recon.retained_files).toEqual(['active.part']);

    // 6. Retention purge
    const purgeReceipt = store.purgeExpiredObjects({
      orgId: 'org_soma',
      retentionDays: 30,
      asOfDateUtc: new Date('2026-12-01T00:00:00Z'),
      objects: [
        {
          id: 'obj-1',
          org_id: 'org_soma',
          storage_rel_path: ingested.storage_rel_path,
          sanitized_rel_path: null,
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
    });
    expect(purgeReceipt.deleted_count).toBe(1);
    expect(purgeReceipt.deleted_object_ids).toEqual(['obj-1']);
  });

  it('strips EXIF/GPS metadata from JPEG derivatives', async () => {
    const root = createTempDir();
    // Minimal synthetic JPEG with SOI + APP1(EXIF/GPS) + SOS + EOI
    const exifPayload = Buffer.from('Exif\x00\x00GPS_LAT_37.7749', 'ascii');
    const app1Len = Buffer.alloc(2);
    app1Len.writeUInt16BE(exifPayload.length + 2, 0);
    const syntheticJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe1]),
      app1Len,
      exifPayload,
      Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x02, 0xff, 0xd9]),
    ]);

    const res = await sanitizeImageDerivative({
      objectRoot: root,
      orgId: 'org_soma',
      objectId: 'photo-1',
      sourceBytes: syntheticJpeg,
      mimeType: 'image/jpeg',
      useSips: false,
    });

    expect(res.exif_stripped).toBe(true);
    expect(res.gps_stripped).toBe(true);
    expect(res.sanitized_rel_path).toContain('sanitized/org_soma/');
    const store = new LocalObjectStore(root);
    const sanitizedBytes = store.readBytes('org_soma', res.sanitized_rel_path);
    expect(sanitizedBytes.toString('ascii')).not.toContain('GPS_LAT');
  });
});

describe('Apify MCP Tariff Sync & Local Channels', () => {
  it('enforces ALLOWED_PUBLIC_HOSTS and preserves published tariff on upstream error or empty page (E11)', async () => {
    expect(() =>
      validateAllowedPublicUrl('https://169.254.169.254/latest/meta-data')
    ).toThrowError(/private\/metadata/);
    expect(() =>
      validateAllowedPublicUrl('https://evil.example.com/tariffs')
    ).toThrowError(/ALLOWED_PUBLIC_HOSTS/);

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
      parsed_rules: { diversion_discount: true },
      raw_content_ref: 'tariffs/raw/b.txt',
      is_live: true,
      is_replay: false,
      status: 'approved',
      reviewed_by: null,
      reviewed_at: null,
      created_at: '2026-10-01T00:00:00Z',
    };

    // Upstream 500 or empty page -> preserves published snapshot cleanly
    const errRes = await fetchPublicTariffViaMcp({
      source_id: existingApproved.source_id,
      jurisdiction: 'San Francisco, CA',
      customer_class: 'commercial',
      url: 'https://www.recology.com/recology-san-francisco/rates/',
      parser_version: '1.0.0',
      effective_from: '2026-11-01',
      runProfile: 'local_connected',
      replayMode: false,
      existingApprovedSnapshot: existingApproved,
      mcpRunner: async () => ({
        finalUrl: 'https://www.recology.com/recology-san-francisco/rates/',
        statusCode: 503,
        contentType: 'text/html',
        body: '',
      }),
    });
    expect(errRes.status).toBe('upstream_error_preserved');
    expect(errRes.preserve_published).toBe(true);
    expect(errRes.candidate_snapshot).toBeNull();

    // Archived snapshot never tagged is_live: true
    const replayed = loadArchivedTariffSnapshot(existingApproved);
    expect(replayed.is_live).toBe(false);
    expect(replayed.is_replay).toBe(true);
  });

  it('enforces channel policy, simulates DeliveryUnknown (E09), and ensures Press-1 is not financial approval', () => {
    const dir = createTempDir();
    const mboxPath = join(dir, 'mailbox.jsonl');

    expect(() =>
      evaluateChannelPolicy({
        runProfile: 'local_offline',
        dispatchEnabled: false,
        channelMode: 'local_mailbox',
        recipientChannel: 'local_mailbox',
        recipientEmail: 'ap@recology.example',
      })
    ).toThrowError(/disabled/);

    // E09 timeout after submit writes accepted sink entry & returns delivery_unknown
    const msg = sendLocalMailbox({
      org_id: 'org_soma',
      dispute_id: 'disp-1',
      outbox_id: 'outbox-12345678',
      recipient: 'billing@recology.local',
      subject: 'Dispute INV-2026-001',
      body_text: 'Claiming $100.00 diversion discount shortfall.',
      mailboxLogPath: mboxPath,
      simulateTimeoutAfterSubmit: true,
    });
    expect(msg.delivery_status).toBe('delivery_unknown');
    expect(msg.is_simulated).toBe(true);
    const sinkEntries = readLocalMailboxSink(mboxPath);
    expect(sinkEntries).toHaveLength(1);
    expect(sinkEntries[0]!.external_ref).toBe(msg.external_ref);

    // Voice simulator: Press-1 human join blocks recording & is NOT financial approval
    const voiceJoin = simulateVoiceCallEvent({
      org_id: 'org_soma',
      dispute_id: 'disp-1',
      action: 'press_1',
      dtmf_digit: '1',
    });
    expect(voiceJoin.state).toBe('joined');
    expect(voiceJoin.human_joined).toBe(true);
    expect(voiceJoin.recording_blocked).toBe(true);
    expect(voiceJoin.constitutes_financial_approval).toBe(false);
  });
});

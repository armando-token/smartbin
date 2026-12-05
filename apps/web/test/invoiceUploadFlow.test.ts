import { describe, expect, it } from 'vitest';
import type { CreateAuditResponse, UploadResponse } from '@veriwaste/contracts';
import {
  createInitialInvoiceFlowState,
  executeInvoiceUploadAndAudit,
  prepareInvoiceFlowForFile,
} from '../src/utils/invoiceUploadFlow';

const SITE_ID = '33333333-3333-4333-8333-333333333333';
const OBJECT_ID = '44444444-4444-4444-8444-444444444444';
const AUDIT_ID = '55555555-5555-4555-8555-555555555555';
const JOB_ID = '66666666-6666-4666-8666-666666666666';
const TRACE_ID = '77777777-7777-4777-8777-777777777777';

const MOCK_UPLOAD: UploadResponse = {
  object_id: OBJECT_ID,
  sha256: 'a'.repeat(64),
  mime_type: 'application/pdf',
  byte_size: 1200,
};

const MOCK_AUDIT_RES: CreateAuditResponse = {
  audit_id: AUDIT_ID,
  revision_number: 1,
  job_id: JOB_ID,
  trace_id: TRACE_ID,
  deduplicated: false,
};

describe('executeInvoiceUploadAndAudit (Decision 3 idempotency & offline guard)', () => {
  it('completes Subir y revisar in one flow when online and upload + audit succeed', async () => {
    const file = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    const uploadKeys: Array<string | undefined> = [];
    const auditKeys: Array<string | undefined> = [];

    const state0 = prepareInvoiceFlowForFile(createInitialInvoiceFlowState(), 'inv.pdf::8::1');
    const result = await executeInvoiceUploadAndAudit(state0, {
      siteId: SITE_ID,
      purpose: 'invoice_pdf',
      file,
      filename: 'inv.pdf',
      isOnline: true,
      offlineMessage: 'Sin conexión. Vuelve a intentarlo cuando tengas internet.',
      allowFinancials: true,
      contractRevision: 1,
      uploadFile: async ({ idempotencyKey }) => {
        uploadKeys.push(idempotencyKey);
        return MOCK_UPLOAD;
      },
      createAudit: async (_payload, idempotencyKey) => {
        auditKeys.push(idempotencyKey);
        return MOCK_AUDIT_RES;
      },
    });

    expect(result.stage).toBe('completed');
    expect(result.error).toBeNull();
    expect(result.uploadedObject?.object_id).toBe(OBJECT_ID);
    expect(result.auditResult?.audit_id).toBe(AUDIT_ID);
    expect(uploadKeys).toHaveLength(1);
    expect(uploadKeys[0]).toBeTruthy();
    expect(auditKeys).toHaveLength(1);
    expect(auditKeys[0]).toBeTruthy();
  });

  it('preserves the exact upload idempotencyKey when retrying a failed upload', async () => {
    const file = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    const seenUploadKeys: Array<string | undefined> = [];
    let attempt = 0;

    const state0 = prepareInvoiceFlowForFile(createInitialInvoiceFlowState(), 'inv.pdf::8::1');
    const failedState = await executeInvoiceUploadAndAudit(state0, {
      siteId: SITE_ID,
      purpose: 'invoice_pdf',
      file,
      filename: 'inv.pdf',
      isOnline: true,
      offlineMessage: 'Sin conexión. Vuelve a intentarlo cuando tengas internet.',
      allowFinancials: true,
      uploadFile: async ({ idempotencyKey }) => {
        attempt += 1;
        seenUploadKeys.push(idempotencyKey);
        throw new Error('Temporary upload outage');
      },
      createAudit: async () => MOCK_AUDIT_RES,
    });

    expect(failedState.stage).toBe('error');
    expect(failedState.failedStep).toBe('upload');
    expect(failedState.uploadedObject).toBeNull();

    const retriedState = await executeInvoiceUploadAndAudit(failedState, {
      siteId: SITE_ID,
      purpose: 'invoice_pdf',
      file,
      filename: 'inv.pdf',
      isOnline: true,
      offlineMessage: 'Sin conexión. Vuelve a intentarlo cuando tengas internet.',
      allowFinancials: true,
      uploadFile: async ({ idempotencyKey }) => {
        attempt += 1;
        seenUploadKeys.push(idempotencyKey);
        return MOCK_UPLOAD;
      },
      createAudit: async () => MOCK_AUDIT_RES,
    });

    expect(attempt).toBe(2);
    expect(seenUploadKeys[0]).toBeDefined();
    expect(seenUploadKeys[1]).toBe(seenUploadKeys[0]);
    expect(retriedState.stage).toBe('completed');
    expect(retriedState.auditResult?.audit_id).toBe(AUDIT_ID);
  });

  it('skips re-upload and reuses saved object_id + auditIdempotencyKey if audit creation fails after upload succeeds', async () => {
    const file = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    let uploadCalls = 0;
    const seenAuditObjectIds: string[] = [];
    const seenAuditKeys: Array<string | undefined> = [];

    const state0 = prepareInvoiceFlowForFile(createInitialInvoiceFlowState(), 'inv.pdf::8::2');
    const failedAuditState = await executeInvoiceUploadAndAudit(state0, {
      siteId: SITE_ID,
      purpose: 'invoice_pdf',
      file,
      filename: 'inv.pdf',
      isOnline: true,
      offlineMessage: 'Sin conexión. Vuelve a intentarlo cuando tengas internet.',
      allowFinancials: true,
      uploadFile: async () => {
        uploadCalls += 1;
        return MOCK_UPLOAD;
      },
      createAudit: async (payload, idempotencyKey) => {
        seenAuditObjectIds.push(payload.object_id);
        seenAuditKeys.push(idempotencyKey);
        throw new Error('503 Audit service busy');
      },
    });

    expect(failedAuditState.stage).toBe('error');
    expect(failedAuditState.failedStep).toBe('audit');
    expect(failedAuditState.uploadedObject?.object_id).toBe(OBJECT_ID);
    expect(uploadCalls).toBe(1);

    const recoveredState = await executeInvoiceUploadAndAudit(failedAuditState, {
      siteId: SITE_ID,
      purpose: 'invoice_pdf',
      file,
      filename: 'inv.pdf',
      isOnline: true,
      offlineMessage: 'Sin conexión. Vuelve a intentarlo cuando tengas internet.',
      allowFinancials: true,
      uploadFile: async () => {
        uploadCalls += 1;
        return MOCK_UPLOAD;
      },
      createAudit: async (payload, idempotencyKey) => {
        seenAuditObjectIds.push(payload.object_id);
        seenAuditKeys.push(idempotencyKey);
        return MOCK_AUDIT_RES;
      },
    });

    expect(uploadCalls).toBe(1);
    expect(seenAuditObjectIds).toEqual([OBJECT_ID, OBJECT_ID]);
    expect(seenAuditKeys[0]).toBeDefined();
    expect(seenAuditKeys[1]).toBe(seenAuditKeys[0]);
    expect(recoveredState.stage).toBe('completed');
    expect(recoveredState.auditResult?.audit_id).toBe(AUDIT_ID);
  });

  it('blocks invoice execution offline with exact message and makes zero network calls', async () => {
    const file = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
    let networkCalls = 0;

    const state0 = prepareInvoiceFlowForFile(createInitialInvoiceFlowState(), 'inv.pdf::8::3');
    const offlineEs = await executeInvoiceUploadAndAudit(state0, {
      siteId: SITE_ID,
      purpose: 'invoice_pdf',
      file,
      filename: 'inv.pdf',
      isOnline: false,
      offlineMessage: 'Sin conexión. Vuelve a intentarlo cuando tengas internet.',
      allowFinancials: true,
      uploadFile: async () => {
        networkCalls += 1;
        return MOCK_UPLOAD;
      },
      createAudit: async () => {
        networkCalls += 1;
        return MOCK_AUDIT_RES;
      },
    });

    expect(networkCalls).toBe(0);
    expect(offlineEs.stage).toBe('error');
    expect(offlineEs.error).toBe('Sin conexión. Vuelve a intentarlo cuando tengas internet.');
  });
});

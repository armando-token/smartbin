import type { CreateAuditResponse, UploadPurpose, UploadResponse } from '@veriwaste/contracts';
import { ApiClientError } from '../api/client';
import { createClientUuid } from './format';

export type InvoiceUploadStage =
  | 'idle'
  | 'uploading'
  | 'auditing'
  | 'reviewing_contract'
  | 'completed'
  | 'error';

export interface InvoiceUploadFlowState {
  fileKey: string;
  uploadIdempotencyKey: string;
  auditIdempotencyKey: string;
  uploadedObject: UploadResponse | null;
  auditResult: CreateAuditResponse | null;
  stage: InvoiceUploadStage;
  error: string | null;
  failedStep: 'upload' | 'audit' | null;
}

export interface ExecuteInvoiceUploadDeps {
  siteId: string;
  purpose: UploadPurpose;
  file: Blob;
  filename: string;
  isOnline: boolean;
  offlineMessage: string;
  allowFinancials: boolean;
  contractRevision?: number;
  uploadFile: (params: {
    siteId: string;
    purpose: UploadPurpose;
    file: Blob;
    filename: string;
    idempotencyKey?: string;
  }) => Promise<UploadResponse>;
  createAudit: (
    payload: { object_id: string; site_id: string; contract_revision?: number },
    idempotencyKey?: string
  ) => Promise<CreateAuditResponse>;
  onStageChange?: (stage: InvoiceUploadStage, state: InvoiceUploadFlowState) => void;
}

export function computeFileFingerprint(file: { name: string; size: number; lastModified?: number }): string {
  return `${file.name}::${file.size}::${file.lastModified ?? 0}`;
}

export function createInitialInvoiceFlowState(fileKey = ''): InvoiceUploadFlowState {
  return {
    fileKey,
    uploadIdempotencyKey: createClientUuid(),
    auditIdempotencyKey: createClientUuid(),
    uploadedObject: null,
    auditResult: null,
    stage: 'idle',
    error: null,
    failedStep: null,
  };
}

export function prepareInvoiceFlowForFile(
  prev: InvoiceUploadFlowState,
  nextFileKey: string
): InvoiceUploadFlowState {
  if (prev.fileKey === nextFileKey && prev.fileKey !== '') {
    return prev;
  }
  return createInitialInvoiceFlowState(nextFileKey);
}

function formatFlowError(err: unknown, fallback: string): string {
  if (err instanceof ApiClientError) {
    return `${err.code}: ${err.message}${err.traceId ? ` (trace: ${err.traceId})` : ''}`;
  }
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}

/**
 * Runs invoice/document upload + deterministic audit creation while preserving
 * idempotency keys across upload retries and reusing an already-stored object_id
 * if failure occurs after upload succeeds.
 */
export async function executeInvoiceUploadAndAudit(
  prevState: InvoiceUploadFlowState,
  deps: ExecuteInvoiceUploadDeps
): Promise<InvoiceUploadFlowState> {
  if (!deps.isOnline) {
    const offlineState: InvoiceUploadFlowState = {
      ...prevState,
      stage: 'error',
      error: deps.offlineMessage,
      failedStep: prevState.uploadedObject ? 'audit' : 'upload',
    };
    deps.onStageChange?.('error', offlineState);
    return offlineState;
  }

  let current: InvoiceUploadFlowState = {
    ...prevState,
    error: null,
    failedStep: null,
  };

  // Step 1: Upload only if we do not already have a stored object_id for this file retry cycle
  if (!current.uploadedObject) {
    current = { ...current, stage: 'uploading' };
    deps.onStageChange?.('uploading', current);
    try {
      const uploaded = await deps.uploadFile({
        siteId: deps.siteId,
        purpose: deps.purpose,
        file: deps.file,
        filename: deps.filename,
        idempotencyKey: current.uploadIdempotencyKey,
      });
      current = {
        ...current,
        uploadedObject: uploaded,
      };
    } catch (err) {
      const failed: InvoiceUploadFlowState = {
        ...current,
        stage: 'error',
        failedStep: 'upload',
        error: formatFlowError(err, 'Upload failed'),
      };
      deps.onStageChange?.('error', failed);
      return failed;
    }
  }

  // Step 2: If invoice_pdf + financial permission, trigger deterministic audit reusing object_id
  const uploadedObj = current.uploadedObject;
  if (deps.purpose === 'invoice_pdf' && deps.allowFinancials && uploadedObj) {
    if (current.auditResult) {
      return {
        ...current,
        stage: 'completed',
      };
    }
    current = { ...current, stage: 'auditing' };
    deps.onStageChange?.('auditing', current);
    try {
      const auditRes = await deps.createAudit(
        {
          object_id: uploadedObj.object_id,
          site_id: deps.siteId,
          ...(deps.contractRevision && deps.contractRevision > 0
            ? { contract_revision: deps.contractRevision }
            : {}),
        },
        current.auditIdempotencyKey
      );
      const completed: InvoiceUploadFlowState = {
        ...current,
        auditResult: auditRes,
        stage: 'completed',
        error: null,
        failedStep: null,
      };
      deps.onStageChange?.('completed', completed);
      return completed;
    } catch (err) {
      const failedAudit: InvoiceUploadFlowState = {
        ...current,
        stage: 'error',
        failedStep: 'audit',
        error: formatFlowError(err, 'Audit creation failed'),
      };
      deps.onStageChange?.('error', failedAudit);
      return failedAudit;
    }
  }

  const completedUploadOnly: InvoiceUploadFlowState = {
    ...current,
    stage: 'completed',
    error: null,
    failedStep: null,
  };
  deps.onStageChange?.('completed', completedUploadOnly);
  return completedUploadOnly;
}

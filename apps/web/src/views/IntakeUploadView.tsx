import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  Camera,
  CheckCircle2,
  ExternalLink,
  FileText,
  Pencil,
  QrCode,
  RefreshCw,
  Upload,
  WifiOff,
} from 'lucide-react';
import {
  canCaptureEvidence,
  canViewFinancials,
  EVIDENCE_PHASES_LIST,
  FILL_BANDS_LIST,
  PHOTO_QUALITY_LIST,
} from './intakeHelpers';
import type {
  AuthMeResponse,
  ContractReviewDto,
  CreateAuditResponse,
  EvidencePhase,
  FillBand,
  MaterialLabel,
  PhotoQualityStatus,
  ProposedContractClause,
  PublishContractReviewResponse,
  Site,
  UploadPurpose,
  UploadResponse,
  WasteStream,
} from '@veriwaste/contracts';
import { computeWeeklyCy } from '@veriwaste/domain';
import type { ShellActionEvent } from '../App';
import { apiClient, ApiClientError } from '../api/client';
import type { AiStripStatus } from '../components/AiStatusStrip';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';
import { VisualStateBadge } from '../components/VisualStateBadge';
import {
  getMaterialLabel,
  MATERIAL_CATALOG,
  TRANSLATIONS,
  type Locale,
} from '../i18n/translations';
import { createClientUuid, formatDateTimeShort, formatUnitValue } from '../utils/format';
import {
  computeFileFingerprint,
  createInitialInvoiceFlowState,
  executeInvoiceUploadAndAudit,
  prepareInvoiceFlowForFile,
  type InvoiceUploadFlowState,
} from '../utils/invoiceUploadFlow';
import {
  enqueuePendingCapture,
  loadPendingCaptures,
  setOfflineQueueUserScope,
  syncPendingCaptures,
  type OfflinePendingCapture,
} from '../utils/offlineQueue';

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

type IntakeTab = 'upload' | 'contracts' | 'capture' | 'queue';

interface IntakeUploadViewProps {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  selectedSiteId: string;
  onSelectSiteId: (siteId: string) => void;
  browserOnline: boolean;
  simulatedOffline?: boolean;
  onToggleSimulatedOffline?: (val: boolean) => void;
  onOpenAudit: (auditId: string) => void;
  onOpenTrace: (traceId: string) => void;
  onQueueCountChange: (count: number) => void;
  onAuditsChanged?: () => void;
  initialUploadPurpose?: UploadPurpose;
  initialUploadResult?: UploadResponse | null;
  initialTab?: IntakeTab;
  navigationRequest?: { tab: IntakeTab; nonce: number } | null;
  hideTopTabs?: boolean;
  onUnsavedChange?: (flowLabel: string | null) => void;
  shellAction?: ShellActionEvent;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

export function IntakeUploadView({
  session,
  locale,
  sites,
  selectedSiteId,
  onSelectSiteId,
  browserOnline,
  simulatedOffline = false,
  onToggleSimulatedOffline: _onToggleSimulatedOffline,
  onOpenAudit,
  onOpenTrace,
  onQueueCountChange,
  onAuditsChanged,
  initialUploadPurpose = 'invoice_pdf',
  initialUploadResult = null,
  initialTab = 'upload',
  navigationRequest = null,
  hideTopTabs = false,
  onUnsavedChange,
  shellAction,
  onAiStatus,
}: IntakeUploadViewProps) {
  const t = TRANSLATIONS[locale];
  const isOnline = browserOnline && !simulatedOffline;
  const allowCapture = canCaptureEvidence(session.role);
  const allowFinancials = canViewFinancials(session.role);

  const [activeTab, setActiveTab] = useState<IntakeTab>(initialTab);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const docsScrollRef = useRef<HTMLDivElement | null>(null);
  const contractsScrollRef = useRef<HTMLDivElement | null>(null);
  const captureScrollRef = useRef<HTMLDivElement | null>(null);
  const queueScrollRef = useRef<HTMLDivElement | null>(null);

  function selectIntakeTab(next: IntakeTab) {
    setActiveTab(next);
    const refMap = {
      upload: docsScrollRef,
      contracts: contractsScrollRef,
      capture: captureScrollRef,
      queue: queueScrollRef,
    } as const;
    const target = refMap[next]?.current;
    if (target && typeof target.scrollTo === 'function') {
      target.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  const selectedSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null,
    [sites, selectedSiteId]
  );

  const weeklySummary = useMemo(() => {
    if (!selectedSite) return null;
    return computeWeeklyCy(selectedSite.bins_config, false);
  }, [selectedSite]);

  // QR Scanner state
  const [qrManualInput, setQrManualInput] = useState('');
  const [qrScanning, setQrScanning] = useState(false);
  const [qrStatus, setQrStatus] = useState<string | null>(null);
  const qrVideoRef = useRef<HTMLVideoElement | null>(null);
  const qrStreamRef = useRef<MediaStream | null>(null);
  const qrRafRef = useRef<number | null>(null);

  // Document Upload & Audit Trigger state
  const [uploadPurpose, setUploadPurpose] = useState<UploadPurpose>(initialUploadPurpose);
  const [docStream, setDocStream] = useState<WasteStream>('trash');
  const [periodStart, setPeriodStart] = useState('2026-10-01');
  const [periodEnd, setPeriodEnd] = useState('2026-10-31');
  const [contractRevision, setContractRevision] = useState('1');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStage, setUploadStage] = useState<'idle' | 'uploading' | 'auditing' | 'reviewing_contract'>('idle');
  const [uploadResult, setUploadResult] = useState<UploadResponse | null>(initialUploadResult);
  const [auditResult, setAuditResult] = useState<CreateAuditResponse | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const [docFlowState, setDocFlowState] = useState<InvoiceUploadFlowState>(() => ({
    ...createInitialInvoiceFlowState(),
    uploadedObject: initialUploadResult,
  }));

  // Contract Review workflow state (DEF-05)
  const [contractReviewsList, setContractReviewsList] = useState<ContractReviewDto[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(false);
  const [isEditingClauses, setIsEditingClauses] = useState(false);
  const [contractConflictError, setContractConflictError] = useState(false);
  const [contractVendorName, setContractVendorName] = useState('');
  const [contractAccountNumber, setContractAccountNumber] = useState('');
  const [contractCode, setContractCode] = useState('CONTRACT-2026-01');
  const [contractEffectiveFrom, setContractEffectiveFrom] = useState('2026-01-01');
  const [contractEffectiveTo, setContractEffectiveTo] = useState('');
  const [contractReview, setContractReview] = useState<ContractReviewDto | null>(null);
  const [editableClauses, setEditableClauses] = useState<ProposedContractClause[]>([]);
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [publishResult, setPublishResult] = useState<PublishContractReviewResponse | null>(null);

  // 2-Step Mobile Bin Capture state
  const [captureStep, setCaptureStep] = useState<1 | 2>(1);
  const [binId, setBinId] = useState('');
  const [binStream, setBinStream] = useState<WasteStream>('compost');
  const [phase, setPhase] = useState<EvidencePhase>('pre_pickup');
  const [capturedFile, setCapturedFile] = useState<Blob | null>(null);
  const [capturedFileName, setCapturedFileName] = useState('bin_capture.jpg');
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(null);
  const [webcamActive, setWebcamActive] = useState(false);
  const captureVideoRef = useRef<HTMLVideoElement | null>(null);
  const captureStreamRef = useRef<MediaStream | null>(null);

  // Separate capture_ms vs inference_ms timers
  const captureStartRef = useRef<number | null>(null);
  const [captureMs, setCaptureMs] = useState<number>(0);
  const [inferenceMs, setInferenceMs] = useState<number>(0);

  // Step 2 Label / Fill / Quality confirmation state
  const [fillBand, setFillBand] = useState<FillBand>('50_75');
  const [qualityStatus, setQualityStatus] = useState<PhotoQualityStatus>('ok');
  const [selectedCodes, setSelectedCodes] = useState<string[]>(['COMPOST_FOOD_SCRAPS']);
  const [abstentionReason, setAbstentionReason] = useState('');
  const [captureSubmitting, setCaptureSubmitting] = useState(false);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  // Offline Queue state (IndexedDB scoped by org_id + user_id)
  const [pendingQueue, setPendingQueue] = useState<OfflinePendingCapture[]>([]);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!shellAction || shellAction.nonce === 0) return;
    if (shellAction.kind === 'primary') {
      selectIntakeTab('upload');
      if (!isOnline) {
        setDocError(t.invoiceOfflineNotice);
        return;
      }
      if (selectedFile && selectedSite && !uploading) {
        void handleUploadFile();
        return;
      }
      fileInputRef.current?.click();
    }
  }, [shellAction?.nonce, shellAction?.kind]);

  useEffect(() => {
    if (navigationRequest && navigationRequest.nonce > 0) {
      selectIntakeTab(navigationRequest.tab);
    }
  }, [navigationRequest?.nonce, navigationRequest?.tab]);

  useEffect(() => {
    let cancelled = false;
    setOfflineQueueUserScope(session.org.id, session.user.id);
    void (async () => {
      const items = await loadPendingCaptures(session.org.id, session.user.id);
      if (cancelled) return;
      setPendingQueue(items);
      if (isOnline && items.length > 0) {
        setSyncingQueue(true);
        try {
          const res = await syncPendingCaptures(session.org.id, session.user.id);
          if (!cancelled) {
            const remaining = await loadPendingCaptures(session.org.id, session.user.id);
            setPendingQueue(remaining);
            if (res.syncedCount > 0 || res.failedCount > 0 || res.authRevokedBlocked) {
              setSyncMessage(
                `${res.authRevokedBlocked ? 'Auth revoked (401/403) — sync halted. ' : ''}Synced ${
                  res.syncedCount
                }, failed ${res.failedCount}${res.errors.length ? `: ${res.errors[0]}` : ''}`
              );
            }
          }
        } finally {
          if (!cancelled) setSyncingQueue(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session.org.id, session.user.id]);

  useEffect(() => {
    if (selectedSite) {
      setContractVendorName((prev) => prev || selectedSite.vendor_name);
      setContractAccountNumber((prev) => prev || selectedSite.vendor_account_number);
    }
  }, [selectedSite]);

  useEffect(() => {
    if (!onUnsavedChange) return;
    if (selectedFile && docFlowState.stage !== 'completed') {
      onUnsavedChange(locale === 'es' ? 'Archivo seleccionado sin subir' : 'Selected document draft');
    } else if (isEditingClauses && contractReview) {
      onUnsavedChange(locale === 'es' ? 'Edición de cláusulas de contrato' : 'Contract clause edits');
    } else if (capturedFile) {
      onUnsavedChange(locale === 'es' ? 'Foto de captura pendiente de envío' : 'Unsaved capture photo');
    } else {
      onUnsavedChange(null);
    }
  }, [selectedFile, docFlowState.stage, isEditingClauses, contractReview, capturedFile, locale, onUnsavedChange]);

  async function refreshContractReviews() {
    if (!allowFinancials) return;
    setLoadingReviews(true);
    try {
      const list = await apiClient.listContractReviews();
      setContractReviewsList(list);
    } catch {
      // Non-fatal list fetch when unmocked
    } finally {
      setLoadingReviews(false);
    }
  }

  useEffect(() => {
    if (allowFinancials) {
      void refreshContractReviews();
    }
  }, [session.org.id, allowFinancials]);

  useEffect(() => {
    if (selectedSite && selectedSite.bins_config.length > 0) {
      const exists = selectedSite.bins_config.some((b) => b.bin_id === binId);
      if (!exists) {
        const first = selectedSite.bins_config[0]!;
        setBinId(first.bin_id);
        setBinStream(first.stream);
      }
    }
  }, [selectedSite, binId]);

  useEffect(() => {
    onQueueCountChange(pendingQueue.length);
  }, [pendingQueue.length, onQueueCountChange]);

  useEffect(() => {
    return () => {
      stopQrScanner();
      stopWebcamPreview();
    };
  }, []);

  useEffect(() => {
    if (!isOnline || pendingQueue.length === 0) return;
    let cancelled = false;
    void (async () => {
      setSyncingQueue(true);
      try {
        const res = await syncPendingCaptures(session.org.id, session.user.id);
        if (!cancelled) {
          const remaining = await loadPendingCaptures(session.org.id, session.user.id);
          setPendingQueue(remaining);
          if (res.syncedCount > 0 || res.failedCount > 0 || res.authRevokedBlocked) {
            setSyncMessage(
              `${res.authRevokedBlocked ? 'Auth revoked (401/403) — sync halted. ' : ''}Synced ${
                res.syncedCount
              }, failed ${res.failedCount}${res.errors.length ? `: ${res.errors[0]}` : ''}`
            );
          }
        }
      } finally {
        if (!cancelled) setSyncingQueue(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOnline, session.org.id, session.user.id]);

  function applyQrPayload(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    try {
      if (trimmed.startsWith('{')) {
        const parsed = JSON.parse(trimmed) as {
          site_id?: string;
          bin_id?: string;
          stream?: WasteStream;
        };
        if (parsed.site_id && sites.some((s) => s.id === parsed.site_id)) {
          onSelectSiteId(parsed.site_id);
        }
        if (parsed.bin_id) setBinId(parsed.bin_id);
        if (parsed.stream) setBinStream(parsed.stream);
        setQrStatus(`QR locked: site=${parsed.site_id ?? selectedSite?.id}, bin=${parsed.bin_id ?? binId}`);
      } else if (trimmed.includes(':')) {
        const [sId, bId, st] = trimmed.split(':');
        if (sId && sites.some((s) => s.id === sId)) onSelectSiteId(sId);
        if (bId) setBinId(bId);
        if (st && (st === 'trash' || st === 'recycling' || st === 'compost')) {
          setBinStream(st);
        }
        setQrStatus(`QR locked: ${trimmed}`);
      } else {
        setBinId(trimmed);
        setQrStatus(`Bin ID locked from QR: ${trimmed}`);
      }
      captureStartRef.current = performance.now();
    } catch {
      setQrStatus('Invalid QR format. Expected JSON {"site_id","bin_id","stream"} or siteId:binId.');
    }
  }

  async function startQrScanner() {
    setQrStatus(null);
    if (!window.BarcodeDetector || !navigator.mediaDevices?.getUserMedia) {
      setQrStatus('BarcodeDetector unavailable in this browser — use manual QR JSON/code input below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      qrStreamRef.current = stream;
      setQrScanning(true);
      if (qrVideoRef.current) {
        qrVideoRef.current.srcObject = stream;
        await qrVideoRef.current.play();
      }
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const tick = async () => {
        if (!qrVideoRef.current || !qrStreamRef.current) return;
        try {
          const codes = await detector.detect(qrVideoRef.current);
          if (codes.length > 0 && codes[0]?.rawValue) {
            setQrManualInput(codes[0].rawValue);
            applyQrPayload(codes[0].rawValue);
            stopQrScanner();
            return;
          }
        } catch {
          // continue scanning frames
        }
        qrRafRef.current = requestAnimationFrame(() => void tick());
      };
      qrRafRef.current = requestAnimationFrame(() => void tick());
    } catch (err) {
      setQrStatus(
        `Camera QR error: ${err instanceof Error ? err.message : 'Permission denied'}. Use manual input.`
      );
      stopQrScanner();
    }
  }

  function stopQrScanner() {
    if (qrRafRef.current !== null) {
      cancelAnimationFrame(qrRafRef.current);
      qrRafRef.current = null;
    }
    if (qrStreamRef.current) {
      for (const tr of qrStreamRef.current.getTracks()) tr.stop();
      qrStreamRef.current = null;
    }
    setQrScanning(false);
  }

  function handleSelectUploadFile(f: File | null) {
    setSelectedFile(f);
    setUploadResult(null);
    setAuditResult(null);
    setDocError(null);
    if (!f) {
      setDocFlowState(createInitialInvoiceFlowState());
      return;
    }
    const fp = computeFileFingerprint(f);
    setDocFlowState((prev) => prepareInvoiceFlowForFile(prev, fp));
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    if (!isOnline) {
      setDocError(t.invoiceOfflineNotice);
      return;
    }
    const f = e.dataTransfer.files?.[0];
    if (f) {
      handleSelectUploadFile(f);
    }
  }

  async function runAuditForObject(objectId: string) {
    if (!selectedSite) return;
    setUploadStage('auditing');
    onAiStatus?.({
      state: 'thinking',
      message:
        locale === 'es'
          ? 'Ejecutando auditoría determinista al centavo…'
          : 'Running deterministic cent-exact invoice audit pipeline…',
      stepLabel: 'AUDITING',
    });
    const revNum = parseInt(contractRevision, 10);
    const res = await apiClient.createAudit(
      {
        object_id: objectId,
        site_id: selectedSite.id,
        ...(Number.isInteger(revNum) && revNum > 0 ? { contract_revision: revNum } : {}),
      },
      docFlowState.auditIdempotencyKey
    );
    setAuditResult(res);
    onAiStatus?.(
      {
        state: 'idle',
        message: `Audit ${res.audit_id.slice(0, 8)} ready (rev ${res.revision_number}).`,
        stepLabel: 'AUDIT READY',
      },
      [{ label: `Open Audit ${res.audit_id.slice(0, 8)}`, view: 'cases', auditId: res.audit_id }]
    );
    onUnsavedChange?.(null);
    onOpenAudit(res.audit_id);
  }

  async function startContractReviewForObject(objectId: string) {
    if (!selectedSite) return;
    setUploadStage('reviewing_contract');
    setPublishResult(null);
    setContractConflictError(false);
    const created = await apiClient.createContractReview({
      object_id: objectId,
      site_id: selectedSite.id,
      vendor_name: contractVendorName.trim() || selectedSite.vendor_name,
      vendor_account_number:
        contractAccountNumber.trim() || selectedSite.vendor_account_number,
      contract_code: contractCode.trim() || 'CONTRACT-2026-01',
      currency: 'USD',
      precedence_tier: 10,
      effective_from: contractEffectiveFrom,
      effective_to: contractEffectiveTo.trim() ? contractEffectiveTo.trim() : null,
      proposed_clauses: [],
      reviewer_notes: reviewerNotes.trim() || null,
    });
    setContractReview(created);
    setEditableClauses(created.proposed_clauses);
    setReviewerNotes(created.reviewer_notes ?? '');
    setIsEditingClauses(false);
    setActiveTab('contracts');
    void refreshContractReviews();
    onAiStatus?.({
      state: 'idle',
      message: `Loaded contract review v${created.expected_version} (${created.proposed_clauses.length} clauses).`,
      stepLabel: 'CONTRACT REVIEW',
    });
  }

  async function handleUploadFile(e?: FormEvent) {
    e?.preventDefault();
    if (!isOnline) {
      setDocError(t.invoiceOfflineNotice);
      onAiStatus?.({ state: 'idle', message: t.invoiceOfflineNotice, stepLabel: 'OFFLINE' });
      return;
    }
    if (!selectedSite || !selectedFile) return;

    setDocError(null);
    setAuditResult(null);
    setUploading(true);
    try {
      const revNum = parseInt(contractRevision, 10);
      const nextFlow = await executeInvoiceUploadAndAudit(docFlowState, {
        siteId: selectedSite.id,
        purpose: uploadPurpose,
        file: selectedFile,
        filename: selectedFile.name,
        isOnline,
        offlineMessage: t.invoiceOfflineNotice,
        allowFinancials,
        contractRevision: Number.isInteger(revNum) && revNum > 0 ? revNum : undefined,
        uploadFile: apiClient.uploadFile.bind(apiClient),
        createAudit: apiClient.createAudit.bind(apiClient),
        onStageChange: (stage, updated) => {
          setDocFlowState(updated);
          if (stage === 'uploading') {
            setUploadStage('uploading');
            onAiStatus?.({
              state: 'thinking',
              message:
                locale === 'es'
                  ? `Subiendo ${selectedFile.name} a almacenamiento privado Base44…`
                  : `Uploading ${selectedFile.name} to private Base44 storage…`,
              stepLabel: 'UPLOADING',
            });
          } else if (stage === 'auditing') {
            setUploadStage('auditing');
            onAiStatus?.({
              state: 'thinking',
              message:
                locale === 'es'
                  ? 'Ejecutando auditoría determinista al centavo…'
                  : 'Running deterministic cent-exact invoice audit pipeline…',
              stepLabel: 'AUDITING',
            });
          }
        },
      });

      setDocFlowState(nextFlow);
      if (nextFlow.uploadedObject) {
        setUploadResult(nextFlow.uploadedObject);
      }

      if (nextFlow.error) {
        setDocError(nextFlow.error);
        onAiStatus?.({ state: 'idle', message: nextFlow.error, stepLabel: 'RETRY READY' });
        return;
      }

      if (nextFlow.auditResult) {
        setAuditResult(nextFlow.auditResult);
        onAiStatus?.(
          {
            state: 'idle',
            message: `Audit ${nextFlow.auditResult.audit_id.slice(0, 8)} ready (rev ${nextFlow.auditResult.revision_number}).`,
            stepLabel: 'AUDIT READY',
          },
          [
            {
              label: `Open Audit ${nextFlow.auditResult.audit_id.slice(0, 8)}`,
              view: 'cases',
              auditId: nextFlow.auditResult.audit_id,
            },
          ]
        );
        onUnsavedChange?.(null);
        onAuditsChanged?.();
        onOpenAudit(nextFlow.auditResult.audit_id);
        return;
      }

      if (uploadPurpose === 'contract_pdf' && allowFinancials && nextFlow.uploadedObject) {
        await startContractReviewForObject(nextFlow.uploadedObject.object_id);
      } else if (nextFlow.uploadedObject) {
        onAiStatus?.(
          {
            state: 'idle',
            message: `Stored ${uploadPurpose} (${nextFlow.uploadedObject.byte_size} bytes, SHA ${nextFlow.uploadedObject.sha256.slice(0, 10)}…).`,
            stepLabel: 'STORED',
          },
          [{ label: 'Documents & Contracts', view: 'more', subView: 'documents' }]
        );
      }
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}${err.traceId ? ` (trace: ${err.traceId})` : ''}`
          : err instanceof Error
          ? err.message
          : 'Upload failed';
      setDocError(msg);
      onAiStatus?.({ state: 'idle', message: msg, stepLabel: 'ERROR' });
    } finally {
      setUploading(false);
      setUploadStage('idle');
    }
  }

  async function handleTriggerAudit() {
    if (!selectedSite || !uploadResult) return;
    if (!isOnline) {
      setDocError(t.invoiceOfflineNotice);
      return;
    }
    setDocError(null);
    setUploading(true);
    try {
      await runAuditForObject(uploadResult.object_id);
    } catch (err) {
      setDocError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Failed to create audit'
      );
    } finally {
      setUploading(false);
      setUploadStage('idle');
    }
  }

  async function handleStartContractReview() {
    if (!selectedSite || !uploadResult) return;
    if (!isOnline) {
      setDocError(t.invoiceOfflineNotice);
      return;
    }
    setDocError(null);
    setUploading(true);
    try {
      await startContractReviewForObject(uploadResult.object_id);
    } catch (err) {
      setDocError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Failed to create contract review'
      );
    } finally {
      setUploading(false);
      setUploadStage('idle');
    }
  }

  async function handleReloadLatestContractReview() {
    if (!contractReview) return;
    setDocError(null);
    setContractConflictError(false);
    setUploading(true);
    try {
      const latest = await apiClient.getContractReview(contractReview.id);
      setContractReview(latest);
      setEditableClauses(latest.proposed_clauses);
      setReviewerNotes(latest.reviewer_notes ?? '');
      void refreshContractReviews();
    } catch (err) {
      setDocError(err instanceof Error ? err.message : 'Failed to reload contract review');
    } finally {
      setUploading(false);
    }
  }

  async function handleOpenSignedContractOriginal(objectId: string) {
    setDocError(null);
    try {
      const url = await apiClient.getObjectSignedUrl(objectId);
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setDocError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Unable to resolve signed document URL'
      );
    }
  }

  async function handleSaveContractClauses() {
    if (!contractReview) return;
    setDocError(null);
    setContractConflictError(false);
    setUploading(true);
    try {
      const updated = await apiClient.updateContractReviewClauses(contractReview.id, {
        expected_version: contractReview.expected_version,
        proposed_clauses: editableClauses,
        reviewer_notes: reviewerNotes.trim() || null,
      });
      setContractReview(updated);
      setEditableClauses(updated.proposed_clauses);
      setIsEditingClauses(false);
      void refreshContractReviews();
    } catch (err) {
      if (err instanceof ApiClientError && (err.status === 409 || err.code.includes('CONFLICT'))) {
        setContractConflictError(true);
      }
      setDocError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Failed to save contract clauses'
      );
    } finally {
      setUploading(false);
    }
  }

  async function handlePublishContractReview() {
    if (!contractReview) return;
    setDocError(null);
    setContractConflictError(false);
    setUploading(true);
    try {
      const published = await apiClient.publishContractReview(contractReview.id, {
        expected_version: contractReview.expected_version,
        reviewer_notes: reviewerNotes.trim() || null,
      });
      setContractReview(published.review);
      setPublishResult(published);
      setIsEditingClauses(false);
      void refreshContractReviews();
      onUnsavedChange?.(null);
      onAiStatus?.({
        state: 'idle',
        message: `Published ${published.published_rule_ids.length} rule(s) to deterministic ruleset.`,
        stepLabel: 'PUBLISHED',
      });
    } catch (err) {
      if (err instanceof ApiClientError && (err.status === 409 || err.code.includes('CONFLICT'))) {
        setContractConflictError(true);
      }
      setDocError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Failed to publish contract rules'
      );
    } finally {
      setUploading(false);
    }
  }

  function beginCaptureTimerIfNeeded() {
    if (captureStartRef.current === null) {
      captureStartRef.current = performance.now();
    }
  }

  function runSimulatedOrLocalProposal(fileStream: WasteStream) {
    const infStart = performance.now();
    const defaults: Record<WasteStream, string[]> = {
      compost: ['COMPOST_FOOD_SCRAPS'],
      recycling: ['CARDBOARD_CLEAN', 'PAPER_MIXED_CLEAN'],
      trash: ['TRASH_RESIDUAL'],
      mixed: ['UNSORTED_MIXED'],
      unknown: ['UNSORTED_MIXED'],
    };
    setSelectedCodes(defaults[fileStream]);
    setQualityStatus('ok');
    setAbstentionReason('');
    setInferenceMs(Math.max(1, Math.round(performance.now() - infStart)));
  }

  function onPhotoFilePicked(file: File | null) {
    if (!file) return;
    beginCaptureTimerIfNeeded();
    setCaptureMs(
      Math.max(1, Math.round(performance.now() - (captureStartRef.current ?? performance.now())))
    );
    setCapturedFile(file);
    setCapturedFileName(file.name || `bin_${binId}_${Date.now()}.jpg`);
    if (capturedPreviewUrl) URL.revokeObjectURL(capturedPreviewUrl);
    setCapturedPreviewUrl(URL.createObjectURL(file));
    runSimulatedOrLocalProposal(binStream);
    setCaptureStep(2);
    setCaptureError(null);
    setCaptureNotice(null);
  }

  async function startWebcamPreview() {
    setCaptureError(null);
    beginCaptureTimerIfNeeded();
    if (!navigator.mediaDevices?.getUserMedia) {
      setCaptureError('Camera preview unavailable; use the file/environment camera button.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      captureStreamRef.current = stream;
      setWebcamActive(true);
      if (captureVideoRef.current) {
        captureVideoRef.current.srcObject = stream;
        await captureVideoRef.current.play();
      }
    } catch (err) {
      setCaptureError(
        `Camera permission error: ${err instanceof Error ? err.message : 'unavailable'}`
      );
    }
  }

  function stopWebcamPreview() {
    if (captureStreamRef.current) {
      for (const tr of captureStreamRef.current.getTracks()) tr.stop();
      captureStreamRef.current = null;
    }
    setWebcamActive(false);
  }

  function takeWebcamSnapshot() {
    const video = captureVideoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        setCaptureMs(
          Math.max(1, Math.round(performance.now() - (captureStartRef.current ?? performance.now())))
        );
        setCapturedFile(blob);
        setCapturedFileName(`bin_${binId || 'capture'}_${Date.now()}.jpg`);
        if (capturedPreviewUrl) URL.revokeObjectURL(capturedPreviewUrl);
        setCapturedPreviewUrl(URL.createObjectURL(blob));
        stopWebcamPreview();
        runSimulatedOrLocalProposal(binStream);
        setCaptureStep(2);
      },
      'image/jpeg',
      0.88
    );
  }

  function toggleMaterialCode(code: string) {
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  }

  function markCannotDistinguish() {
    setQualityStatus('unreadable');
    setSelectedCodes(['UNSORTED_MIXED']);
    if (!abstentionReason.trim()) {
      setAbstentionReason(
        locale === 'es'
          ? 'Operador marcó: no se distingue contenido'
          : 'Operator marked: cannot distinguish contents'
      );
    }
  }

  function buildMaterialLabels(): MaterialLabel[] {
    return selectedCodes.map((code) => {
      const cat = MATERIAL_CATALOG.find((m) => m.material_code === code)?.category ?? 'unknown';
      return {
        material_code: code,
        category: cat,
        confidence: qualityStatus === 'ok' ? 0.95 : 0.35,
      };
    });
  }

  async function handleSubmitCapture(forceOfflineQueue: boolean) {
    if (!selectedSite || !capturedFile || !binId.trim()) {
      setCaptureError('Select site, bin ID, and capture a photo first.');
      return;
    }

    setCaptureError(null);
    setCaptureNotice(null);
    setCaptureSubmitting(true);

    const clientUuid = createClientUuid();
    const capturedAtUtc = new Date().toISOString();
    const labels = buildMaterialLabels();
    const proposedLabels = labels;

    const saveToLocalQueue = async (errorReason?: string) => {
      const entry = await enqueuePendingCapture({
        client_uuid: clientUuid,
        org_id: session.org.id,
        user_id: session.user.id,
        site_id: selectedSite.id,
        bin_id: binId.trim(),
        stream: binStream,
        phase,
        captured_at_utc: capturedAtUtc,
        fill_band: fillBand,
        quality_status: qualityStatus,
        proposed_labels: proposedLabels,
        confirmed_labels: labels,
        abstention_reason: qualityStatus === 'ok' ? null : abstentionReason || qualityStatus,
        reason: abstentionReason || `Field step-2 confirmation (${locale})`,
        capture_ms: captureMs,
        inference_ms: inferenceMs,
        file_name: capturedFileName,
        mime_type: capturedFile.type || 'image/jpeg',
        blob: capturedFile,
      });
      const updated = await loadPendingCaptures(session.org.id, session.user.id);
      setPendingQueue(updated);
      setCaptureNotice(
        `${t.savedOnDeviceLabel} · ID ${entry.client_uuid.slice(0, 8)} (IndexedDB TTL ${formatDateTimeShort(
          entry.expires_at
        )})${errorReason ? ` — ${errorReason}` : ''}`
      );
      resetCaptureForm();
    };

    try {
      if (forceOfflineQueue || !isOnline) {
        await saveToLocalQueue(!isOnline ? 'network_offline' : undefined);
        return;
      }

      const uploaded = await apiClient.uploadFile({
        siteId: selectedSite.id,
        purpose: 'bin_photo',
        file: capturedFile,
        filename: capturedFileName,
        idempotencyKey: `${clientUuid}-upload`,
      });

      const evidence = await apiClient.createEvidence(
        {
          site_id: selectedSite.id,
          bin_id: binId.trim(),
          stream: binStream,
          phase,
          captured_at_utc: capturedAtUtc,
          object_id: uploaded.object_id,
          fill_band: fillBand,
          quality_status: qualityStatus,
          proposed_labels: proposedLabels,
        },
        clientUuid
      );

      const confirmed = await apiClient.confirmEvidence(evidence.id, {
        expected_version: evidence.expected_version,
        confirmed_labels: labels,
        quality_status: qualityStatus,
        fill_band: fillBand,
        abstention_reason: qualityStatus === 'ok' ? null : abstentionReason || qualityStatus,
        reason: abstentionReason || `Step 2 confirmed (${locale})`,
      });

      setCaptureNotice(
        `${t.sentServerLabel} · Evidence ${confirmed.evidence.id.slice(0, 8)} confirmed (capture: ${captureMs} ms, inference: ${inferenceMs} ms).${
          confirmed.invalidated_dispute_ids.length > 0
            ? ` Invalidated ${confirmed.invalidated_dispute_ids.length} pending dispute(s) for digest re-review.`
            : ''
        }`
      );
      resetCaptureForm();
    } catch (err) {
      if (err instanceof TypeError) {
        await saveToLocalQueue('network_unreachable');
      } else {
        setCaptureError(
          err instanceof ApiClientError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
            ? err.message
            : 'Capture failed'
        );
      }
    } finally {
      setCaptureSubmitting(false);
    }
  }

  function resetCaptureForm() {
    setCaptureStep(1);
    setCapturedFile(null);
    if (capturedPreviewUrl) {
      URL.revokeObjectURL(capturedPreviewUrl);
      setCapturedPreviewUrl(null);
    }
    captureStartRef.current = null;
  }

  async function handleManualSyncQueue() {
    if (!isOnline) {
      setSyncMessage('Cannot sync while offline.');
      return;
    }
    setSyncingQueue(true);
    setSyncMessage(null);
    try {
      const res = await syncPendingCaptures(session.org.id, session.user.id);
      setPendingQueue(await loadPendingCaptures(session.org.id, session.user.id));
      setSyncMessage(
        `${res.authRevokedBlocked ? 'Auth revoked (401/403) — sync halted. ' : ''}Sync complete: ${
          res.syncedCount
        } acknowledged & cleared, ${res.failedCount} remaining.${
          res.errors.length ? ` Errors: ${res.errors.join('; ')}` : ''
        }`
      );
    } finally {
      setSyncingQueue(false);
    }
  }

  return (
    <div className="vw-stage">
      {/* Segmented Workspace Sub-Navigation */}
      {!hideTopTabs && (
        <div className="vw-seg-wrap">
          <div className="vw-seg-bar" role="tablist" aria-label={t.view1Title}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'upload'}
              className={`vw-seg-btn ${activeTab === 'upload' ? 'active' : ''}`}
              onClick={() => selectIntakeTab('upload')}
            >
              <Upload size={13} aria-hidden="true" />
              {locale === 'es' ? 'Documentos' : 'Documents'}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'contracts'}
              className={`vw-seg-btn ${activeTab === 'contracts' ? 'active' : ''}`}
              onClick={() => selectIntakeTab('contracts')}
            >
              <FileText size={13} aria-hidden="true" />
              {locale === 'es' ? 'Contratos' : 'Contracts'} ({contractReviewsList.length})
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'capture'}
              className={`vw-seg-btn ${activeTab === 'capture' ? 'active' : ''}`}
              onClick={() => selectIntakeTab('capture')}
            >
              <Camera size={13} aria-hidden="true" />
              {locale === 'es' ? 'Foto rápida' : 'Quick Photo'}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'queue'}
              className={`vw-seg-btn ${activeTab === 'queue' ? 'active' : ''}`}
              onClick={() => selectIntakeTab('queue')}
            >
              <WifiOff size={13} aria-hidden="true" />
              {locale === 'es'
                ? `En dispositivo (${pendingQueue.length})`
                : `On device (${pendingQueue.length})`}
            </button>
          </div>

          <div className="vw-row">
            <VisualStateBadge
              state={
                !isOnline || pendingQueue.length > 0
                  ? 'pending_network'
                  : auditResult
                  ? 'extracted'
                  : uploadResult
                  ? 'partial_upload'
                  : 'empty'
              }
              locale={locale}
              compact
            />
          </div>
        </div>
      )}

      {/* TAB 1: UPLOAD & AUDIT (Split: Left Upload, Right Site + QR + Result) */}
      <div className="vw-split" hidden={activeTab !== 'upload'}>
        <section className="vw-pane">
          <div className="vw-pane-head">
            <div>
              <div className="vw-pane-title">{t.docIntakeHeading}</div>
              <div className="vw-pane-sub">{t.view1Subtitle}</div>
            </div>
            <VisualStateBadge
              state={auditResult ? 'extracted' : uploadResult ? 'partial_upload' : 'empty'}
              locale={locale}
              compact
            />
          </div>

          <div className="vw-pane-scroll">
            <form onSubmit={handleUploadFile} className="vw-stack">
              <div className="vw-grid-2">
                <label className="vw-field">
                  <span>{t.siteSelectLabel}</span>
                  <select
                    className="vw-select"
                    value={selectedSite?.id ?? ''}
                    onChange={(e) => onSelectSiteId(e.target.value)}
                  >
                    {sites.map((site) => (
                      <option key={site.id} value={site.id}>
                        {site.name} — #{site.vendor_account_number}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="vw-field">
                  <span>{t.uploadPurposeLabel}</span>
                  <select
                    className="vw-select"
                    value={uploadPurpose}
                    onChange={(e) => setUploadPurpose(e.target.value as UploadPurpose)}
                  >
                    <option value="invoice_pdf">invoice_pdf (Invoice PDF)</option>
                    <option value="contract_pdf">contract_pdf (Contract PDF)</option>
                    <option value="bin_photo">bin_photo (Photo)</option>
                    <option value="weight_ticket">weight_ticket (Scale Ticket)</option>
                    <option value="credit_proof">credit_proof (Credit Memo)</option>
                  </select>
                </label>
              </div>

              <div
                className={`vw-dropzone ${dragActive ? 'is-drag-active' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (isOnline) setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  if (!isOnline) {
                    e.preventDefault();
                    setDragActive(false);
                    setDocError(t.invoiceOfflineNotice);
                    return;
                  }
                  handleDrop(e);
                }}
                onClick={() => {
                  if (!isOnline) {
                    setDocError(t.invoiceOfflineNotice);
                    return;
                  }
                  fileInputRef.current?.click();
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  id="doc-file-input"
                  accept=".pdf,application/pdf,image/*"
                  disabled={!isOnline}
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    handleSelectUploadFile(f);
                  }}
                />
                <Upload size={22} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                {selectedFile ? (
                  <>
                    <div className="vw-dropzone-title">{selectedFile.name}</div>
                    <div className="vw-dropzone-meta">
                      {(selectedFile.size / 1024).toFixed(1)} KB ·{' '}
                      {locale === 'es' ? 'Toca para cambiar archivo' : 'Tap to replace file'}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="vw-dropzone-title">{t.dropzoneHint}</div>
                    <div className="vw-dropzone-meta">PDF, PNG, JPEG · SHA-256 + EXIF/GPS scrub</div>
                  </>
                )}
              </div>

              <details className="catalog-advanced-details">
                <summary>
                  {locale === 'es'
                    ? 'Opciones de periodo, corriente y revisión'
                    : 'Period, Stream & Revision Options'}
                </summary>
                <div className="vw-grid-2" style={{ marginTop: 8 }}>
                  <label className="vw-field">
                    <span>{t.streamLabel}</span>
                    <select
                      className="vw-select"
                      value={docStream}
                      onChange={(e) => setDocStream(e.target.value as WasteStream)}
                    >
                      <option value="trash">trash</option>
                      <option value="recycling">recycling</option>
                      <option value="compost">compost</option>
                      <option value="mixed">mixed</option>
                    </select>
                  </label>
                  <label className="vw-field">
                    <span>Contract Rev</span>
                    <input
                      type="number"
                      className="vw-input"
                      min={1}
                      value={contractRevision}
                      onChange={(e) => setContractRevision(e.target.value)}
                    />
                  </label>
                  <label className="vw-field">
                    <span>{t.periodStartLabel}</span>
                    <input
                      type="date"
                      className="vw-input"
                      value={periodStart}
                      onChange={(e) => setPeriodStart(e.target.value)}
                    />
                  </label>
                  <label className="vw-field">
                    <span>{t.periodEndLabel}</span>
                    <input
                      type="date"
                      className="vw-input"
                      value={periodEnd}
                      onChange={(e) => setPeriodEnd(e.target.value)}
                    />
                  </label>
                </div>
              </details>

              {!isOnline && (
                <div className="vw-alert-warn" role="alert" data-testid="invoice-offline-notice">
                  {t.invoiceOfflineNotice}
                </div>
              )}

              {docError && (
                <div className="vw-alert-danger" data-testid="doc-flow-error">
                  <div>{docError}</div>
                  {docFlowState.uploadedObject && docFlowState.failedStep === 'audit' && (
                    <div className="muted" style={{ marginTop: 4 }}>
                      {locale === 'es'
                        ? `Archivo guardado (${docFlowState.uploadedObject.object_id.slice(0, 8)}): el reintento reutilizará este identificador sin volver a subirlo.`
                        : `Stored object_id ${docFlowState.uploadedObject.object_id.slice(0, 8)} preserved: retry skips duplicate upload.`}
                    </div>
                  )}
                </div>
              )}

              <div className="vw-row">
                <button
                  type="submit"
                  className="vw-btn vw-btn-primary vw-btn-lg"
                  disabled={!selectedSite || !selectedFile || uploading || !isOnline}
                  data-testid="upload-review-btn"
                >
                  {docFlowState.stage === 'error' ? (
                    <RefreshCw size={15} aria-hidden="true" />
                  ) : (
                    <Upload size={15} aria-hidden="true" />
                  )}
                  {uploadStage === 'auditing'
                    ? locale === 'es'
                      ? 'Auditando factura…'
                      : 'Auditing invoice…'
                    : uploadStage === 'reviewing_contract'
                    ? locale === 'es'
                      ? 'Preparando contrato…'
                      : 'Reviewing contract…'
                    : uploading
                    ? locale === 'es'
                      ? 'Subiendo…'
                      : 'Uploading…'
                    : docFlowState.stage === 'error'
                    ? locale === 'es'
                      ? 'Reintentar'
                      : 'Retry'
                    : uploadPurpose === 'invoice_pdf' && allowFinancials
                    ? t.uploadAndReviewBtn
                    : uploadPurpose === 'contract_pdf' && allowFinancials
                    ? t.uploadAndReviewContractBtn
                    : t.uploadBtn}
                </button>

                {uploadResult && uploadPurpose === 'invoice_pdf' && allowFinancials && !auditResult && (
                  <button
                    type="button"
                    className="vw-btn vw-btn-secondary vw-btn-lg"
                    disabled={uploading || !isOnline}
                    onClick={handleTriggerAudit}
                  >
                    {t.runAuditBtn}
                  </button>
                )}

                {uploadResult && uploadPurpose === 'contract_pdf' && allowFinancials && (
                  <button
                    type="button"
                    className="vw-btn vw-btn-secondary vw-btn-lg"
                    disabled={uploading || !isOnline}
                    onClick={() => void handleStartContractReview()}
                    data-testid="review-contract-btn"
                  >
                    {t.reviewContractBtn}
                  </button>
                )}
              </div>
            </form>
          </div>
        </section>

        <section className="vw-pane">
          <div className="vw-pane-head">
            <div className="vw-pane-title">
              {locale === 'es' ? 'Estado de Archivo y Servicio' : 'File Status & Site Capacity'}
            </div>
          </div>

          <div className="vw-pane-scroll" ref={docsScrollRef}>
            {selectedSite && weeklySummary && (
              <div className="vw-metric-strip" style={{ border: '1px solid var(--border)', borderRadius: 6 }}>
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">Contracted</span>
                  <span className="vw-metric-val is-accent">
                    {formatUnitValue(weeklySummary.total_weekly_cy, 'CY', 1)}
                  </span>
                </div>
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">Trash</span>
                  <span className="vw-metric-val">
                    {formatUnitValue(weeklySummary.by_stream.trash, 'CY', 1)}
                  </span>
                </div>
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">Recycling</span>
                  <span className="vw-metric-val is-green">
                    {formatUnitValue(weeklySummary.by_stream.recycling, 'CY', 1)}
                  </span>
                </div>
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">Compost</span>
                  <span className="vw-metric-val is-amber">
                    {formatUnitValue(weeklySummary.by_stream.compost, 'CY', 1)}
                  </span>
                </div>
              </div>
            )}

            {uploadResult ? (
              <div className="vw-flat-row">
                <div className="vw-row-between">
                  <strong>
                    <CheckCircle2 size={14} style={{ color: 'var(--green)', verticalAlign: 'middle' }} />{' '}
                    Private Object Stored
                  </strong>
                  <span className="badge-info">{uploadResult.mime_type}</span>
                </div>
                <div className="muted">
                  {(uploadResult.byte_size / 1024).toFixed(1)} KB ({uploadResult.byte_size} bytes)
                </div>
                <details className="vw-disclosure">
                  <summary>Object provenance &amp; SHA-256</summary>
                  <div className="vw-disclosure-body mono">
                    <div>ID: {uploadResult.object_id}</div>
                    <div style={{ wordBreak: 'break-all' }}>SHA-256: {uploadResult.sha256}</div>
                  </div>
                </details>
                {uploadResult.duplicate_of_object_id && (
                  <div className="vw-alert-warn">
                    Duplicate SHA-256 matches existing object <code>{uploadResult.duplicate_of_object_id}</code>.
                  </div>
                )}
              </div>
            ) : (
              <div className="vw-empty-flat">
                {locale === 'es'
                  ? 'Sube una factura o contrato PDF para iniciar la verificación.'
                  : 'Upload an invoice or contract PDF on the left to inspect provenance and run verification.'}
              </div>
            )}

            {auditResult && (
              <div
                className={
                  'deduplicated' in auditResult && auditResult.deduplicated
                    ? 'vw-alert-warn'
                    : 'vw-alert-success'
                }
              >
                <div>
                  {'deduplicated' in auditResult && auditResult.deduplicated
                    ? t.duplicateAuditNotice
                    : 'Audit queued:'}{' '}
                  <code>{auditResult.audit_id}</code> (rev {auditResult.revision_number})
                </div>
                <div className="vw-row" style={{ marginTop: 8 }}>
                  {allowFinancials && (
                    <button
                      type="button"
                      className="vw-btn vw-btn-primary vw-btn-sm"
                      onClick={() => onOpenAudit(auditResult.audit_id)}
                    >
                      {'deduplicated' in auditResult && auditResult.deduplicated
                        ? t.openExistingAudit
                        : t.openInCockpit}
                    </button>
                  )}
                  {'trace_id' in auditResult && (
                    <button
                      type="button"
                      className="vw-btn vw-btn-secondary vw-btn-sm"
                      onClick={() => onOpenTrace(auditResult.trace_id)}
                    >
                      {t.openTrace}
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="vw-section-block">
              <div className="vw-row-between">
                <span className="vw-pane-title">
                  <QrCode size={13} style={{ verticalAlign: 'middle' }} /> {t.qrScannerHeading}
                </span>
                {!qrScanning ? (
                  <button type="button" className="vw-btn vw-btn-xs vw-btn-secondary" onClick={startQrScanner}>
                    {t.qrStartCamera}
                  </button>
                ) : (
                  <button type="button" className="vw-btn vw-btn-danger vw-btn-xs" onClick={stopQrScanner}>
                    {t.qrStopCamera}
                  </button>
                )}
              </div>
              <details className="vw-disclosure">
                <summary>
                  {locale === 'es'
                    ? 'Entrada manual / Diagnóstico QR'
                    : 'Manual QR Entry / Diagnostics'}
                </summary>
                <div className="vw-disclosure-body">
                  <div className="vw-row">
                    <input
                      type="text"
                      className="vw-input"
                      style={{ flex: 1 }}
                      value={qrManualInput}
                      onChange={(e) => setQrManualInput(e.target.value)}
                      placeholder='{"site_id":"...","bin_id":"BIN-COMPOST-1","stream":"compost"}'
                    />
                    <button
                      type="button"
                      className="vw-btn vw-btn-secondary"
                      onClick={() => applyQrPayload(qrManualInput)}
                    >
                      {t.qrApplyBtn}
                    </button>
                  </div>
                </div>
              </details>
              {qrScanning && (
                <video
                  ref={qrVideoRef}
                  muted
                  playsInline
                  style={{ width: '100%', maxHeight: 200, borderRadius: 'var(--r)', background: '#000' }}
                />
              )}
              {qrStatus && <div className="vw-alert-info">{qrStatus}</div>}
            </div>
          </div>
        </section>
      </div>

      {/* TAB 2: CONTRACT REVIEW & PUBLISH */}
      <div className="vw-stage-scroll" hidden={activeTab !== 'contracts'} ref={contractsScrollRef}>
        <div className="vw-page-container">
          <section className="vw-card">
          <div className="vw-card-header">
            <h2 className="vw-card-title">
              {locale === 'es' ? 'Metadatos y Revisión de Contrato' : 'Contract Metadata & Review'}
            </h2>
            {uploadResult && uploadPurpose === 'contract_pdf' && allowFinancials && (
              <button
                type="button"
                className="vw-btn vw-btn-primary vw-btn-sm"
                disabled={uploading}
                onClick={() => void handleStartContractReview()}
              >
                {t.reviewContractBtn}
              </button>
            )}
          </div>

          <div className="vw-grid-3">
            <label className="vw-field">
              <span>Vendor Name</span>
              <input
                type="text"
                className="vw-input"
                value={contractVendorName}
                onChange={(e) => setContractVendorName(e.target.value)}
              />
            </label>
            <label className="vw-field">
              <span>Vendor Account #</span>
              <input
                type="text"
                className="vw-input"
                value={contractAccountNumber}
                onChange={(e) => setContractAccountNumber(e.target.value)}
              />
            </label>
            <label className="vw-field">
              <span>Contract Code</span>
              <input
                type="text"
                className="vw-input"
                value={contractCode}
                onChange={(e) => setContractCode(e.target.value)}
              />
            </label>
            <label className="vw-field">
              <span>Effective From</span>
              <input
                type="date"
                className="vw-input"
                value={contractEffectiveFrom}
                onChange={(e) => setContractEffectiveFrom(e.target.value)}
              />
            </label>
            <label className="vw-field">
              <span>Effective To (optional)</span>
              <input
                type="date"
                className="vw-input"
                value={contractEffectiveTo}
                onChange={(e) => setContractEffectiveTo(e.target.value)}
              />
            </label>
          </div>
        </section>

        {contractReviewsList.length > 0 && (
          <section className="vw-card" data-testid="contract-reviews-list">
            <div className="vw-card-header">
              <h2 className="vw-card-title">
                {locale === 'es' ? 'Revisiones existentes' : 'Existing Contract Reviews'} ({contractReviewsList.length})
              </h2>
              <button
                type="button"
                className="vw-btn vw-btn-xs"
                disabled={loadingReviews}
                onClick={() => void refreshContractReviews()}
              >
                <RefreshCw size={12} aria-hidden="true" />
                {locale === 'es' ? 'Actualizar' : 'Refresh'}
              </button>
            </div>
            <div className="vw-flat-list">
              {contractReviewsList.map((rev) => (
                <div key={rev.id} className="vw-flat-row">
                  <div className="vw-list-top">
                    <span className="vw-list-title">
                      {rev.contract_code} · {rev.vendor_name}
                    </span>
                    <span className="badge-info">
                      {rev.status} · v{rev.expected_version}
                    </span>
                  </div>
                  <div className="vw-list-meta">
                    <span>
                      {rev.effective_from} → {rev.effective_to ?? 'open'} · {rev.proposed_clauses.length} clauses
                    </span>
                    <div className="vw-row">
                      <button
                        type="button"
                        className="vw-btn vw-btn-xs vw-btn-ghost"
                        onClick={() => void handleOpenSignedContractOriginal(rev.object_id)}
                      >
                        <ExternalLink size={11} aria-hidden="true" />
                        {locale === 'es' ? 'Ver original' : 'Original'}
                      </button>
                      <button
                        type="button"
                        className="vw-btn vw-btn-secondary vw-btn-xs"
                        onClick={async () => {
                          setIsEditingClauses(false);
                          setContractConflictError(false);
                          try {
                            const full = await apiClient.getContractReview(rev.id);
                            setContractReview(full);
                            setEditableClauses(full.proposed_clauses);
                            setReviewerNotes(full.reviewer_notes ?? '');
                          } catch {
                            setContractReview(rev);
                            setEditableClauses(rev.proposed_clauses);
                            setReviewerNotes(rev.reviewer_notes ?? '');
                          }
                        }}
                      >
                        {locale === 'es' ? 'Abrir' : 'Open'}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {contractReview ? (
          <section className="vw-card" data-testid="contract-review-panel">
            <div className="vw-card-header">
              <div>
                <strong>{contractReview.contract_code}</strong> ·{' '}
                <span className="badge-info">{contractReview.status}</span> · v
                {contractReview.expected_version}
                <div className="muted">
                  Provenance object: <code>{contractReview.object_id.slice(0, 8)}</code>
                </div>
              </div>
              <div className="vw-row">
                <button
                  type="button"
                  className="vw-btn vw-btn-xs"
                  onClick={() => void handleOpenSignedContractOriginal(contractReview.object_id)}
                >
                  <ExternalLink size={12} aria-hidden="true" />
                  {locale === 'es' ? 'Ver original' : 'View Original'}
                </button>
                {contractReview.status !== 'published' && (
                  <button
                    type="button"
                    className="vw-btn vw-btn-secondary vw-btn-sm"
                    data-testid="edit-clauses-toggle-btn"
                    onClick={() => setIsEditingClauses((v) => !v)}
                  >
                    <Pencil size={12} aria-hidden="true" />
                    {isEditingClauses
                      ? locale === 'es'
                        ? 'Ocultar edición'
                        : 'Done Editing'
                      : locale === 'es'
                      ? 'Editar cláusulas'
                      : 'Edit Clauses'}
                  </button>
                )}
                {isEditingClauses && (
                  <button
                    type="button"
                    className="vw-btn vw-btn-sm"
                    onClick={() =>
                      setEditableClauses((prev) => [
                        ...prev,
                        {
                          rule_id: `RULE-${prev.length + 1}`,
                          rule_type: 'fixed_fee',
                          page_number: 1,
                          clause_text: 'Monthly base service fee',
                          typed_rule: { rate_minor: 10000 },
                          unit: 'month',
                          priority: 100,
                          citation: `Page 1, Clause ${prev.length + 1}`,
                        },
                      ])
                    }
                  >
                    + Add Clause
                  </button>
                )}
              </div>
            </div>

            {contractConflictError && (
              <div className="vw-alert-warn vw-row-between" role="alert">
                <span>
                  {locale === 'es'
                    ? 'Conflicto de versión detectado (409): recarga la versión más reciente antes de guardar o publicar.'
                    : 'Version conflict (409): reload the latest version before saving or publishing.'}
                </span>
                <button
                  type="button"
                  className="vw-btn vw-btn-xs"
                  onClick={() => void handleReloadLatestContractReview()}
                >
                  {locale === 'es' ? 'Recargar versión' : 'Reload Latest'}
                </button>
              </div>
            )}

            {editableClauses.length === 0 ? (
              <div className="muted">
                {locale === 'es'
                  ? 'Sin cláusulas todavía. Pulsa «Editar cláusulas» para agregar reglas.'
                  : 'No proposed clauses yet. Click “Edit Clauses” to define rules.'}
              </div>
            ) : !isEditingClauses ? (
              <div className="vw-flat-list" data-testid="contract-clauses-readonly">
                {editableClauses.map((clause, idx) => (
                  <div key={`${clause.rule_id}-${idx}`} className="vw-flat-row">
                    <div className="vw-row-between">
                      <strong>
                        {clause.rule_id} ({clause.rule_type})
                      </strong>
                      <span className="muted">
                        p. {clause.page_number} · {clause.citation}
                      </span>
                    </div>
                    <div>{clause.clause_text}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="vw-flat-list" data-testid="contract-clauses-editor">
                {editableClauses.map((clause, idx) => (
                  <div key={`${clause.rule_id}-${idx}`} className="vw-flat-row">
                    <div className="vw-grid-4">
                      <label className="vw-field">
                        <span>Rule ID</span>
                        <input
                          type="text"
                          className="vw-input"
                          value={clause.rule_id}
                          onChange={(e) =>
                            setEditableClauses((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, rule_id: e.target.value } : c))
                            )
                          }
                        />
                      </label>
                      <label className="vw-field">
                        <span>Rule Type</span>
                        <input
                          type="text"
                          className="vw-input"
                          value={clause.rule_type}
                          onChange={(e) =>
                            setEditableClauses((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, rule_type: e.target.value } : c))
                            )
                          }
                        />
                      </label>
                      <label className="vw-field">
                        <span>Page #</span>
                        <input
                          type="number"
                          className="vw-input"
                          min={1}
                          value={clause.page_number}
                          onChange={(e) =>
                            setEditableClauses((prev) =>
                              prev.map((c, i) =>
                                i === idx
                                  ? { ...c, page_number: Math.max(1, Number(e.target.value) || 1) }
                                  : c
                              )
                            )
                          }
                        />
                      </label>
                      <label className="vw-field">
                        <span>Unit</span>
                        <input
                          type="text"
                          className="vw-input"
                          value={clause.unit}
                          onChange={(e) =>
                            setEditableClauses((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, unit: e.target.value } : c))
                            )
                          }
                        />
                      </label>
                    </div>
                    <div className="vw-grid-2">
                      <label className="vw-field">
                        <span>Citation</span>
                        <input
                          type="text"
                          className="vw-input"
                          value={clause.citation}
                          onChange={(e) =>
                            setEditableClauses((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, citation: e.target.value } : c))
                            )
                          }
                        />
                      </label>
                      <label className="vw-field">
                        <span>Clause Text</span>
                        <input
                          type="text"
                          className="vw-input"
                          value={clause.clause_text}
                          onChange={(e) =>
                            setEditableClauses((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, clause_text: e.target.value } : c))
                            )
                          }
                        />
                      </label>
                    </div>
                    <div className="vw-row-between">
                      <span className="muted mono">{JSON.stringify(clause.typed_rule)}</span>
                      <button
                        type="button"
                        className="vw-btn vw-btn-danger vw-btn-xs"
                        onClick={() =>
                          setEditableClauses((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <label className="vw-field">
              <span>Reviewer Notes</span>
              <input
                type="text"
                className="vw-input"
                value={reviewerNotes}
                onChange={(e) => setReviewerNotes(e.target.value)}
                placeholder="Contract review notes"
              />
            </label>

            <div className="vw-row">
              {isEditingClauses && (
                <button
                  type="button"
                  className="vw-btn vw-btn-secondary"
                  disabled={uploading || contractReview.status === 'published'}
                  onClick={() => void handleSaveContractClauses()}
                >
                  {t.saveClausesBtn}
                </button>
              )}
              <button
                type="button"
                className="vw-btn vw-btn-primary"
                disabled={uploading || contractReview.status === 'published'}
                onClick={() => void handlePublishContractReview()}
                data-testid="publish-contract-btn"
              >
                {t.publishContractBtn}
              </button>
            </div>

            {publishResult && (
              <div className="vw-alert-success">
                Published {publishResult.published_rule_ids.length} rule(s) · Invalidated disputes:{' '}
                {publishResult.invalidated_dispute_ids.length} · Digest{' '}
                <code>{publishResult.publication_digest.slice(0, 12)}</code>
              </div>
            )}
          </section>
        ) : (
          <div className="vw-card muted">
            {locale === 'es'
              ? 'Primero sube un archivo con propósito contract_pdf en la pestaña "Subir y Auditar" y pulsa "Revisar contrato".'
              : 'Upload a file with purpose contract_pdf in the "Upload & Audit" tab and click "Review Contract" to inspect clauses.'}
          </div>
        )}
        </div>
      </div>

      {/* TAB 3: QUICK 2-STEP BIN CAPTURE */}
      <div className="vw-stage-scroll" hidden={activeTab !== 'capture'} ref={captureScrollRef}>
        <div className="vw-page-container">
          <section className="vw-card">
          <div className="vw-card-header">
            <h2 className="vw-card-title">{t.captureHeading}</h2>
            <div className="vw-row">
              <span className="badge-info">
                {t.captureTimerLabel}: {captureMs} ms
              </span>
              <span className="badge-info">
                {t.inferenceTimerLabel}: {inferenceMs} ms
              </span>
            </div>
          </div>

          {!allowCapture ? (
            <div className="vw-alert-info">
              Role <code>{session.role}</code> is view-only for field capture.
            </div>
          ) : (
            <div className="vw-stack">
              <div className="vw-seg-bar">
                <button
                  type="button"
                  className={`vw-seg-btn ${captureStep === 1 ? 'active' : ''}`}
                  onClick={() => setCaptureStep(1)}
                >
                  {t.step1Heading}
                </button>
                <button
                  type="button"
                  className={`vw-seg-btn ${captureStep === 2 ? 'active' : ''}`}
                  disabled={!capturedFile}
                  onClick={() => setCaptureStep(2)}
                >
                  {t.step2Heading}
                </button>
              </div>

              {captureError && <div className="vw-alert-danger">{captureError}</div>}
              {captureNotice && <div className="vw-alert-success">{captureNotice}</div>}

              {captureStep === 1 ? (
                <div className="vw-stack">
                  <div className="vw-grid-3">
                    <label className="vw-field">
                      <span>{t.binSelectLabel}</span>
                      {selectedSite && selectedSite.bins_config.length > 0 ? (
                        <select
                          className="vw-select"
                          value={binId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            setBinId(nextId);
                            const match = selectedSite.bins_config.find((b) => b.bin_id === nextId);
                            if (match) setBinStream(match.stream);
                            beginCaptureTimerIfNeeded();
                          }}
                        >
                          {selectedSite.bins_config.map((b) => (
                            <option key={b.bin_id} value={b.bin_id}>
                              {b.bin_id} ({b.stream}, {b.bin_capacity_cy} CY)
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          className="vw-input"
                          value={binId}
                          onChange={(e) => setBinId(e.target.value)}
                          placeholder="BIN-01"
                        />
                      )}
                    </label>

                    <label className="vw-field">
                      <span>{t.streamLabel}</span>
                      <select
                        className="vw-select"
                        value={binStream}
                        onChange={(e) => {
                          setBinStream(e.target.value as WasteStream);
                          beginCaptureTimerIfNeeded();
                        }}
                      >
                        <option value="trash">trash</option>
                        <option value="recycling">recycling</option>
                        <option value="compost">compost</option>
                        <option value="mixed">mixed</option>
                      </select>
                    </label>

                    <label className="vw-field">
                      <span>{t.phaseLabel}</span>
                      <select
                        className="vw-select"
                        value={phase}
                        onChange={(e) => {
                          setPhase(e.target.value as EvidencePhase);
                          beginCaptureTimerIfNeeded();
                        }}
                      >
                        {EVIDENCE_PHASES_LIST.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="vw-row">
                    <label className="vw-btn vw-btn-primary vw-btn-lg">
                      <Camera size={16} aria-hidden="true" />
                      {t.cameraCaptureBtn}
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        hidden
                        onClick={() => beginCaptureTimerIfNeeded()}
                        onChange={(e) => onPhotoFilePicked(e.target.files?.[0] ?? null)}
                      />
                    </label>

                    {!webcamActive ? (
                      <button
                        type="button"
                        className="vw-btn vw-btn-secondary vw-btn-lg"
                        onClick={startWebcamPreview}
                      >
                        {t.liveWebcamBtn}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="vw-btn vw-btn-primary vw-btn-lg"
                        onClick={takeWebcamSnapshot}
                      >
                        {t.takeSnapshotBtn}
                      </button>
                    )}
                  </div>

                  {webcamActive && (
                    <div className="fs-viewfinder-stage">
                      <video ref={captureVideoRef} muted playsInline />
                      <div className="reticle" aria-hidden="true">
                        <span className="c tl" />
                        <span className="c tr" />
                        <span className="c bl" />
                        <span className="c br" />
                      </div>
                      <button
                        type="button"
                        className="vw-btn vw-btn-danger vw-btn-xs"
                        style={{ position: 'absolute', bottom: 10, right: 10, zIndex: 12 }}
                        onClick={stopWebcamPreview}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="vw-capture-step2-grid">
                  {capturedPreviewUrl ? (
                    <div className="fs-viewfinder-stage">
                      <img
                        src={capturedPreviewUrl}
                        alt="Captured bin preview"
                        style={{ maxHeight: 360, width: '100%', objectFit: 'contain' }}
                      />
                      <span className="vp-tag">
                        {binId} · {binStream} · {phase}
                      </span>
                    </div>
                  ) : (
                    <div className="vw-card-sunken muted">No preview image selected.</div>
                  )}

                  <div className="vw-stack">
                    <div className="vw-grid-2">
                      <label className="vw-field">
                        <span>{t.fillBandLabel}</span>
                        <select
                          className="vw-select"
                          value={fillBand}
                          onChange={(e) => setFillBand(e.target.value as FillBand)}
                        >
                          {FILL_BANDS_LIST.map((band) => (
                            <option key={band} value={band}>
                              {band === 'overflow' ? 'overflow' : `${band.replace('_', '–')}%`}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="vw-field">
                        <span>{t.qualityLabel}</span>
                        <select
                          className="vw-select"
                          value={qualityStatus}
                          onChange={(e) => setQualityStatus(e.target.value as PhotoQualityStatus)}
                        >
                          {PHOTO_QUALITY_LIST.map((q) => (
                            <option key={q} value={q}>
                              {q}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="vw-row-between">
                      <span className="vw-pane-title">{t.confirmLabelsHeading}</span>
                      <button
                        type="button"
                        className="vw-btn vw-btn-warn vw-btn-sm"
                        onClick={markCannotDistinguish}
                      >
                        {t.cannotDistinguishBtn}
                      </button>
                    </div>

                    <div className="material-chip-grid">
                      {MATERIAL_CATALOG.map((mat) => {
                        const active = selectedCodes.includes(mat.material_code);
                        return (
                          <button
                            key={mat.material_code}
                            type="button"
                            className={`material-chip ${active ? 'selected' : ''}`}
                            onClick={() => toggleMaterialCode(mat.material_code)}
                          >
                            <span className="material-chip-title">
                              {getMaterialLabel(mat.material_code, locale)}
                            </span>
                            <span className="material-chip-meta">{mat.material_code}</span>
                          </button>
                        );
                      })}
                    </div>

                    <label className="vw-field">
                      <span>{t.abstentionReasonLabel}</span>
                      <input
                        type="text"
                        className="vw-input"
                        value={abstentionReason}
                        onChange={(e) => setAbstentionReason(e.target.value)}
                        placeholder="Optional note or abstention reason"
                      />
                    </label>

                    <div className="vw-alert-info">{t.pickupDisclaimer}</div>

                    <div className="vw-row">
                      <button
                        type="button"
                        className="vw-btn vw-btn-primary vw-btn-lg"
                        disabled={captureSubmitting}
                        onClick={() => void handleSubmitCapture(false)}
                      >
                        {isOnline ? t.submitCaptureOnlineBtn : t.queueOfflineBtn}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
          </section>
        </div>
      </div>

      {/* TAB 4: OFFLINE QUEUE */}
      <div className="vw-stage-scroll" hidden={activeTab !== 'queue'} ref={queueScrollRef}>
        <div className="vw-page-container">
          <section className="vw-card">
          <div className="vw-card-header">
            <div className="vw-row">
              <h2 className="vw-card-title">{t.offlineQueueHeading}</h2>
              <VisualStateBadge state="pending_network" locale={locale} compact />
            </div>
            <button
              type="button"
              className="vw-btn vw-btn-secondary vw-btn-sm"
              disabled={!allowCapture || syncingQueue || pendingQueue.length === 0 || !isOnline}
              onClick={() => void handleManualSyncQueue()}
            >
              <RefreshCw size={13} aria-hidden="true" />
              {syncingQueue ? 'Syncing…' : `${t.syncQueueBtn} (${pendingQueue.length})`}
            </button>
          </div>

          {syncMessage && <div className="vw-alert-info">{syncMessage}</div>}

          {pendingQueue.length === 0 ? (
            <div className="vw-row muted">
              <VisualStateBadge state="empty" locale={locale} compact />
              <span>No captures waiting in IndexedDB offline queue.</span>
            </div>
          ) : (
            <div className="vw-table-wrap">
              <table className="vw-table">
                <thead>
                  <tr>
                    <th>State</th>
                    <th>Bin / Stream / Phase</th>
                    <th>Labels</th>
                    <th>Expires</th>
                    <th>Error</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingQueue.map((item) => (
                    <tr key={item.client_uuid}>
                      <td>
                        <VisualStateBadge state="pending_network" locale={locale} compact />
                      </td>
                      <td>
                        <strong>{item.bin_id}</strong> · {item.stream} · {item.phase}
                      </td>
                      <td>
                        {item.confirmed_labels.map((l) => (
                          <code key={l.material_code}>{l.material_code} </code>
                        ))}
                      </td>
                      <td>{formatDateTimeShort(item.expires_at)}</td>
                      <td style={{ color: 'var(--red)' }}>{item.last_error ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </section>
        </div>
      </div>
    </div>
  );
}

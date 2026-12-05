import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  Camera,
  ChevronRight,
  ClipboardList,
  FileSearch,
  FileText,
  Headphones,
  Recycle,
  RefreshCw,
  Scale,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import {
  canCaptureEvidence,
  canViewFinancials,
  type AuditListItem,
  type AuthMeResponse,
  type Site,
} from '@veriwaste/contracts';
import { apiClient } from '../api/client';
import type { AiStripStatus } from '../components/AiStatusStrip';
import type { ShellKpiSummary, TelemetryProfile } from '../components/IndicatorsStrip';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';
import { VisualStateBadge } from '../components/VisualStateBadge';
import { TRANSLATIONS, type Locale } from '../i18n/translations';
import { formatUsdMinor } from '../utils/format';
import {
  computeFileFingerprint,
  createInitialInvoiceFlowState,
  executeInvoiceUploadAndAudit,
  prepareInvoiceFlowForFile,
  type InvoiceUploadFlowState,
} from '../utils/invoiceUploadFlow';

interface HomeViewProps {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  selectedSiteId: string;
  browserOnline: boolean;
  pendingQueueCount: number;
  audits: AuditListItem[];
  activeProfile?: TelemetryProfile;
  kpiSummary?: ShellKpiSummary | null;
  openTaskCount?: number | null;
  activeSiteOpenAlerts?: number;
  openTicketCount?: number;
  unreadTicketCount?: number;
  watchdogSummary?: { activeRules: number; openAlerts: number };
  onGoToCapture: () => void;
  onGoToCases: () => void;
  onOpenAudit: (auditId: string) => void;
  onGoToDocuments: () => void;
  onGoToCompliance: () => void;
  onGoToTickets?: () => void;
  onGoToWatchdog?: () => void;
  onOpenQueue?: () => void;
  onOpenWeights?: () => void;
  onAuditsChanged?: () => void;
  onUnsavedChange?: (flowLabel: string | null) => void;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

export function HomeView({
  session,
  locale,
  sites,
  selectedSiteId,
  browserOnline,
  pendingQueueCount,
  audits,
  activeProfile,
  kpiSummary,
  openTaskCount = null,
  activeSiteOpenAlerts,
  openTicketCount = 0,
  unreadTicketCount = 0,
  watchdogSummary,
  onGoToCapture,
  onGoToCases,
  onOpenAudit,
  onGoToDocuments,
  onGoToCompliance,
  onGoToTickets,
  onGoToWatchdog,
  onOpenQueue,
  onOpenWeights,
  onAuditsChanged,
  onUnsavedChange,
  onAiStatus,
}: HomeViewProps) {
  const t = TRANSLATIONS[locale];
  const allowFinancials = canViewFinancials(session.role);
  const allowCapture = canCaptureEvidence(session.role);
  const effectiveProfile: TelemetryProfile = !allowFinancials
    ? 'worker'
    : activeProfile ?? 'supervisor';
  const isWorkerExperience = effectiveProfile === 'worker';

  const selectedSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null,
    [sites, selectedSiteId]
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [contractRevision, setContractRevision] = useState('1');
  const [flowState, setFlowState] = useState<InvoiceUploadFlowState>(() =>
    createInitialInvoiceFlowState()
  );

  useEffect(() => {
    if (!onUnsavedChange) return;
    if (selectedFile && flowState.stage !== 'completed') {
      onUnsavedChange(locale === 'es' ? 'Factura seleccionada sin revisar' : 'Selected invoice draft');
    } else {
      onUnsavedChange(null);
    }
  }, [selectedFile, flowState.stage, locale, onUnsavedChange]);

  function handleSelectFile(file: File | null) {
    setSelectedFile(file);
    if (!file) {
      setFlowState(createInitialInvoiceFlowState());
      return;
    }
    const key = computeFileFingerprint(file);
    setFlowState((prev) => prepareInvoiceFlowForFile(prev, key));
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    if (!browserOnline) {
      setFlowState((prev) => ({
        ...prev,
        stage: 'error',
        error: t.invoiceOfflineNotice,
      }));
      return;
    }
    const f = e.dataTransfer.files?.[0];
    if (f) handleSelectFile(f);
  }

  async function runInvoiceReview(e?: FormEvent) {
    e?.preventDefault();
    if (!selectedSite || !selectedFile) return;
    const revNum = parseInt(contractRevision, 10);

    const result = await executeInvoiceUploadAndAudit(flowState, {
      siteId: selectedSite.id,
      purpose: 'invoice_pdf',
      file: selectedFile,
      filename: selectedFile.name,
      isOnline: browserOnline,
      offlineMessage: t.invoiceOfflineNotice,
      allowFinancials,
      contractRevision: Number.isInteger(revNum) && revNum > 0 ? revNum : undefined,
      uploadFile: apiClient.uploadFile.bind(apiClient),
      createAudit: apiClient.createAudit.bind(apiClient),
      onStageChange: (stage, nextState) => {
        setFlowState(nextState);
        if (stage === 'uploading') {
          onAiStatus?.({
            state: 'thinking',
            message:
              locale === 'es'
                ? `Subiendo ${selectedFile.name} a almacenamiento privado…`
                : `Uploading ${selectedFile.name} to private storage…`,
            stepLabel: 'UPLOADING',
          });
        } else if (stage === 'auditing') {
          onAiStatus?.({
            state: 'thinking',
            message:
              locale === 'es'
                ? 'Ejecutando auditoría determinista al centavo…'
                : 'Running deterministic cent-exact invoice audit…',
            stepLabel: 'AUDITING',
          });
        }
      },
    });

    setFlowState(result);

    if (result.error) {
      onAiStatus?.({
        state: 'idle',
        message: result.error,
        stepLabel: browserOnline ? 'RETRY READY' : 'OFFLINE',
      });
      return;
    }

    if (result.auditResult) {
      onAiStatus?.(
        {
          state: 'idle',
          message:
            locale === 'es'
              ? `Caso ${result.auditResult.audit_id.slice(0, 8)} listo (rev ${result.auditResult.revision_number}).`
              : `Audit case ${result.auditResult.audit_id.slice(0, 8)} ready (rev ${result.auditResult.revision_number}).`,
          stepLabel: 'CASE READY',
        },
        [
          {
            label: `${locale === 'es' ? 'Abrir caso' : 'Open Case'} ${result.auditResult.audit_id.slice(0, 8)}`,
            view: 'cases',
            auditId: result.auditResult.audit_id,
          },
        ]
      );
      onUnsavedChange?.(null);
      onAuditsChanged?.();
      onOpenAudit(result.auditResult.audit_id);
    }
  }

  const isBusy = flowState.stage === 'uploading' || flowState.stage === 'auditing';
  const siteAudits = useMemo(
    () => (selectedSite ? audits.filter((a) => a.site_id === selectedSite.id) : audits),
    [audits, selectedSite]
  );

  const openAlerts = activeSiteOpenAlerts ?? watchdogSummary?.openAlerts ?? 0;
  const activeRules = watchdogSummary?.activeRules ?? 0;

  const siteOpenDiscrepancyMinor = useMemo(() => {
    if (kpiSummary) return kpiSummary.openDiscrepancyMinor;
    return siteAudits.reduce(
      (acc, a) => acc + (a.status !== 'closed' ? Math.max(0, a.total_delta_minor ?? 0) : 0),
      0
    );
  }, [kpiSummary, siteAudits]);

  const siteCreditedMinor = useMemo(() => {
    if (kpiSummary) return kpiSummary.creditedMinor;
    return siteAudits.reduce((acc, a) => acc + Math.max(0, a.buckets?.credited_minor ?? 0), 0);
  }, [kpiSummary, siteAudits]);

  return (
    <div className="vw-stage-scroll" data-testid="home-view" data-home-profile={effectiveProfile}>
      <div className="vw-page-container vw-home-layout">
        {/* Minimalist Context Header */}
        <header className="vw-page-intro">
          <div>
            <h1 className="vw-page-intro-title">
              {selectedSite ? selectedSite.name : session.org.name}
            </h1>
            <div className="vw-page-intro-sub">
              {session.org.name}
              {selectedSite ? ` · ${selectedSite.vendor_name} (#${selectedSite.vendor_account_number})` : ''}
            </div>
          </div>

          <div className="vw-row" style={{ gap: 8 }}>
            <span className={browserOnline && pendingQueueCount === 0 ? 'badge-success' : 'badge-warn'}>
              {!browserOnline
                ? locale === 'es'
                  ? 'Sin conexión'
                  : 'Offline'
                : pendingQueueCount > 0
                ? locale === 'es'
                  ? `${pendingQueueCount} en cola local`
                  : `${pendingQueueCount} queued locally`
                : locale === 'es'
                ? 'Sincronizado'
                : 'Synced'}
            </span>
          </div>
        </header>

        {isWorkerExperience ? (
          <>
            {/* WORKER MODE: Field Status Strip */}
            <section className="vw-card" style={{ paddingBottom: 0 }}>
              <div className="vw-card-header">
                <div>
                  <h2 className="vw-card-title">
                    {locale === 'es' ? 'Estado operativo del sitio' : 'Site Field Status'}
                  </h2>
                  <div className="muted">
                    {locale === 'es'
                      ? 'Prioriza inspecciones pendientes, captura en vivo y alertas de peso.'
                      : 'What needs your attention today: open tasks, alerts, and sync status.'}
                  </div>
                </div>
              </div>

              <div className="vw-metric-strip">
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Tareas pendientes' : 'Pending tasks'}
                  </span>
                  <span className={`vw-metric-val ${(openTaskCount ?? 0) > 0 ? 'is-amber' : 'is-green'}`}>
                    {openTaskCount ?? '—'}
                  </span>
                  <span className="vw-metric-note">
                    {(openTaskCount ?? 0) > 0
                      ? locale === 'es'
                        ? 'Acción requerida'
                        : 'Action required'
                      : locale === 'es'
                      ? 'Al día'
                      : 'Up to date'}
                  </span>
                </div>

                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Alertas abiertas' : 'Open alerts'}
                  </span>
                  <span className={`vw-metric-val ${openAlerts > 0 ? 'is-danger' : 'is-green'}`}>
                    {openAlerts}
                  </span>
                  <span className="vw-metric-note">
                    {openAlerts > 0
                      ? locale === 'es'
                        ? 'Revisar pesajes'
                        : 'Review weights'
                      : locale === 'es'
                      ? 'Sin alertas'
                      : 'No active alerts'}
                  </span>
                </div>

                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Sincronización' : 'Sync status'}
                  </span>
                  <span
                    className={`vw-metric-val ${
                      !browserOnline ? 'is-danger' : pendingQueueCount > 0 ? 'is-amber' : 'is-green'
                    }`}
                  >
                    {!browserOnline
                      ? locale === 'es'
                        ? 'Offline'
                        : 'Offline'
                      : pendingQueueCount > 0
                      ? `${pendingQueueCount} queued`
                      : locale === 'es'
                      ? 'En línea'
                      : 'Synced'}
                  </span>
                  <span className="vw-metric-note">
                    {pendingQueueCount > 0
                      ? locale === 'es'
                        ? 'Pendiente de envío'
                        : 'Waiting to upload'
                      : locale === 'es'
                      ? 'Todo respaldo seguro'
                      : 'All evidence saved'}
                  </span>
                </div>

                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Vigilancias activas' : 'Active watchdogs'}
                  </span>
                  <span className="vw-metric-val">{activeRules}</span>
                  <span className="vw-metric-note">
                    {locale === 'es' ? 'Monitoreo diario' : 'Daily monitoring'}
                  </span>
                </div>
              </div>
            </section>

            {/* WORKER MODE: Primary Field Action + Operational Shortcuts */}
            <div className="vw-home-main-grid">
              <section className="vw-card vw-home-primary-card" data-testid="home-record-evidence-card">
                <div className="vw-card-header">
                  <div>
                    <h2 className="vw-card-title">
                      {locale === 'es' ? 'Capturar evidencia de campo' : 'Field Capture & Inspections'}
                    </h2>
                    <div className="muted">
                      {locale === 'es'
                        ? 'Registra fotos de contenedores, notas de voz o boletas de peso. Se guarda en este dispositivo si no hay red.'
                        : 'Record bin photos, voice notes, or scale weights. Offline captures remain saved on your device.'}
                    </div>
                  </div>
                </div>

                {!browserOnline && (
                  <div className="vw-alert-warn" role="status">
                    {t.offlineBanner}
                  </div>
                )}

                <div className="vw-row" style={{ marginTop: 'auto', paddingTop: 6 }}>
                  <button
                    type="button"
                    className="vw-btn vw-btn-primary vw-btn-lg"
                    data-testid="home-record-evidence-btn"
                    onClick={onGoToCapture}
                  >
                    <Camera size={16} aria-hidden="true" />
                    {locale === 'es' ? 'Registrar evidencia' : 'Record Evidence'}
                  </button>

                  {onOpenWeights && (
                    <button
                      type="button"
                      className="vw-btn vw-btn-secondary vw-btn-lg"
                      onClick={onOpenWeights}
                    >
                      <Scale size={15} aria-hidden="true" />
                      {locale === 'es' ? 'Pesajes' : 'Weight Tickets'}
                    </button>
                  )}

                  {onOpenQueue && pendingQueueCount > 0 && (
                    <button
                      type="button"
                      className="vw-btn vw-btn-ghost vw-btn-sm"
                      onClick={onOpenQueue}
                    >
                      {locale === 'es'
                        ? `Cola local (${pendingQueueCount})`
                        : `Offline Queue (${pendingQueueCount})`}
                    </button>
                  )}
                </div>
              </section>

              <section className="vw-card vw-home-cases-card">
                <div className="vw-card-header">
                  <h2 className="vw-card-title">
                    {locale === 'es' ? 'Siguiente en operaciones' : 'Operations Queue'}
                  </h2>
                </div>

                <div className="vw-flat-list">
                  {onGoToWatchdog && (
                    <div className="vw-flat-row" data-testid="home-watchdog-card">
                      <div className="vw-row-between">
                        <div className="vw-row">
                          <ShieldAlert
                            size={15}
                            aria-hidden="true"
                            style={{ color: openAlerts > 0 ? 'var(--red)' : 'var(--accent)' }}
                          />
                          <div>
                            <strong>Weight Watchdog</strong>
                            <div className="muted">
                              {openAlerts > 0
                                ? `${openAlerts} threshold alert(s) awaiting weight check`
                                : `${activeRules} active rule(s) monitoring daily weights`}
                            </div>
                          </div>
                        </div>
                        <div className="vw-row">
                          {openAlerts > 0 && (
                            <span className="badge-danger" data-testid="home-watchdog-alert-badge">
                              {openAlerts} alert
                            </span>
                          )}
                          <button
                            type="button"
                            className="vw-btn vw-btn-xs vw-btn-secondary"
                            data-testid="home-open-watchdog-btn"
                            onClick={onGoToWatchdog}
                          >
                            Open
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="vw-flat-row">
                    <div className="vw-row-between">
                      <div className="vw-row">
                        <ClipboardList size={15} aria-hidden="true" style={{ color: 'var(--accent)' }} />
                        <div>
                          <strong>
                            {locale === 'es' ? 'Cumplimiento y RSCO' : 'Compliance & Tasks'}
                          </strong>
                          <div className="muted">
                            {openTaskCount !== null
                              ? `${openTaskCount} open corrective action(s) at this site`
                              : 'Review sorting tasks, inspections, and weight tickets'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="vw-btn vw-btn-xs vw-btn-secondary"
                        onClick={onGoToCompliance}
                      >
                        <Recycle size={12} aria-hidden="true" />
                        Open
                      </button>
                    </div>
                  </div>

                  {onGoToTickets && (
                    <div className="vw-flat-row" data-testid="home-support-tickets-card">
                      <div className="vw-row-between">
                        <div className="vw-row">
                          <Headphones size={15} aria-hidden="true" />
                          <div>
                            <strong>Support &amp; Escalations</strong>
                            <div className="muted">
                              {openTicketCount > 0
                                ? `${openTicketCount} open ticket(s) with Central Operations`
                                : 'Report container, pickup, or haul issues'}
                            </div>
                          </div>
                        </div>
                        <div className="vw-row">
                          {unreadTicketCount > 0 && (
                            <span className="badge-success">{unreadTicketCount} new reply</span>
                          )}
                          <button
                            type="button"
                            className="vw-btn vw-btn-xs vw-btn-secondary"
                            data-testid="home-open-tickets-btn"
                            onClick={onGoToTickets}
                          >
                            Tickets ({openTicketCount})
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            </div>
          </>
        ) : (
          <>
            {/* SUPERVISOR MODE: Executive Financial Snapshot */}
            <section className="vw-card" style={{ paddingBottom: 0 }}>
              <div className="vw-card-header">
                <div>
                  <h2 className="vw-card-title">
                    {locale === 'es' ? 'Resumen financiero del sitio' : 'Site Financial Snapshot'}
                  </h2>
                  <div className="muted">
                    {locale === 'es'
                      ? 'Impacto económico confirmado, recuperación en curso y próximos pasos.'
                      : 'Confirmed discrepancies, money recovered, and open items requiring supervisor action.'}
                  </div>
                </div>
                <button type="button" className="vw-btn vw-btn-xs vw-btn-secondary" onClick={onGoToCases}>
                  {locale === 'es' ? 'Abrir Casos' : 'Open Cases'}
                  <ChevronRight size={12} aria-hidden="true" />
                </button>
              </div>

              <div className="vw-metric-strip">
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Discrepancias abiertas' : 'Open discrepancies'}
                  </span>
                  <span
                    className={`vw-metric-val ${
                      siteOpenDiscrepancyMinor > 0 ? 'is-amber' : 'is-green'
                    }`}
                  >
                    {formatUsdMinor(siteOpenDiscrepancyMinor)}
                  </span>
                  <span className="vw-metric-note">
                    {siteAudits.length} {siteAudits.length === 1 ? 'case' : 'cases'} tracked
                  </span>
                </div>

                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Recuperado' : 'Recovered'}
                  </span>
                  <span className="vw-metric-val is-green">
                    {formatUsdMinor(siteCreditedMinor)}
                  </span>
                  <span className="vw-metric-note">
                    {locale === 'es' ? 'Créditos conciliados' : 'Reconciled credits'}
                  </span>
                </div>

                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Alertas activas' : 'Open alerts'}
                  </span>
                  <span className={`vw-metric-val ${openAlerts > 0 ? 'is-danger' : 'is-green'}`}>
                    {openAlerts}
                  </span>
                  <span className="vw-metric-note">
                    {activeRules} watchdog rule{activeRules === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Soporte' : 'Open tickets'}
                  </span>
                  <span className={`vw-metric-val ${unreadTicketCount > 0 ? 'is-accent' : ''}`}>
                    {openTicketCount}
                  </span>
                  <span className="vw-metric-note">
                    {unreadTicketCount > 0
                      ? `${unreadTicketCount} unread reply`
                      : 'Central Operations'}
                  </span>
                </div>
              </div>
            </section>

            {/* SUPERVISOR MODE: Primary Invoice Action + Recent Cases */}
            <div className="vw-home-main-grid">
              <section className="vw-card vw-home-primary-card" data-testid="home-review-invoice-card">
                <div className="vw-card-header">
                  <div>
                    <h2 className="vw-card-title">
                      {locale === 'es' ? 'Revisar factura' : 'Review Invoice'}
                    </h2>
                    <div className="muted">
                      {locale === 'es'
                        ? 'Sube una factura PDF para detectar sobrecargos y preparar evidencia.'
                        : 'Upload an invoice PDF to verify rates against contract clauses.'}
                    </div>
                  </div>
                  <VisualStateBadge
                    state={
                      !browserOnline
                        ? 'pending_network'
                        : flowState.stage === 'completed'
                        ? 'extracted'
                        : flowState.uploadedObject
                        ? 'partial_upload'
                        : 'empty'
                    }
                    locale={locale}
                    compact
                  />
                </div>

                <form onSubmit={(e) => void runInvoiceReview(e)} className="vw-stack">
                  <div
                    className={`vw-dropzone ${dragActive ? 'is-drag-active' : ''}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (browserOnline) setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={handleDrop}
                    onClick={() => {
                      if (!browserOnline) {
                        setFlowState((prev) => ({
                          ...prev,
                          stage: 'error',
                          error: t.invoiceOfflineNotice,
                        }));
                        return;
                      }
                      fileInputRef.current?.click();
                    }}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      id="home-invoice-file-input"
                      accept=".pdf,application/pdf,image/*"
                      disabled={!browserOnline}
                      hidden
                      onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
                    />
                    <Upload size={20} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                    {selectedFile ? (
                      <>
                        <div className="vw-dropzone-title">{selectedFile.name}</div>
                        <div className="vw-dropzone-meta">
                          {(selectedFile.size / 1024).toFixed(1)} KB
                          {flowState.uploadedObject
                            ? ` · ${
                                locale === 'es'
                                  ? `Subida guardada (${flowState.uploadedObject.object_id.slice(0, 8)})`
                                  : `Upload saved (${flowState.uploadedObject.object_id.slice(0, 8)})`
                              }`
                            : ` · ${locale === 'es' ? 'Toca para cambiar PDF' : 'Tap to replace PDF'}`}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="vw-dropzone-title">
                          {locale === 'es'
                            ? 'Elige o arrastra el PDF de factura'
                            : 'Choose or drop an invoice PDF'}
                        </div>
                        <div className="vw-dropzone-meta">
                          {locale === 'es'
                            ? 'Almacenamiento privado y verificación determinista'
                            : 'Private storage upload and deterministic rate verification'}
                        </div>
                      </>
                    )}
                  </div>

                  <details className="vw-disclosure">
                    <summary>
                      {locale === 'es'
                        ? 'Revisión de contrato y otros documentos'
                        : 'Contract revision & other documents'}
                    </summary>
                    <div className="vw-disclosure-body">
                      <div className="vw-row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                        <label className="vw-field" style={{ maxWidth: 180 }}>
                          <span>{locale === 'es' ? 'Revisión de contrato #' : 'Contract Revision #'}</span>
                          <input
                            type="number"
                            className="vw-input"
                            min={1}
                            value={contractRevision}
                            onChange={(e) => setContractRevision(e.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="vw-btn vw-btn-secondary vw-btn-sm"
                          onClick={onGoToDocuments}
                        >
                          <FileText size={13} aria-hidden="true" />
                          {locale === 'es' ? 'Ir a Documentos y contratos' : 'Documents & Contracts'}
                        </button>
                      </div>
                    </div>
                  </details>

                  {!browserOnline && (
                    <div className="vw-alert-warn" role="alert" data-testid="invoice-offline-notice">
                      {t.invoiceOfflineNotice}
                    </div>
                  )}

                  {flowState.error && browserOnline && (
                    <div className="vw-alert-danger" role="alert" data-testid="invoice-flow-error">
                      <div>{flowState.error}</div>
                      {flowState.uploadedObject && flowState.failedStep === 'audit' && (
                        <div className="muted" style={{ marginTop: 4 }}>
                          {locale === 'es'
                            ? `Archivo ya guardado (${flowState.uploadedObject.object_id.slice(0, 8)}): el reintento reutilizará este archivo.`
                            : `File stored (${flowState.uploadedObject.object_id.slice(0, 8)}): retry reuses this upload.`}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="vw-row">
                    <button
                      type="submit"
                      className="vw-btn vw-btn-primary vw-btn-lg"
                      disabled={!selectedSite || !selectedFile || isBusy || !browserOnline}
                      data-testid="upload-review-btn"
                    >
                      {flowState.stage === 'error' ? (
                        <RefreshCw size={15} aria-hidden="true" />
                      ) : (
                        <Upload size={15} aria-hidden="true" />
                      )}
                      {flowState.stage === 'uploading'
                        ? locale === 'es'
                          ? 'Subiendo factura…'
                          : 'Uploading invoice…'
                        : flowState.stage === 'auditing'
                        ? locale === 'es'
                          ? 'Ejecutando auditoría…'
                          : 'Running audit…'
                        : flowState.stage === 'error'
                        ? locale === 'es'
                          ? 'Reintentar'
                          : 'Retry'
                        : t.uploadAndReviewBtn}
                    </button>

                    {allowCapture && (
                      <button
                        type="button"
                        className="vw-btn vw-btn-ghost vw-btn-lg"
                        onClick={onGoToCapture}
                      >
                        <Camera size={15} aria-hidden="true" />
                        {locale === 'es' ? 'Registrar evidencia' : 'Field Capture'}
                      </button>
                    )}
                  </div>
                </form>
              </section>

              {/* Recent Cases Flat List */}
              <section className="vw-card vw-home-cases-card">
                <div className="vw-card-header">
                  <div className="vw-row">
                    <FileSearch size={16} aria-hidden="true" style={{ color: 'var(--accent)' }} />
                    <h2 className="vw-card-title">
                      {locale === 'es' ? 'Casos recientes' : 'Recent Cases'} ({siteAudits.length})
                    </h2>
                  </div>
                  <button type="button" className="vw-btn vw-btn-xs vw-btn-ghost" onClick={onGoToCases}>
                    {locale === 'es' ? 'Ver todos' : 'View All'}
                  </button>
                </div>

                {siteAudits.length === 0 ? (
                  <div className="vw-empty-flat">
                    {locale === 'es'
                      ? 'Todavía no hay casos de auditoría para este sitio.'
                      : 'No audit cases recorded for this site yet.'}
                  </div>
                ) : (
                  <div className="vw-flat-list">
                    {siteAudits.slice(0, 4).map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        className="vw-flat-row is-clickable"
                        onClick={() => onOpenAudit(a.id)}
                      >
                        <div className="vw-list-top">
                          <span className="vw-list-title">
                            {a.invoice_number ?? a.id.slice(0, 8)} · {a.vendor_name ?? 'Vendor'}
                          </span>
                          <span className={a.buckets.possible_minor > 0 ? 'badge-warn' : 'badge-success'}>
                            {formatUsdMinor(a.buckets.possible_minor)}
                          </span>
                        </div>
                        <div className="vw-list-meta">
                          <span>
                            {a.status}
                            {a.revalidation_status === 'pending_revalidation'
                              ? ` · ${locale === 'es' ? 'Pendiente revalidación' : 'Pending revalidation'}`
                              : ''}
                          </span>
                          <ChevronRight size={13} aria-hidden="true" />
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {(onGoToWatchdog || onGoToTickets) && (
              <div className="vw-home-modules-grid">
                {onGoToWatchdog && (
                  <section className="vw-card vw-home-module-card" data-testid="home-watchdog-card">
                    <div className="vw-card-header">
                      <div className="vw-row">
                        <ShieldAlert
                          size={16}
                          aria-hidden="true"
                          style={{
                            color: openAlerts > 0 ? 'var(--red)' : 'var(--accent)',
                          }}
                        />
                        <div>
                          <h2 className="vw-card-title">Weight Watchdog Center</h2>
                          <div className="muted">
                            {openAlerts > 0
                              ? `${openAlerts} threshold alert(s) triggered`
                              : `${activeRules} active rule(s) monitoring site activity`}
                          </div>
                        </div>
                      </div>
                      <div className="vw-row" style={{ gap: 6 }}>
                        {openAlerts > 0 && (
                          <span className="badge-danger" data-testid="home-watchdog-alert-badge">
                            {openAlerts} alert
                          </span>
                        )}
                        <button
                          type="button"
                          className="vw-btn vw-btn-xs vw-btn-secondary"
                          data-testid="home-open-watchdog-btn"
                          onClick={onGoToWatchdog}
                        >
                          Watchdog ({activeRules})
                        </button>
                      </div>
                    </div>
                  </section>
                )}

                {onGoToTickets && (
                  <section className="vw-card vw-home-module-card" data-testid="home-support-tickets-card">
                    <div className="vw-card-header">
                      <div className="vw-row">
                        <Headphones size={16} aria-hidden="true" />
                        <div>
                          <h2 className="vw-card-title">Support &amp; Central Tickets</h2>
                          <div className="muted">
                            Track carrier rectifications and Central Operations replies.
                          </div>
                        </div>
                      </div>
                      <div className="vw-row" style={{ gap: 6 }}>
                        {unreadTicketCount > 0 && (
                          <span className="badge-success">{unreadTicketCount} new reply</span>
                        )}
                        <button
                          type="button"
                          className="vw-btn vw-btn-xs vw-btn-secondary"
                          data-testid="home-open-tickets-btn"
                          onClick={onGoToTickets}
                        >
                          Open Tickets ({openTicketCount})
                        </button>
                      </div>
                    </div>
                  </section>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

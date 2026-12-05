import {
  Bell,
  CheckCircle2,
  ClipboardList,
  Cpu,
  DollarSign,
  MapPin,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  canViewFinancials,
  canViewTraces,
  type AuditListItem,
  type AuthMeResponse,
  type HealthReadyResponse,
  type Role,
  type Site,
} from '@veriwaste/contracts';
import type { Locale } from '../i18n/translations';
import { formatUsdMinor } from '../utils/format';
import type { DemoPersonaMode } from './TopBar';

export interface ShellKpiSummary {
  auditCount: number;
  openDiscrepancyMinor: number;
  creditedMinor: number;
}

export type TelemetryProfile = 'worker' | 'supervisor';

export function resolveTelemetryProfile(
  role: Role,
  demoPresenterEnabled: boolean,
  demoPersona: DemoPersonaMode | null
): TelemetryProfile {
  if (!canViewFinancials(role)) {
    return 'worker';
  }
  if (demoPresenterEnabled && demoPersona === 'worker') {
    return 'worker';
  }
  return 'supervisor';
}

export function computeSiteTelemetryKpi(
  audits: AuditListItem[],
  selectedSiteId: string
): ShellKpiSummary {
  if (!selectedSiteId) {
    return { auditCount: 0, openDiscrepancyMinor: 0, creditedMinor: 0 };
  }
  const siteAudits = audits.filter((a) => a.site_id === selectedSiteId);
  let openDiscrepancyMinor = 0;
  let creditedMinor = 0;
  for (const audit of siteAudits) {
    if (audit.status !== 'closed') {
      openDiscrepancyMinor += Math.max(0, audit.total_delta_minor ?? 0);
    }
    creditedMinor += Math.max(0, audit.buckets?.credited_minor ?? 0);
  }
  return {
    auditCount: siteAudits.length,
    openDiscrepancyMinor,
    creditedMinor,
  };
}

export function getEngineHealthVisual(
  healthReady: HealthReadyResponse | null,
  healthError: string | null,
  locale: Locale = 'en'
): { isFault: boolean; tone: 'green' | 'amber' | 'red' | 'neutral'; label: string } {
  if (healthError) {
    return {
      isFault: true,
      tone: 'red',
      label: locale === 'es' ? 'Error' : 'Fault',
    };
  }
  if (healthReady?.status === 'not_ready') {
    return {
      isFault: true,
      tone: 'red',
      label: 'NOT READY',
    };
  }
  if (healthReady?.status === 'degraded') {
    return {
      isFault: true,
      tone: 'amber',
      label: 'DEGRADED',
    };
  }
  if (healthReady?.status === 'ready') {
    return {
      isFault: false,
      tone: 'green',
      label: locale === 'es' ? 'Listo' : 'Ready',
    };
  }
  return {
    isFault: false,
    tone: 'neutral',
    label: locale === 'es' ? 'Verificando' : 'Checking',
  };
}

interface IndicatorsStripProps {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  selectedSiteId: string;
  kpiSummary: ShellKpiSummary | null;
  healthReady: HealthReadyResponse | null;
  healthError: string | null;
  browserOnline: boolean;
  simulatedOffline?: boolean;
  pendingQueueCount: number;
  profile?: TelemetryProfile;
  openTaskCount?: number | null;
  openAlertCount?: number;
  onOpenTools: () => void;
  onJumpToCockpit: () => void;
  onJumpToAgents: () => void;
  onJumpToCapture?: () => void;
  onOpenDiscrepancy?: () => void;
  onOpenCredited?: () => void;
  onOpenTasks?: () => void;
  onOpenAlerts?: () => void;
  onOpenQueue?: () => void;
}

export function IndicatorsStrip({
  session,
  locale,
  sites,
  selectedSiteId,
  kpiSummary,
  healthReady,
  healthError,
  browserOnline,
  simulatedOffline = false,
  pendingQueueCount,
  profile,
  openTaskCount,
  openAlertCount = 0,
  onOpenTools,
  onJumpToCockpit,
  onJumpToAgents,
  onJumpToCapture,
  onOpenDiscrepancy,
  onOpenCredited,
  onOpenTasks,
  onOpenAlerts,
  onOpenQueue,
}: IndicatorsStripProps) {
  const isOnline = browserOnline && !simulatedOffline;
  const allowFinancials = canViewFinancials(session.role);
  const allowTraces = canViewTraces(session.role);
  const activeSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null;

  const requestedProfile = profile ?? resolveTelemetryProfile(session.role, false, null);
  const effectiveProfile: TelemetryProfile = !allowFinancials ? 'worker' : requestedProfile;

  const discrepancyLabel = !allowFinancials
    ? locale === 'es'
      ? 'Oculto (RBAC)'
      : 'Redacted'
    : kpiSummary
    ? formatUsdMinor(kpiSummary.openDiscrepancyMinor)
    : '—';

  const creditedLabel = !allowFinancials
    ? `${session.role}`
    : kpiSummary
    ? formatUsdMinor(kpiSummary.creditedMinor)
    : '—';

  const engineHealth = getEngineHealthVisual(healthReady, healthError, locale);

  const netText = !isOnline
    ? `${locale === 'es' ? 'Sin red' : 'Offline'}${
        pendingQueueCount > 0 ? ` (${pendingQueueCount})` : ''
      }`
    : pendingQueueCount > 0
    ? `${locale === 'es' ? 'En dispositivo' : 'On device'}: ${pendingQueueCount}`
    : locale === 'es'
    ? 'En línea'
    : 'Online';

  const tasksLabel =
    openTaskCount === null || openTaskCount === undefined
      ? '—'
      : openTaskCount === 0
      ? locale === 'es'
        ? '0 abiertas'
        : '0 open'
      : locale === 'es'
      ? `${openTaskCount} abierta${openTaskCount === 1 ? '' : 's'}`
      : `${openTaskCount} open`;

  const alertsLabel =
    openAlertCount === 0
      ? locale === 'es'
        ? '0 abiertas'
        : '0 open'
      : locale === 'es'
      ? `${openAlertCount} abierta${openAlertCount === 1 ? '' : 's'}`
      : `${openAlertCount} open`;

  const discrepancyClick = onOpenDiscrepancy ?? onJumpToCockpit;
  const creditedClick = onOpenCredited ?? onJumpToCockpit;
  const alertsClick = onOpenAlerts ?? onOpenTools;
  const queueClick =
    onOpenQueue ?? (pendingQueueCount > 0 && onJumpToCapture ? onJumpToCapture : onOpenTools);

  const siteTile = (
    <div
      key="site"
      className="ind is-clickable"
      role="button"
      tabIndex={0}
      data-testid="telemetry-ind-site"
      onClick={onOpenTools}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onOpenTools();
      }}
      title={locale === 'es' ? 'Abrir Ajustes Rápidos y sitio activo' : 'Open Quick Settings & active site'}
    >
      <MapPin className="ind-icon" style={{ color: 'var(--accent)' }} aria-hidden="true" />
      <div className="ind-stack">
        <div className="ind-label">{locale === 'es' ? 'SITIO' : 'SITE'}</div>
        <div className="ind-val">{activeSite ? activeSite.name : '—'}</div>
      </div>
    </div>
  );

  const alertsTile = (
    <div
      key="alerts"
      className="ind is-clickable"
      role="button"
      tabIndex={0}
      data-testid="telemetry-ind-alerts"
      onClick={alertsClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') alertsClick();
      }}
      title={locale === 'es' ? 'Abrir Watchdog Center y alertas' : 'Open Watchdog Center & Alerts'}
    >
      <Bell
        className="ind-icon"
        style={{ color: openAlertCount > 0 ? 'var(--red, var(--amber))' : 'var(--green)' }}
        aria-hidden="true"
      />
      <div className="ind-stack">
        <div className="ind-label">{locale === 'es' ? 'ALERTAS' : 'ALERTS'}</div>
        <div className={`ind-val ${openAlertCount > 0 ? 'is-amber' : 'is-green'}`}>
          {alertsLabel}
        </div>
      </div>
    </div>
  );

  const netQueueTile = (
    <div
      key="net-queue"
      className="ind is-clickable"
      role="button"
      tabIndex={0}
      data-testid="telemetry-ind-net-queue"
      onClick={queueClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') queueClick();
      }}
      title={locale === 'es' ? 'Abrir cola local y estado de red' : 'Open Offline Queue & network status'}
    >
      {isOnline && pendingQueueCount === 0 ? (
        <ShieldCheck className="ind-icon" style={{ color: 'var(--green)' }} aria-hidden="true" />
      ) : (
        <ShieldAlert
          className="ind-icon"
          style={{ color: isOnline ? 'var(--amber)' : 'var(--red)' }}
          aria-hidden="true"
        />
      )}
      <div className="ind-stack">
        <div className="ind-label">{locale === 'es' ? 'RED / COLA' : 'NET / QUEUE'}</div>
        <div
          className={`ind-val ${
            !isOnline ? 'is-red' : pendingQueueCount > 0 ? 'is-amber' : 'is-green'
          }`}
        >
          {netText}
        </div>
      </div>
    </div>
  );

  const engineFaultTile = engineHealth.isFault ? (
    <div
      key="engine"
      className={`ind ${allowTraces ? 'is-clickable' : ''}`}
      role={allowTraces ? 'button' : undefined}
      tabIndex={allowTraces ? 0 : undefined}
      data-testid="telemetry-ind-engine"
      onClick={allowTraces ? onJumpToAgents : undefined}
      onKeyDown={(e) => {
        if (allowTraces && (e.key === 'Enter' || e.key === ' ')) onJumpToAgents();
      }}
      title={
        allowTraces
          ? locale === 'es'
            ? 'Falla de motor — Ver Supervisión de IA'
            : 'Engine fault — Inspect AI Oversight'
          : engineHealth.label
      }
    >
      <Cpu
        className="ind-icon"
        style={{ color: engineHealth.tone === 'amber' ? 'var(--amber)' : 'var(--red)' }}
        aria-hidden="true"
      />
      <div className="ind-stack">
        <div className="ind-label">{locale === 'es' ? 'MOTOR AI' : 'ENGINE'}</div>
        <div className={`ind-val ${engineHealth.tone === 'amber' ? 'is-amber' : 'is-red'}`}>
          {engineHealth.label}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div
      className="indicators"
      role="region"
      aria-label={locale === 'es' ? 'Indicadores clave' : 'Key Telemetry'}
      data-testid="key-telemetry-bar"
      data-telemetry-profile={effectiveProfile}
    >
      {siteTile}

      {effectiveProfile === 'worker' ? (
        <>
          {openTaskCount !== undefined && (
            <div
              key="tasks"
              className={`ind ${onOpenTasks ? 'is-clickable' : ''}`}
              role={onOpenTasks ? 'button' : undefined}
              tabIndex={onOpenTasks ? 0 : undefined}
              data-testid="telemetry-ind-tasks"
              onClick={onOpenTasks}
              onKeyDown={(e) => {
                if (onOpenTasks && (e.key === 'Enter' || e.key === ' ')) onOpenTasks();
              }}
              title={
                locale === 'es'
                  ? 'Acciones correctivas abiertas del sitio activo'
                  : 'Open corrective actions for active site'
              }
            >
              <ClipboardList
                className="ind-icon"
                style={{ color: (openTaskCount ?? 0) > 0 ? 'var(--amber)' : 'var(--green)' }}
                aria-hidden="true"
              />
              <div className="ind-stack">
                <div className="ind-label">{locale === 'es' ? 'TAREAS' : 'TASKS'}</div>
                <div
                  className={`ind-val ${
                    openTaskCount !== null && openTaskCount > 0 ? 'is-amber' : 'is-green'
                  }`}
                >
                  {tasksLabel}
                </div>
              </div>
            </div>
          )}
          {alertsTile}
          {netQueueTile}
          {engineFaultTile}
        </>
      ) : (
        <>
          <div
            key="discrepancy"
            className="ind is-clickable"
            role="button"
            tabIndex={0}
            data-testid="telemetry-ind-discrepancy"
            onClick={discrepancyClick}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') discrepancyClick();
            }}
            title={
              locale === 'es'
                ? 'Abrir líneas y hallazgos del establecimiento'
                : 'Open Lines & Findings for active site'
            }
          >
            <DollarSign className="ind-icon" style={{ color: 'var(--amber)' }} aria-hidden="true" />
            <div className="ind-stack">
              <div className="ind-label">{locale === 'es' ? 'DISCREPANCIA' : 'DISCREPANCY'}</div>
              <div
                className={`ind-val ${
                  allowFinancials && (kpiSummary?.openDiscrepancyMinor ?? 0) > 0 ? 'is-amber' : ''
                }`}
              >
                {discrepancyLabel}
              </div>
            </div>
          </div>

          <div
            key="credited"
            className="ind is-clickable"
            role="button"
            tabIndex={0}
            data-testid="telemetry-ind-credited"
            onClick={creditedClick}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') creditedClick();
            }}
            title={
              locale === 'es'
                ? 'Abrir Disputas y Créditos del establecimiento'
                : 'Open Disputes & Credits for active site'
            }
          >
            <CheckCircle2 className="ind-icon" style={{ color: 'var(--green)' }} aria-hidden="true" />
            <div className="ind-stack">
              <div className="ind-label">
                {allowFinancials ? (locale === 'es' ? 'ABONADO' : 'CREDITED') : 'ROLE'}
              </div>
              <div className={`ind-val ${allowFinancials ? 'is-green' : ''}`}>{creditedLabel}</div>
            </div>
          </div>

          {alertsTile}
          {engineFaultTile}
          {(!isOnline || pendingQueueCount > 0) && netQueueTile}
        </>
      )}
    </div>
  );
}

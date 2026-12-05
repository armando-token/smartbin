import { useEffect, useRef } from 'react';
import {
  Activity,
  FileText,
  Headphones,
  LogOut,
  Moon,
  Recycle,
  Settings,
  ShieldAlert,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  canCaptureEvidence,
  canViewFinancials,
  canViewTraces,
  type AuthMeResponse,
  type HealthReadyResponse,
  type Site,
} from '@veriwaste/contracts';
import type { Locale } from '../i18n/translations';
import type { UiTheme } from '../utils/theme';
import { getEngineHealthVisual, type TelemetryProfile } from '../components/IndicatorsStrip';
import { VisualStateLegend } from '../components/VisualStateBadge';

export type MoreSubViewId = 'hub' | 'tickets' | 'watchdog' | 'documents' | 'compliance' | 'ai-oversight' | 'settings';

interface MoreHubViewProps {
  session: AuthMeResponse;
  locale: Locale;
  theme: UiTheme;
  sites: Site[];
  selectedSiteId: string;
  browserOnline: boolean;
  pendingQueueCount: number;
  healthReady: HealthReadyResponse | null;
  healthError?: string | null;
  activeProfile?: TelemetryProfile;
  focusSettingsNonce?: number;
  ticketSummary?: { openCount: number; unreadCount: number };
  watchdogSummary?: { activeRules: number; openAlerts: number };
  onSelectSiteId: (siteId: string) => void;
  onOpenSubView: (sub: MoreSubViewId) => void;
  onOpenQueue?: () => void;
  onToggleLocale?: (next: Locale) => void;
  onToggleTheme: () => void;
  onLogout: () => void;
}

export function MoreHubView({
  session,
  locale,
  theme,
  sites,
  selectedSiteId,
  browserOnline,
  pendingQueueCount,
  healthReady,
  healthError = null,
  activeProfile,
  focusSettingsNonce = 0,
  ticketSummary,
  watchdogSummary,
  onOpenSubView,
  onOpenQueue,
  onSelectSiteId,
  onToggleTheme,
  onLogout,
}: MoreHubViewProps) {
  const allowTraces = canViewTraces(session.role);
  const allowCapture = canCaptureEvidence(session.role);
  const allowFinancials = canViewFinancials(session.role);
  const effectiveProfile: TelemetryProfile = !allowFinancials
    ? 'worker'
    : activeProfile ?? 'supervisor';
  const isWorkerMode = effectiveProfile === 'worker';

  const activeSite = sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null;
  const engineHealth = getEngineHealthVisual(healthReady, healthError, locale);
  const settingsPanelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (focusSettingsNonce > 0 && settingsPanelRef.current && typeof settingsPanelRef.current.scrollIntoView === 'function') {
      settingsPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [focusSettingsNonce]);

  const complianceCard = (
    <button
      key="compliance"
      type="button"
      className="tool-card vw-hub-card"
      data-testid="more-card-compliance"
      onClick={() => onOpenSubView('compliance')}
    >
      <Recycle aria-hidden="true" />
      <div className="vw-stack" style={{ gap: 2, textAlign: 'left' }}>
        <span className="tool-name">
          {locale === 'es' ? 'Cumplimiento (RSCO / Zero Waste)' : 'Compliance & Zero Waste'}
        </span>
        <span className="muted">
          {locale === 'es'
            ? 'Tickets de peso, fianzas, muestreo y reportes ESG'
            : 'Weight tickets, deposit claims, readiness & ESG exports'}
        </span>
      </div>
    </button>
  );

  const watchdogCard = (
    <button
      key="watchdog"
      type="button"
      className="tool-card vw-hub-card"
      data-testid="more-card-watchdog"
      onClick={() => onOpenSubView('watchdog')}
    >
      <ShieldAlert aria-hidden="true" />
      <div className="vw-stack" style={{ gap: 2, textAlign: 'left' }}>
        <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="tool-name">Watchdog Center</span>
          {watchdogSummary && watchdogSummary.openAlerts > 0 ? (
            <span className="badge-danger">{watchdogSummary.openAlerts} alert</span>
          ) : watchdogSummary && watchdogSummary.activeRules > 0 ? (
            <span className="badge-success">{watchdogSummary.activeRules} active</span>
          ) : null}
        </div>
        <span className="muted">
          Daily weight rules, threshold alerts &amp; linked tickets
        </span>
      </div>
    </button>
  );

  const ticketsCard = (
    <button
      key="tickets"
      type="button"
      className="tool-card vw-hub-card"
      data-testid="more-card-tickets"
      onClick={() => onOpenSubView('tickets')}
    >
      <Headphones aria-hidden="true" />
      <div className="vw-stack" style={{ gap: 2, textAlign: 'left' }}>
        <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="tool-name">Support &amp; Central Tickets</span>
          {ticketSummary && ticketSummary.unreadCount > 0 ? (
            <span className="badge-success">{ticketSummary.unreadCount} new</span>
          ) : ticketSummary && ticketSummary.openCount > 0 ? (
            <span className="badge-info">{ticketSummary.openCount} open</span>
          ) : null}
        </div>
        <span className="muted">
          Open claims, service issues &amp; Central Operations replies
        </span>
      </div>
    </button>
  );

  const documentsCard = (
    <button
      key="documents"
      type="button"
      className="tool-card vw-hub-card"
      data-testid="more-card-documents"
      onClick={() => onOpenSubView('documents')}
    >
      <FileText aria-hidden="true" />
      <div className="vw-stack" style={{ gap: 2, textAlign: 'left' }}>
        <span className="tool-name">
          {locale === 'es' ? 'Documentos y contratos' : 'Documents & Contracts'}
        </span>
        <span className="muted">
          {isWorkerMode
            ? locale === 'es'
              ? 'Boletas, fotos rápidas y sincronización local'
              : 'Weight receipts, quick photos & offline device queue'
            : locale === 'es'
            ? 'Contratos, notas de crédito, boletas y cláusulas'
            : 'Contracts, credit proofs, weight tickets & clause reviews'}
        </span>
      </div>
    </button>
  );

  const aiCard = allowTraces ? (
    <button
      key="ai"
      type="button"
      className="tool-card vw-hub-card"
      data-testid="more-card-ai"
      onClick={() => onOpenSubView('ai-oversight')}
    >
      <Activity aria-hidden="true" />
      <div className="vw-stack" style={{ gap: 2, textAlign: 'left' }}>
        <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="tool-name">
            {locale === 'es' ? 'Supervisión de IA' : 'AI Oversight'}
          </span>
          <span
            className={
              engineHealth.tone === 'red'
                ? 'badge-danger'
                : engineHealth.tone === 'amber'
                ? 'badge-warn'
                : engineHealth.tone === 'green'
                ? 'badge-success'
                : 'badge-info'
            }
            data-testid="more-ai-engine-status"
          >
            ENGINE: {engineHealth.label}
          </span>
        </div>
        <span className="muted">
          {locale === 'es'
            ? 'Trazas, replay determinista y plantillas Factory'
            : 'Execution traces, deterministic replay & sandbox'}
        </span>
      </div>
    </button>
  ) : null;

  const settingsCard = (
    <button
      key="settings"
      type="button"
      className="tool-card vw-hub-card"
      data-testid="more-card-settings"
      onClick={() => onOpenSubView('settings')}
    >
      <Settings aria-hidden="true" />
      <div className="vw-stack" style={{ gap: 2, textAlign: 'left' }}>
        <span className="tool-name">
          {locale === 'es' ? 'Ajustes y sesión' : 'Settings & Session'}
        </span>
        <span className="muted">
          {locale === 'es'
            ? 'Sitio activo, tema claro/oscuro y cerrar sesión'
            : 'Active site, appearance & sign out'}
        </span>
      </div>
    </button>
  );

  const primaryGroupCards = isWorkerMode
    ? [complianceCard, watchdogCard, ticketsCard, documentsCard]
    : [documentsCard, complianceCard, watchdogCard, ticketsCard];

  const secondaryGroupCards = isWorkerMode
    ? [settingsCard, aiCard].filter(Boolean)
    : [aiCard, settingsCard].filter(Boolean);

  return (
    <div className="vw-stage-scroll" data-testid="more-hub-view">
      <div className="vw-page-container vw-more-layout">
        <header className="vw-page-intro">
          <div>
            <h1 className="vw-page-intro-title">
              {locale === 'es' ? 'Módulos y ajustes' : 'Modules & Settings'}
            </h1>
            <div className="vw-page-intro-sub">
              {session.user.display_name} · {session.org.name} ·{' '}
              {activeSite ? activeSite.name : locale === 'es' ? 'Sin sitio' : 'No site'}
            </div>
          </div>
          <span className="badge-info">{session.role}</span>
        </header>

        <section className="vw-card">
          <div className="vw-hub-group">
            <div className="vw-hub-group-label">
              {isWorkerMode
                ? locale === 'es'
                  ? 'Operaciones de campo y cumplimiento'
                  : 'Field Operations & Compliance'
                : locale === 'es'
                ? 'Operaciones financieras y cumplimiento'
                : 'Financial & Compliance Operations'}
            </div>
            <div className="vw-hub-grid">{primaryGroupCards}</div>
          </div>

          <div className="vw-section-block vw-hub-group">
            <div className="vw-hub-group-label">
              {isWorkerMode
                ? locale === 'es'
                  ? 'Sistema y sesión'
                  : 'System & Session'
                : locale === 'es'
                ? 'Gobernanza y sistema'
                : 'Governance & System'}
            </div>
            <div className="vw-hub-grid">{secondaryGroupCards}</div>
          </div>
        </section>

        {/* Streamlined Quick Settings */}
        <section ref={settingsPanelRef} className="vw-card" data-testid="more-settings-panel">
          <div className="vw-card-header">
            <h2 className="vw-card-title">{locale === 'es' ? 'Ajustes rápidos' : 'Quick Settings'}</h2>
            <div className="vw-row">
              {browserOnline ? (
                <span className="badge-success">
                  <Wifi size={11} aria-hidden="true" /> {locale === 'es' ? 'En línea' : 'Online'}
                </span>
              ) : (
                <span className="badge-warn">
                  <WifiOff size={11} aria-hidden="true" /> {locale === 'es' ? 'Sin conexión' : 'Offline'}
                </span>
              )}
              {allowCapture && onOpenQueue ? (
                <button
                  type="button"
                  className={pendingQueueCount > 0 ? 'badge-warn' : 'badge-info'}
                  data-testid="more-open-queue-btn"
                  style={{ border: 'none', cursor: 'pointer' }}
                  onClick={onOpenQueue}
                >
                  {pendingQueueCount}{' '}
                  {locale === 'es' ? 'guardado(s) en dispositivo' : 'saved on device'}
                </button>
              ) : (
                <span className={pendingQueueCount > 0 ? 'badge-warn' : 'badge-info'}>
                  {pendingQueueCount}{' '}
                  {locale === 'es' ? 'guardado(s) en dispositivo' : 'saved on device'}
                </span>
              )}
            </div>
          </div>

          <div className="vw-grid-2">
            <label className="vw-field">
              <span>{locale === 'es' ? 'Sitio activo' : 'Active Site'}</span>
              <select
                className="vw-select"
                value={selectedSiteId}
                onChange={(e) => onSelectSiteId(e.target.value)}
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.vendor_account_number})
                  </option>
                ))}
              </select>
            </label>

            <div className="vw-field">
              <span>{locale === 'es' ? 'Apariencia y cuenta' : 'Appearance & Account'}</span>
              <div className="vw-row" style={{ flexWrap: 'wrap' }}>
                <button type="button" className="vw-btn vw-btn-secondary vw-btn-sm" onClick={onToggleTheme}>
                  {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
                  {theme === 'light' ? 'Dark mode' : 'Light mode'}
                </button>
                <button
                  type="button"
                  className="vw-btn vw-btn-danger vw-btn-sm"
                  data-testid="more-logout-btn"
                  onClick={onLogout}
                >
                  <LogOut size={13} aria-hidden="true" />
                  {locale === 'es' ? 'Cerrar sesión' : 'Sign Out'}
                </button>
              </div>
            </div>
          </div>

          <details className="vw-disclosure" style={{ marginTop: 4 }}>
            <summary>
              {locale === 'es'
                ? 'Diagnóstico del sistema y leyenda de estados'
                : 'System Diagnostics & State Legend'}
            </summary>
            <div className="vw-disclosure-body">
              {(healthReady || healthError) && (
                <div className="muted">
                  {healthReady ? (
                    <>
                      Runtime: <code>{healthReady.run_profile}</code> · Engine:{' '}
                      <strong>{engineHealth.label}</strong> · Model:{' '}
                      <strong>{healthReady.model_status}</strong>
                    </>
                  ) : (
                    <>
                      Engine: <strong style={{ color: 'var(--red)' }}>{engineHealth.label}</strong> ({healthError})
                    </>
                  )}
                </div>
              )}
              <VisualStateLegend locale={locale} />
            </div>
          </details>
        </section>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  CheckCircle2,
  FileSearch,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  canViewFinancials,
  hasSiteAccess,
  type AuthMeResponse,
  type Site,
  type WatchdogAlertDto,
  type WatchdogCenterResponse,
  type WatchdogMetric,
  type WatchdogRuleDto,
  type WatchdogSummaryDto,
} from '@veriwaste/contracts';
import { apiClient, ApiClientError } from '../api/client';
import type { AiStripStatus } from '../components/AiStatusStrip';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';

interface WatchdogCenterViewProps {
  session: AuthMeResponse;
  sites: Site[];
  selectedSiteId: string;
  initialData?: WatchdogCenterResponse | null;
  refreshNonce?: number;
  onBackToMore: () => void;
  onViewWeights: (params: { siteId: string; civilDate: string; ticketIds: string[] }) => void;
  onViewCase?: (params: { siteId: string; auditId: string | null }) => void;
  onWatchdogsChanged?: (summary: WatchdogSummaryDto) => void;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

function formatUsdMinor(minor: number | null | undefined): string {
  const n = typeof minor === 'number' && Number.isFinite(minor) ? minor : 0;
  return `$${(n / 100).toFixed(2)}`;
}

function getRuleEvalBadge(rule: WatchdogRuleDto): { label: string; className: string } {
  if (!rule.has_observed_data || rule.last_evaluation_state === 'no_data') {
    return { label: 'No Data', className: 'badge-info' };
  }
  if (rule.last_evaluation_state === 'alert_triggered') {
    return { label: 'Alert Triggered', className: 'badge-danger' };
  }
  return { label: 'Within Limit', className: 'badge-success' };
}

export function WatchdogCenterView({
  session,
  sites,
  selectedSiteId,
  initialData = null,
  refreshNonce = 0,
  onBackToMore,
  onViewWeights,
  onViewCase,
  onWatchdogsChanged,
  onAiStatus,
}: WatchdogCenterViewProps) {
  const allowFinancials = canViewFinancials(session.role);
  const authorizedSites = useMemo(
    () => sites.filter((s) => hasSiteAccess(session.role, session.site_ids, s.id)),
    [sites, session.role, session.site_ids]
  );

  const [data, setData] = useState<WatchdogCenterResponse | null>(initialData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verifyBanner, setVerifyBanner] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newSiteId, setNewSiteId] = useState<string>(selectedSiteId || authorizedSites[0]?.id || '');
  const [newMetric, setNewMetric] = useState<WatchdogMetric>('daily_measured_weight_kg');
  const [newThresholdKg, setNewThresholdKg] = useState<string>('200');
  const [newThresholdDollars, setNewThresholdDollars] = useState<string>('0');
  const [newRuleName, setNewRuleName] = useState<string>('');
  const [creating, setCreating] = useState(false);

  const onChangedRef = useRef(onWatchdogsChanged);
  onChangedRef.current = onWatchdogsChanged;

  useEffect(() => {
    if (selectedSiteId && authorizedSites.some((s) => s.id === selectedSiteId)) {
      setNewSiteId(selectedSiteId);
    } else if (authorizedSites[0]) {
      setNewSiteId((prev) =>
        authorizedSites.some((s) => s.id === prev) ? prev : authorizedSites[0]!.id
      );
    }
  }, [selectedSiteId, authorizedSites]);

  const loadWatchdogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.listWatchdogs();
      setData(res);
      onChangedRef.current?.(res.summary);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Failed to load Watchdog Center'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWatchdogs();
  }, [loadWatchdogs, refreshNonce, session.org.id, session.user.id]);

  async function handleToggleRule(rule: WatchdogRuleDto) {
    const nextStatus = rule.status === 'active' ? 'paused' : 'active';
    setBusyId(rule.id);
    setError(null);
    setNotice(null);
    try {
      await apiClient.toggleWatchdogRule(rule.id, {
        status: nextStatus,
        expected_version: rule.expected_version,
      });
      setNotice(
        nextStatus === 'paused'
          ? `Watchdog "${rule.name}" paused.`
          : `Watchdog "${rule.name}" reactivated and re-evaluated.`
      );
      await loadWatchdogs();
      onAiStatus?.({
        state: 'idle',
        message: `Watchdog rule ${rule.name} set to ${nextStatus}.`,
        stepLabel: nextStatus === 'paused' ? 'WATCHDOG PAUSED' : 'WATCHDOG ACTIVE',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update watchdog status');
    } finally {
      setBusyId(null);
    }
  }

  async function handleAcknowledgeAlert(alert: WatchdogAlertDto) {
    setBusyId(alert.id);
    setError(null);
    setNotice(null);
    try {
      await apiClient.acknowledgeWatchdogAlert(alert.id, {
        expected_version: alert.expected_version,
      });
      setNotice(`Alert for ${alert.site_name} (${alert.civil_date}) acknowledged.`);
      await loadWatchdogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to acknowledge alert');
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateRule(e: FormEvent) {
    e.preventDefault();
    if (!newSiteId) {
      setError('Select an authorized site.');
      return;
    }
    const effectiveMetric: WatchdogMetric =
      allowFinancials && newMetric === 'invoice_discrepancy'
        ? 'invoice_discrepancy'
        : 'daily_measured_weight_kg';

    let thresholdKg = 0;
    let thresholdMinor = 0;
    if (effectiveMetric === 'daily_measured_weight_kg') {
      thresholdKg = Number(newThresholdKg);
      if (!Number.isFinite(thresholdKg) || thresholdKg <= 0) {
        setError('Enter a positive threshold in kg.');
        return;
      }
    } else {
      const dollars = Number(newThresholdDollars || '0');
      if (!Number.isFinite(dollars) || dollars < 0) {
        setError('Enter a non-negative dollar threshold (0 for any discrepancy).');
        return;
      }
      thresholdMinor = Math.round(dollars * 100);
    }

    setCreating(true);
    setError(null);
    setNotice(null);
    setVerifyBanner(null);
    try {
      const res = await apiClient.createWatchdogRule({
        site_id: newSiteId,
        metric: effectiveMetric,
        threshold_kg: thresholdKg,
        threshold_minor: thresholdMinor,
        ...(newRuleName.trim() ? { name: newRuleName.trim() } : {}),
        source: 'manual',
      });
      setNotice(`Watchdog created (${res.rule.id.slice(0, 8)}): ${res.rule.name}.`);
      if (res.verification) {
        setVerifyBanner(
          `VERIFIED IN DB (${res.verification.record_id.slice(0, 8)} · ${res.verification.trigger_mode}): ${res.verification.detail}`
        );
      }
      setNewRuleName('');
      setCreateOpen(false);
      await loadWatchdogs();
      onAiStatus?.({
        state: 'idle',
        message: `Watchdog created (${res.rule.id.slice(0, 8)}).`,
        stepLabel: 'WATCHDOG CREATED',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create watchdog');
    } finally {
      setCreating(false);
    }
  }

  async function handleRunVerifyCheck(rule?: WatchdogRuleDto) {
    const busyKey = rule ? rule.id : '__all__';
    setBusyId(busyKey);
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.runWatchdogCheck(rule?.id);
      if (rule && res.verification) {
        setVerifyBanner(
          `LIVE CHECK VERIFIED (${res.verification.record_id.slice(0, 8)}): ${res.verification.detail}`
        );
      } else {
        const ts = new Date(res.verified_at ?? Date.now()).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setVerifyBanner(
          `LIVE CHECK VERIFIED at ${ts}: Evaluated ${res.checked_count ?? 0} active rule(s) against live DB.`
        );
      }
      await loadWatchdogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Live verification check failed');
    } finally {
      setBusyId(null);
    }
  }

  const rules = data?.rules ?? [];
  const alerts = data?.alerts ?? [];
  const openAlerts = alerts.filter((a) => a.status === 'open');
  const summary = data?.summary ?? {
    total_rules: 0,
    active_rules: 0,
    paused_rules: 0,
    open_alerts: 0,
    triggered_today: 0,
  };

  return (
    <div className="vw-stage" data-testid="watchdog-center-view">
      <div className="vw-subview-bar">
        <button
          type="button"
          className="vw-btn vw-btn-xs"
          data-testid="watchdog-back-to-more-btn"
          onClick={onBackToMore}
        >
          <ArrowLeft size={13} aria-hidden="true" />
          More
        </button>
        <span className="vw-pane-title">Watchdog Center</span>
        <div className="vw-row" style={{ gap: 6 }}>
          <button
            type="button"
            className="vw-btn vw-btn-xs vw-btn-primary"
            data-testid="watchdog-new-btn"
            onClick={() => setCreateOpen((prev) => !prev)}
          >
            <Plus size={12} aria-hidden="true" />
            New Watchdog
          </button>
          <button
            type="button"
            className="vw-btn vw-btn-xs vw-btn-secondary"
            data-testid="watchdog-verify-all-btn"
            disabled={loading || busyId !== null}
            onClick={() => void handleRunVerifyCheck()}
          >
            <ShieldCheck size={12} aria-hidden="true" />
            {busyId === '__all__' ? 'Verifying…' : 'Verify All Now'}
          </button>
          <button
            type="button"
            className="vw-btn vw-btn-xs vw-btn-ghost"
            data-testid="watchdog-refresh-btn"
            disabled={loading}
            onClick={() => void loadWatchdogs()}
          >
            <RefreshCw size={12} aria-hidden="true" />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      <div className="vw-stage-scroll">
        <div className="vw-page-container vw-watchdog-layout">
          {/* Compact Summary Header */}
          <section className="vw-card" style={{ paddingBottom: createOpen ? 16 : 0 }}>
            <div className="vw-card-header">
              <div>
                <h2 className="vw-card-title">Autonomous Watchdogs</h2>
                <div className="muted">
                  Monitors site weight limits and open invoice discrepancies with live DB verification.
                </div>
              </div>
              <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="badge-info" data-testid="watchdog-active-count">
                  {summary.active_rules} Active
                </span>
                <span
                  className={summary.open_alerts > 0 ? 'badge-danger' : 'badge-success'}
                  data-testid="watchdog-open-alerts-count"
                >
                  {summary.open_alerts} Pending Alert(s)
                </span>
              </div>
            </div>

            <div className="vw-metric-strip">
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">Active rules</span>
                <span className="vw-metric-val is-accent">{summary.active_rules}</span>
              </div>
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">Pending alerts</span>
                <span className={`vw-metric-val ${summary.open_alerts > 0 ? 'is-danger' : 'is-green'}`}>
                  {summary.open_alerts}
                </span>
              </div>
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">Triggered today</span>
                <span className={`vw-metric-val ${summary.triggered_today > 0 ? 'is-amber' : ''}`}>
                  {summary.triggered_today}
                </span>
              </div>
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">Total rules</span>
                <span className="vw-metric-val">{summary.total_rules}</span>
              </div>
            </div>

            {error && (
              <div className="vw-alert-danger" role="alert" style={{ marginTop: 8 }}>
                {error}
              </div>
            )}
            {notice && (
              <div className="vw-alert-success" role="status" style={{ marginTop: 8 }}>
                {notice}
              </div>
            )}
            {verifyBanner && (
              <div
                className="vw-alert-success"
                role="status"
                style={{ marginTop: 8 }}
                data-testid="watchdog-verify-banner"
              >
                {verifyBanner}
              </div>
            )}

            {createOpen && (
              <form
                onSubmit={(e) => void handleCreateRule(e)}
                className="vw-section-block"
                style={{ marginTop: 12 }}
                data-testid="watchdog-create-form"
              >
                <div className="vw-grid-3">
                  <label className="vw-field">
                    <span>Authorized Site</span>
                    <select
                      className="vw-select"
                      value={newSiteId}
                      onChange={(e) => setNewSiteId(e.target.value)}
                      data-testid="watchdog-create-site-select"
                    >
                      {authorizedSites.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="vw-field">
                    <span>Watchdog Metric</span>
                    <select
                      className="vw-select"
                      value={newMetric}
                      onChange={(e) => setNewMetric(e.target.value as WatchdogMetric)}
                      data-testid="watchdog-create-metric-select"
                    >
                      <option value="daily_measured_weight_kg">Daily Measured Weight (kg)</option>
                      {allowFinancials && (
                        <option value="invoice_discrepancy">Invoice Discrepancy ($)</option>
                      )}
                    </select>
                  </label>

                  {newMetric === 'invoice_discrepancy' && allowFinancials ? (
                    <label className="vw-field">
                      <span>Discrepancy Limit ($ USD, 0 = Any)</span>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        required
                        className="vw-input"
                        value={newThresholdDollars}
                        onChange={(e) => setNewThresholdDollars(e.target.value)}
                        data-testid="watchdog-create-threshold-usd-input"
                      />
                    </label>
                  ) : (
                    <label className="vw-field">
                      <span>Daily Limit (kg)</span>
                      <input
                        type="number"
                        min="1"
                        step="0.1"
                        required
                        className="vw-input"
                        value={newThresholdKg}
                        onChange={(e) => setNewThresholdKg(e.target.value)}
                        data-testid="watchdog-create-threshold-input"
                      />
                    </label>
                  )}
                </div>

                <label className="vw-field">
                  <span>Rule Name (optional)</span>
                  <input
                    type="text"
                    className="vw-input"
                    placeholder={
                      newMetric === 'invoice_discrepancy'
                        ? 'Invoice Discrepancy Watchdog (> $0.00)'
                        : 'Daily Weight Watchdog (> 200 kg)'
                    }
                    value={newRuleName}
                    onChange={(e) => setNewRuleName(e.target.value)}
                  />
                </label>

                <div className="vw-row" style={{ gap: 8 }}>
                  <button
                    type="submit"
                    className="vw-btn vw-btn-primary vw-btn-sm"
                    disabled={creating || !newSiteId}
                    data-testid="watchdog-create-submit-btn"
                  >
                    {creating ? 'Creating…' : 'Create Watchdog'}
                  </button>
                  <button
                    type="button"
                    className="vw-btn vw-btn-secondary vw-btn-sm"
                    onClick={() => setCreateOpen(false)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </section>

          <div className="vw-watchdog-columns">
            {/* Pending Alerts Section */}
            <section className="vw-card" data-testid="watchdog-alerts-section">
              <div className="vw-card-header">
                <div className="vw-row">
                  <BellRing size={16} aria-hidden="true" style={{ color: openAlerts.length > 0 ? 'var(--red)' : 'var(--accent)' }} />
                  <h2 className="vw-card-title">Pending &amp; Recent Alerts ({alerts.length})</h2>
                </div>
              </div>

              {alerts.length === 0 ? (
                <div className="vw-empty-flat">
                  No watchdog alerts triggered yet. Alerts appear here when measured weights or open
                  discrepancies exceed a configured limit.
                </div>
              ) : (
                <div className="vw-flat-list">
                  {alerts.map((al) => {
                    const isOpen = al.status === 'open';
                    const isDiscrepancy = al.metric === 'invoice_discrepancy';
                    return (
                      <div
                        key={al.id}
                        className={`vw-flat-row ${isOpen ? 'is-danger' : ''}`}
                        data-testid={`watchdog-alert-card-${al.id}`}
                      >
                        <div className="vw-row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                            <AlertTriangle
                              size={14}
                              aria-hidden="true"
                              style={{ color: isOpen ? 'var(--red)' : 'var(--green)' }}
                            />
                            <strong>{al.rule_name}</strong>
                            <span className="muted">
                              · {al.site_name} · {al.civil_date}
                            </span>
                          </div>

                          <span
                            className={isOpen ? 'badge-danger' : 'badge-success'}
                            data-testid={`watchdog-alert-status-${al.id}`}
                          >
                            {isOpen ? 'Alert Triggered (Pending)' : 'Acknowledged'}
                          </span>
                        </div>

                        {isDiscrepancy ? (
                          <div className="vw-inline-kv">
                            <span>
                              Discrepancy Total: <strong>{formatUsdMinor(al.observed_minor)}</strong>
                            </span>
                            <span>
                              Threshold: <strong>&gt; {formatUsdMinor(al.threshold_minor)}</strong>
                            </span>
                            <span>
                              Invoices:{' '}
                              <strong>
                                {al.invoice_numbers && al.invoice_numbers.length > 0
                                  ? al.invoice_numbers.join(', ')
                                  : `${al.discrepancy_count ?? al.audit_ids?.length ?? 0} audit(s)`}
                              </strong>
                            </span>
                          </div>
                        ) : (
                          <div className="vw-inline-kv">
                            <span>
                              Observed: <strong>{al.observed_kg} kg</strong>
                            </span>
                            <span>
                              Limit: <strong>&gt; {al.threshold_kg} kg</strong>
                            </span>
                            <span>
                              Tickets Linked:{' '}
                              <strong>
                                {al.ticket_numbers.length > 0
                                  ? al.ticket_numbers.join(', ')
                                  : `${al.ticket_ids.length} ticket(s)`}
                              </strong>
                            </span>
                          </div>
                        )}

                        <div className="vw-row-between" style={{ marginTop: 2 }}>
                          <div className="vw-row" style={{ gap: 8 }}>
                            {isDiscrepancy ? (
                              <button
                                type="button"
                                className="vw-btn vw-btn-xs vw-btn-primary"
                                data-testid={`watchdog-alert-view-case-${al.id}`}
                                onClick={() =>
                                  onViewCase?.({
                                    siteId: al.site_id,
                                    auditId: al.audit_ids?.[0] ?? null,
                                  })
                                }
                              >
                                <FileSearch size={12} aria-hidden="true" />
                                View Cases
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="vw-btn vw-btn-xs vw-btn-primary"
                                data-testid={`watchdog-alert-view-weights-${al.id}`}
                                onClick={() =>
                                  onViewWeights({
                                    siteId: al.site_id,
                                    civilDate: al.civil_date,
                                    ticketIds: al.ticket_ids,
                                  })
                                }
                              >
                                <Scale size={12} aria-hidden="true" />
                                View Weights
                              </button>
                            )}

                            {isOpen && (
                              <button
                                type="button"
                                className="vw-btn vw-btn-xs vw-btn-secondary"
                                disabled={busyId === al.id}
                                data-testid={`watchdog-alert-ack-${al.id}`}
                                onClick={() => void handleAcknowledgeAlert(al)}
                              >
                                <CheckCircle2 size={12} aria-hidden="true" />
                                Acknowledge
                              </button>
                            )}
                          </div>
                          <span className="muted" style={{ fontSize: 11 }}>
                            Checked {new Date(al.last_evaluated_at).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Watchdog Rules Flat List */}
            <section className="vw-card" data-testid="watchdog-rules-section">
              <div className="vw-card-header">
                <div className="vw-row">
                  <ShieldAlert size={16} aria-hidden="true" />
                  <h2 className="vw-card-title">Configured Watchdogs ({rules.length})</h2>
                </div>
              </div>

              {rules.length === 0 ? (
                <div className="vw-empty-flat">
                  No watchdogs configured yet. Click &ldquo;New Watchdog&rdquo; or ask VeriWaste LIVE.
                </div>
              ) : (
                <div className="vw-flat-list">
                  {rules.map((rule) => {
                    const evalBadge = getRuleEvalBadge(rule);
                    const pendingForRule = openAlerts.find((a) => a.rule_id === rule.id) ?? null;
                    const targetDate =
                      rule.last_evaluated_date ?? new Date().toISOString().slice(0, 10);
                    const isDiscrepancy = rule.metric === 'invoice_discrepancy';

                    return (
                      <div
                        key={rule.id}
                        className="vw-flat-row"
                        data-testid={`watchdog-rule-card-${rule.id}`}
                      >
                        <div className="vw-row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <div>
                            <strong>{rule.name}</strong>
                            <div className="muted">
                              {rule.site_name} ·{' '}
                              {isDiscrepancy ? 'Invoice Discrepancy' : 'Daily Weight'} ·{' '}
                              Trigger: Real-time + Daily
                            </div>
                          </div>
                          <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                            <span
                              className={rule.status === 'active' ? 'badge-success' : 'badge-warn'}
                              data-testid={`watchdog-rule-status-${rule.id}`}
                            >
                              Rule: {rule.status === 'active' ? 'Active' : 'Paused'}
                            </span>
                            <span
                              className={evalBadge.className}
                              data-testid={`watchdog-eval-status-${rule.id}`}
                            >
                              {evalBadge.label}
                            </span>
                          </div>
                        </div>

                        {isDiscrepancy ? (
                          <div className="vw-inline-kv">
                            <span>
                              Condition:{' '}
                              <strong>&gt; {formatUsdMinor(rule.threshold_minor)}</strong>
                            </span>
                            <span>
                              Observed:{' '}
                              <strong>
                                {rule.has_observed_data
                                  ? `${formatUsdMinor(rule.last_observed_minor)} (${
                                      rule.last_discrepancy_count ?? 0
                                    } audit(s))`
                                  : 'No invoice audits yet'}
                              </strong>
                            </span>
                          </div>
                        ) : (
                          <div className="vw-inline-kv">
                            <span>
                              Limit: <strong>{rule.threshold_kg} kg</strong>
                            </span>
                            <span>
                              Observed:{' '}
                              <strong>
                                {rule.has_observed_data && rule.last_observed_kg !== null
                                  ? `${rule.last_observed_kg} kg`
                                  : 'No measured weights today'}
                              </strong>
                            </span>
                          </div>
                        )}

                        {pendingForRule && (
                          <div
                            className="vw-alert-warn"
                            style={{ fontSize: 12 }}
                            data-testid={`watchdog-rule-pending-alert-${rule.id}`}
                          >
                            {isDiscrepancy
                              ? `Pending Alert (${pendingForRule.civil_date}): ${formatUsdMinor(
                                  pendingForRule.observed_minor
                                )} discrepancy across ${pendingForRule.discrepancy_count ?? 0} audit(s)`
                              : `Pending Alert (${pendingForRule.civil_date}): ${pendingForRule.observed_kg} kg measured vs ${pendingForRule.threshold_kg} kg limit`}
                          </div>
                        )}

                        <div className="vw-row-between" style={{ marginTop: 2, flexWrap: 'wrap', gap: 8 }}>
                          <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                            {isDiscrepancy ? (
                              <button
                                type="button"
                                className="vw-btn vw-btn-xs vw-btn-primary"
                                data-testid={`watchdog-view-case-${rule.id}`}
                                onClick={() =>
                                  onViewCase?.({
                                    siteId: rule.site_id,
                                    auditId: rule.last_audit_ids?.[0] ?? null,
                                  })
                                }
                              >
                                <FileSearch size={12} aria-hidden="true" />
                                View Cases
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="vw-btn vw-btn-xs vw-btn-primary"
                                data-testid={`watchdog-view-weights-${rule.id}`}
                                onClick={() =>
                                  onViewWeights({
                                    siteId: rule.site_id,
                                    civilDate: targetDate,
                                    ticketIds: rule.last_ticket_ids,
                                  })
                                }
                              >
                                <Scale size={12} aria-hidden="true" />
                                View Weights
                              </button>
                            )}

                            <button
                              type="button"
                              className="vw-btn vw-btn-xs vw-btn-secondary"
                              disabled={busyId === rule.id}
                              data-testid={`watchdog-verify-btn-${rule.id}`}
                              onClick={() => void handleRunVerifyCheck(rule)}
                            >
                              <ShieldCheck size={12} aria-hidden="true" />
                              {busyId === rule.id ? 'Checking…' : 'Verify Now'}
                            </button>

                            <button
                              type="button"
                              className="vw-btn vw-btn-xs vw-btn-ghost"
                              disabled={busyId === rule.id}
                              data-testid={`watchdog-toggle-btn-${rule.id}`}
                              onClick={() => void handleToggleRule(rule)}
                            >
                              {rule.status === 'active' ? (
                                <>
                                  <Pause size={12} aria-hidden="true" />
                                  Pause
                                </>
                              ) : (
                                <>
                                  <Play size={12} aria-hidden="true" />
                                  Reactivate
                                </>
                              )}
                            </button>
                          </div>

                          <details className="vw-disclosure">
                            <summary>Rule details</summary>
                            <div className="vw-disclosure-body muted">
                              ID: <code>{rule.id.slice(0, 8)}</code> · Schedule: Real-time + Daily ·
                              Verified:{' '}
                              {rule.last_evaluated_at
                                ? new Date(rule.last_evaluated_at).toLocaleString()
                                : 'Pending'}
                            </div>
                          </details>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

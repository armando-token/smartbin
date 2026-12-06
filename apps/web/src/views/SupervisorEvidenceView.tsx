import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, Home, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  canEditRsco,
  type AuthMeResponse,
  type BinPhotoEvidence,
  type Site,
} from '@veriwaste/contracts';
import { apiClient, ApiClientError, type ExtendedRscoSummary, type GamificationAwardDto } from '../api/client';
import type { AiStripStatus } from '../components/AiStatusStrip';
import { DocumentLightbox } from '../components/DocumentLightbox';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';
import { getMaterialLabel, TRANSLATIONS, type Locale } from '../i18n/translations';
import { formatDateTimeShort } from '../utils/format';

interface SupervisorEvidenceViewProps {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  selectedSiteId: string;
  onSelectSiteId?: (siteId: string) => void;
  refreshNonce?: number;
  initialSummary?: ExtendedRscoSummary | null;
  onOpenTasksCountChange?: (count: number) => void;
  onActionClosed?: (award?: GamificationAwardDto | null) => void;
  onGoBack?: () => void;
  onGoHome?: () => void;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

export function SupervisorEvidenceView({
  session,
  locale,
  sites,
  selectedSiteId,
  refreshNonce = 0,
  initialSummary = null,
  onOpenTasksCountChange,
  onActionClosed,
  onGoBack,
  onGoHome,
  onAiStatus,
}: SupervisorEvidenceViewProps) {
  const t = TRANSLATIONS[locale];
  const allowCloseAction = canEditRsco(session.role);

  const selectedSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null,
    [sites, selectedSiteId]
  );

  const [summary, setSummary] = useState<ExtendedRscoSummary | null>(initialSummary);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [openingObjectId, setOpeningObjectId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{
    open: boolean;
    title: string;
    url: string | null;
    mimeType?: string;
  }>({ open: false, title: '', url: null });

  const [closureDrafts, setClosureDrafts] = useState<
    Record<string, { followup_photo_id: string; closure_notes: string; busy: boolean }>
  >({});

  const refreshSiteEvidence = useCallback(async () => {
    if (!selectedSite) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.getRscoSiteSummary(selectedSite.id);
      setSummary(res);
      const openCount = res.corrective_actions.filter((ca) => ca.status === 'open').length;
      onOpenTasksCountChange?.(openCount);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to load site evidence'
      );
    } finally {
      setLoading(false);
    }
  }, [selectedSite?.id, onOpenTasksCountChange]);

  useEffect(() => {
    if (!initialSummary) {
      void refreshSiteEvidence();
    }
  }, [refreshSiteEvidence, refreshNonce]);

  const evidenceList = useMemo<BinPhotoEvidence[]>(() => {
    const items = summary?.evidence ?? [];
    return [...items].sort((a, b) =>
      String(b.captured_at_utc).localeCompare(String(a.captured_at_utc))
    );
  }, [summary?.evidence]);

  const correctiveActions = useMemo(
    () => summary?.corrective_actions ?? [],
    [summary?.corrective_actions]
  );

  const confirmedCount = useMemo(
    () => evidenceList.filter((ev) => ev.confirmation_status === 'confirmed').length,
    [evidenceList]
  );
  const openActionsCount = useMemo(
    () => correctiveActions.filter((ca) => ca.status === 'open').length,
    [correctiveActions]
  );
  const verifiedClosuresCount = useMemo(
    () => correctiveActions.filter((ca) => ca.status === 'verified' || ca.status === 'completed').length,
    [correctiveActions]
  );

  async function handleViewPhoto(ev: BinPhotoEvidence) {
    setOpeningObjectId(ev.object_id);
    setError(null);
    try {
      const signedUrl = await apiClient.getObjectSignedUrl(ev.object_id);
      setLightbox({
        open: true,
        title: `${ev.bin_id} · ${ev.stream} · ${ev.phase}`,
        url: signedUrl,
        mimeType: 'image/jpeg',
      });
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : 'Unable to open private evidence photo'
      );
    } finally {
      setOpeningObjectId(null);
    }
  }

  async function handleCloseCorrectiveAction(actionId: string) {
    const draft = closureDrafts[actionId] ?? { followup_photo_id: '', closure_notes: '', busy: false };
    if (!draft.followup_photo_id) {
      setError('Select a confirmed same-site follow-up photo before closing the corrective action.');
      return;
    }
    if (!draft.closure_notes.trim()) {
      setError('Enter closure notes before closing the corrective action.');
      return;
    }
    setError(null);
    setNotice(null);
    setClosureDrafts((prev) => ({
      ...prev,
      [actionId]: { ...draft, busy: true },
    }));
    try {
      const updated = (await apiClient.closeCorrectiveAction(actionId, {
        followup_photo_id: draft.followup_photo_id,
        closure_notes: draft.closure_notes.trim(),
        verify: true,
      })) as Awaited<ReturnType<typeof apiClient.closeCorrectiveAction>> & {
        gamification_award?: GamificationAwardDto | null;
      };
      setNotice(
        `Corrective action ${updated.id.slice(0, 8)} marked ${updated.status}${
          updated.followup_photo_id ? ` (follow-up ${updated.followup_photo_id.slice(0, 8)})` : ''
        }.`
      );
      onAiStatus?.({
        state: 'idle',
        stepLabel: 'ACTION VERIFIED',
        message: `Corrective action ${updated.id.slice(0, 8)} closed (${updated.status}).`,
      });
      onActionClosed?.(updated.gamification_award ?? null);
      await refreshSiteEvidence();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Failed to close corrective action'
      );
    } finally {
      setClosureDrafts((prev) => ({
        ...prev,
        [actionId]: { ...draft, busy: false },
      }));
    }
  }

  return (
    <div className="vw-stage" data-testid="supervisor-evidence-view">
      <div className="vw-stage-scroll">
        <div className="sb-editorial-wrap">
          <div className="vw-page-intro">
            <div>
              <h2 className="vw-page-intro-title">{t.supervisorReviewTitle}</h2>
              <div className="vw-page-intro-sub">
                {selectedSite
                  ? `${selectedSite.name} · ${selectedSite.city}, ${selectedSite.state}`
                  : 'Authorized site evidence & corrective actions'}
              </div>
            </div>
            <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {onGoBack && (
                <button
                  type="button"
                  className="vw-btn vw-btn-secondary vw-btn-sm"
                  data-testid="supervisor-back-btn"
                  onClick={onGoBack}
                >
                  <ArrowLeft size={13} aria-hidden="true" />
                  Back
                </button>
              )}
              {onGoHome && (
                <button
                  type="button"
                  className="vw-btn vw-btn-ghost vw-btn-sm"
                  data-testid="supervisor-home-btn"
                  onClick={onGoHome}
                >
                  <Home size={13} aria-hidden="true" />
                  Main Menu
                </button>
              )}
              <button
                type="button"
                className="vw-btn vw-btn-ghost vw-btn-sm"
                disabled={loading}
                data-testid="supervisor-refresh-btn"
                onClick={() => void refreshSiteEvidence()}
              >
                <RefreshCw size={13} aria-hidden="true" />
                {loading ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          </div>

          {evidenceList.length === 0 && correctiveActions.length === 0 ? (
            <div
              className="vw-card"
              style={{
                padding: '12px 16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                background: 'var(--surface-sunken)',
              }}
              data-testid="supervisor-all-clear-banner"
            >
              <div className="vw-row" style={{ gap: 8 }}>
                <CheckCircle2 size={16} color="var(--green)" aria-hidden="true" />
                <span style={{ fontSize: 13.5, fontWeight: 550 }}>
                  All clear — no observations or open actions for {selectedSite?.name ?? 'this site'}
                </span>
              </div>
              <span className="badge-success">0 open</span>
            </div>
          ) : (
            <div className="vw-metric-strip tabular-nums" data-testid="supervisor-metrics-strip">
              <div className="vw-metric-cell">
                <div className="vw-metric-label">Observations</div>
                <div className="vw-metric-val">{evidenceList.length}</div>
              </div>
              <div className="vw-metric-cell">
                <div className="vw-metric-label">Confirmed</div>
                <div className="vw-metric-val">{confirmedCount}</div>
              </div>
              <div className="vw-metric-cell">
                <div className="vw-metric-label">Open Actions</div>
                <div className="vw-metric-val">{openActionsCount}</div>
              </div>
              <div className="vw-metric-cell">
                <div className="vw-metric-label">Verified Closures</div>
                <div className="vw-metric-val">{verifiedClosuresCount}</div>
              </div>
            </div>
          )}

          {error && (
            <div className="vw-alert-danger" data-testid="supervisor-error-banner">
              {error}
            </div>
          )}
          {notice && (
            <div className="vw-alert-success" data-testid="supervisor-notice-banner">
              {notice}
            </div>
          )}

          {/* Evidence History */}
          <section className="vw-card" data-testid="supervisor-evidence-list">
            <div className="vw-card-header">
              <h2 className="vw-card-title">Site Evidence History</h2>
              <span className="muted" style={{ fontSize: 12 }}>
                {selectedSite?.name ?? '—'}
              </span>
            </div>

            {evidenceList.length === 0 ? (
              <div className="vw-empty-flat" data-testid="supervisor-evidence-empty">
                No bin photo observations recorded for this site yet.
              </div>
            ) : (
              <div className="vw-flat-list">
                {evidenceList.map((ev) => {
                  const labels =
                    (ev.confirmed_labels && ev.confirmed_labels.length > 0
                      ? ev.confirmed_labels
                      : ev.proposed_labels) ?? [];
                  return (
                    <div
                      key={ev.id}
                      className="vw-flat-row"
                      data-testid={`evidence-row-${ev.id}`}
                    >
                      <div className="vw-list-top">
                        <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <span className="vw-list-title">
                            {ev.bin_id} · {ev.stream}
                          </span>
                          <span className="badge-info">{ev.phase}</span>
                          <span
                            className={
                              ev.confirmation_status === 'confirmed'
                                ? 'badge-success'
                                : ev.confirmation_status === 'abstained'
                                ? 'badge-warn'
                                : 'badge-info'
                            }
                          >
                            {ev.confirmation_status}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="vw-btn vw-btn-xs vw-btn-secondary"
                          disabled={openingObjectId === ev.object_id}
                          data-testid={`view-photo-btn-${ev.id}`}
                          onClick={() => void handleViewPhoto(ev)}
                        >
                          <Eye size={12} aria-hidden="true" />
                          {openingObjectId === ev.object_id ? 'Opening…' : 'View Photo'}
                        </button>
                      </div>

                      <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap', fontSize: 12 }}>
                        <span className="muted">
                          {formatDateTimeShort(ev.captured_at_utc)}
                        </span>
                        {ev.fill_band && <span className="muted">Fill: {ev.fill_band}</span>}
                        <span className="muted">Quality: {ev.quality_status}</span>
                      </div>

                      {labels.length > 0 && (
                        <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {labels.map((lbl, idx) => (
                            <span
                              key={`${lbl.material_code}-${idx}`}
                              className={
                                lbl.category === 'contaminant' || lbl.category === 'prohibited'
                                  ? 'badge-danger'
                                  : 'badge-info'
                              }
                            >
                              {getMaterialLabel(lbl.material_code, locale)} ({lbl.material_code})
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Corrective Actions & Follow-Up Verification */}
          <section className="vw-card" data-testid="supervisor-actions-list">
            <div className="vw-card-header">
              <div className="vw-row" style={{ gap: 6 }}>
                <ShieldAlert size={16} aria-hidden="true" />
                <h2 className="vw-card-title">Corrective Actions &amp; Follow-Up</h2>
              </div>
              {!allowCloseAction && (
                <span className="badge-info" data-testid="supervisor-actions-readonly-badge">
                  Read-only ({session.role})
                </span>
              )}
            </div>

            {correctiveActions.length === 0 ? (
              <div className="vw-empty-flat" data-testid="supervisor-actions-empty">
                No corrective actions recorded for this site.
              </div>
            ) : (
              <div className="vw-flat-list">
                {correctiveActions.map((ca) => {
                  const eligibleFollowUps = evidenceList.filter(
                    (ev) =>
                      ev.site_id === ca.site_id &&
                      ev.confirmation_status === 'confirmed' &&
                      ev.quality_status === 'ok' &&
                      ev.id !== ca.source_evidence_id
                  );
                  const draft = closureDrafts[ca.id] ?? {
                    followup_photo_id: '',
                    closure_notes: '',
                    busy: false,
                  };
                  return (
                    <div
                      key={ca.id}
                      className="vw-flat-row"
                      data-testid={`corrective-action-row-${ca.id}`}
                    >
                      <div className="vw-list-top">
                        <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          <span className="vw-list-title">
                            {ca.stream} · {ca.issue_type}
                          </span>
                          <span
                            className={
                              ca.status === 'verified' || ca.status === 'completed'
                                ? 'badge-success'
                                : 'badge-warn'
                            }
                          >
                            {ca.status}
                          </span>
                        </div>
                        <span className="muted mono" style={{ fontSize: 11.5 }}>
                          {ca.material_code}
                        </span>
                      </div>

                      <div style={{ fontSize: 13 }}>{ca.instruction}</div>

                      {ca.followup_photo_id && (
                        <div className="vw-row" style={{ gap: 6, fontSize: 12 }}>
                          <CheckCircle2 size={14} aria-hidden="true" style={{ color: 'var(--green)' }} />
                          <span>
                            Verified follow-up photo:{' '}
                            <code className="mono">{ca.followup_photo_id.slice(0, 8)}</code>
                            {ca.closure_notes ? ` — ${ca.closure_notes}` : ''}
                          </span>
                        </div>
                      )}

                      {ca.status === 'open' && allowCloseAction && (
                        <div className="vw-grid-3" style={{ marginTop: 6, alignItems: 'end' }}>
                          <label className="vw-field">
                            <span>Follow-Up Photo (same site)</span>
                            <select
                              className="vw-select"
                              data-testid={`followup-select-${ca.id}`}
                              value={draft.followup_photo_id}
                              onChange={(e) =>
                                setClosureDrafts((prev) => ({
                                  ...prev,
                                  [ca.id]: { ...draft, followup_photo_id: e.target.value },
                                }))
                              }
                            >
                              <option value="">Select confirmed same-site photo…</option>
                              {eligibleFollowUps.map((ev) => (
                                <option key={ev.id} value={ev.id}>
                                  {ev.bin_id} · {ev.stream} ({ev.id.slice(0, 8)})
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="vw-field">
                            <span>Closure Notes</span>
                            <input
                              type="text"
                              className="vw-input"
                              data-testid={`closure-notes-${ca.id}`}
                              value={draft.closure_notes}
                              onChange={(e) =>
                                setClosureDrafts((prev) => ({
                                  ...prev,
                                  [ca.id]: { ...draft, closure_notes: e.target.value },
                                }))
                              }
                              placeholder="Contamination removed & bin verified"
                            />
                          </label>

                          <button
                            type="button"
                            className="vw-btn vw-btn-primary vw-btn-sm"
                            disabled={draft.busy}
                            data-testid={`close-action-btn-${ca.id}`}
                            onClick={() => void handleCloseCorrectiveAction(ca.id)}
                          >
                            {draft.busy ? 'Closing…' : 'Close & Verify'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      <DocumentLightbox
        open={lightbox.open}
        title={lightbox.title}
        url={lightbox.url}
        mimeType={lightbox.mimeType}
        locale={locale}
        onClose={() => setLightbox((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
}

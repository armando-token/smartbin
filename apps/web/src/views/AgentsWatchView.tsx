import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Activity, ArrowLeft, Cpu, Mail, PhoneCall, RefreshCw, RotateCcw } from 'lucide-react';
import {
  canManageFactory,
  canReplayTraces,
  canViewTraces,
  type AgentTraceLog,
  type AuditListItem,
  type AuthMeResponse,
  type FactoryTemplateVersionDto,
  type ReplayTraceResponse,
  type Site,
  type TraceTreeResponse,
} from '@veriwaste/contracts';
import type { ShellActionEvent } from '../App';
import {
  apiClient,
  ApiClientError,
  type MailboxMessageDto,
  type VoiceCallEventDto,
} from '../api/client';
import type { AiStripStatus } from '../components/AiStatusStrip';
import { ProofBadges } from '../components/ProofBadges';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';
import { VisualStateBadge } from '../components/VisualStateBadge';
import { TRANSLATIONS, type Locale } from '../i18n/translations';
import { formatDateTimeShort, formatUsdMinor, formatUsdNumber } from '../utils/format';

interface AgentsWatchViewProps {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  selectedTraceId: string | null;
  initialTraces?: AgentTraceLog[];
  navigationRequest?: { tab: AgentsTab; nonce: number } | null;
  onSelectTraceId: (traceId: string | null) => void;
  returnAuditId?: string | null;
  onReturnToCase?: () => void;
  onBackToMore?: () => void;
  shellAction?: ShellActionEvent;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

interface SpanNode {
  span: AgentTraceLog;
  depth: number;
}

type AgentsTab = 'traces' | 'factory' | 'sandbox';

function buildSpanTree(spans: readonly AgentTraceLog[]): SpanNode[] {
  const byParent = new Map<string | null, AgentTraceLog[]>();
  const spanIds = new Set(spans.map((s) => s.span_id));

  for (const s of spans) {
    const parentKey = s.parent_span_id && spanIds.has(s.parent_span_id) ? s.parent_span_id : null;
    const list = byParent.get(parentKey) ?? [];
    list.push(s);
    byParent.set(parentKey, list);
  }

  for (const list of byParent.values()) {
    list.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  const ordered: SpanNode[] = [];
  const visit = (parentId: string | null, depth: number) => {
    const children = byParent.get(parentId) ?? [];
    for (const child of children) {
      ordered.push({ span: child, depth });
      visit(child.span_id, depth + 1);
    }
  };
  visit(null, 0);
  return ordered;
}

export function AgentsWatchView({
  session,
  locale,
  sites,
  selectedTraceId,
  initialTraces = [],
  navigationRequest = null,
  onSelectTraceId,
  returnAuditId = null,
  onReturnToCase,
  onBackToMore,
  shellAction,
  onAiStatus,
}: AgentsWatchViewProps) {
  const t = TRANSLATIONS[locale];
  const allowTraces = canViewTraces(session.role);
  const allowReplay = canReplayTraces(session.role);
  const allowFactory = canManageFactory(session.role);

  const [activeTab, setActiveTab] = useState<AgentsTab>('traces');
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>('list');
  const factoryScrollRef = useRef<HTMLDivElement | null>(null);
  const sandboxScrollRef = useRef<HTMLDivElement | null>(null);

  function selectAgentsTab(tab: AgentsTab) {
    setActiveTab(tab);
    if (tab === 'factory' && factoryScrollRef.current && typeof factoryScrollRef.current.scrollTo === 'function') {
      factoryScrollRef.current.scrollTo({ top: 0, behavior: 'auto' });
    } else if (tab === 'sandbox' && sandboxScrollRef.current && typeof sandboxScrollRef.current.scrollTo === 'function') {
      sandboxScrollRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  // Filters
  const [siteFilter, setSiteFilter] = useState('');
  const [runIdFilter, setRunIdFilter] = useState('');
  const [decisionFilter, setDecisionFilter] = useState('ALL');
  const [replayFilter, setReplayFilter] = useState<'all' | 'live' | 'replay'>('all');

  const [traces, setTraces] = useState<AgentTraceLog[]>(initialTraces);
  const [tree, setTree] = useState<TraceTreeResponse | null>(null);
  const [replayResult, setReplayResult] = useState<ReplayTraceResponse | null>(null);
  const [templates, setTemplates] = useState<FactoryTemplateVersionDto[]>([]);
  const [mailbox, setMailbox] = useState<MailboxMessageDto[]>([]);
  const [audits, setAudits] = useState<AuditListItem[]>([]);

  const [factoryReason, setFactoryReason] = useState(
    'Verified on deterministic E01-E20 & Waste Economics Arena'
  );
  const [rollbackVersionMap, setRollbackVersionMap] = useState<Record<string, string>>({});

  const [voiceDisputeId, setVoiceDisputeId] = useState('');
  const [voiceDtmf, setVoiceDtmf] = useState('1');
  const [voiceEvents, setVoiceEvents] = useState<VoiceCallEventDto[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refreshAll() {
    if (!allowTraces) return;
    setLoading(true);
    setError(null);
    try {
      const [traceRows, tplRows, mailRows, auditRows] = await Promise.all([
        apiClient.listTraces({
          site_id: siteFilter || undefined,
          run_id: runIdFilter.trim() || undefined,
          decision: decisionFilter,
          is_replay:
            replayFilter === 'all' ? undefined : replayFilter === 'replay' ? true : false,
        }),
        apiClient.listFactoryTemplates().catch(() => [] as FactoryTemplateVersionDto[]),
        apiClient.listMailbox().catch(() => [] as MailboxMessageDto[]),
        apiClient.listAudits().catch(() => [] as AuditListItem[]),
      ]);
      setTraces(traceRows);
      setTemplates(tplRows);
      setMailbox(mailRows);
      setAudits(auditRows);
      if (!selectedTraceId && traceRows[0]) {
        onSelectTraceId(traceRows[0].trace_id);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Failed to load traces'
      );
    } finally {
      setLoading(false);
    }
  }

  async function loadTraceTree(traceId: string) {
    try {
      const res = await apiClient.getTraceTree(traceId);
      setTree(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Failed to load trace tree'
      );
    }
  }

  useEffect(() => {
    void refreshAll();
  }, [session.org.id, session.role, siteFilter, decisionFilter, replayFilter]);

  useEffect(() => {
    if (navigationRequest && navigationRequest.nonce > 0) {
      selectAgentsTab(navigationRequest.tab);
    }
  }, [navigationRequest?.nonce, navigationRequest?.tab]);

  useEffect(() => {
    setReplayResult(null);
    if (allowTraces && selectedTraceId) {
      void loadTraceTree(selectedTraceId);
    } else {
      setTree(null);
    }
  }, [allowTraces, selectedTraceId]);

  useEffect(() => {
    if (!shellAction || shellAction.nonce === 0) return;
    if (shellAction.kind === 'secondary') {
      void refreshAll();
    } else if (shellAction.kind === 'primary' && tree && allowReplay) {
      void handleReplayTrace(tree.trace_id);
    }
  }, [shellAction?.nonce, shellAction?.kind]);

  const orderedTree = useMemo(() => (tree ? buildSpanTree(tree.spans) : []), [tree]);

  const traceSummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        trace_id: string;
        run_id: string | null;
        site_id: string | null;
        site_name: string;
        agent_name: string;
        reason_code: string | null;
        primary_decision: string;
        span_count: number;
        total_latency_ms: number;
        decisions: Set<string>;
        is_replay: boolean;
        created_at: string;
      }
    >();
    for (const row of traces) {
      const siteLabel =
        sites.find((s) => s.id === row.site_id)?.name ??
        (locale === 'es' ? 'Organización' : 'Org-wide');
      const existing = map.get(row.trace_id);
      if (!existing) {
        map.set(row.trace_id, {
          trace_id: row.trace_id,
          run_id: row.run_id,
          site_id: row.site_id,
          site_name: siteLabel,
          agent_name: row.agent_name,
          reason_code: row.reason_code ?? null,
          primary_decision: row.decision,
          span_count: 1,
          total_latency_ms: row.latency_ms,
          decisions: new Set([row.decision]),
          is_replay: row.is_replay,
          created_at: row.created_at,
        });
      } else {
        existing.span_count += 1;
        existing.total_latency_ms += row.latency_ms;
        existing.decisions.add(row.decision);
        if (!existing.reason_code && row.reason_code) existing.reason_code = row.reason_code;
        if (row.is_replay) existing.is_replay = true;
      }
    }
    return Array.from(map.values());
  }, [traces, sites, locale]);

  async function handleReplayTrace(traceId: string) {
    setError(null);
    setNotice(null);
    onAiStatus?.({
      state: 'thinking',
      message: `Replaying trace ${traceId.slice(0, 8)} deterministically…`,
      stepLabel: 'REPLAYING',
    });
    try {
      const res = await apiClient.replayTrace(traceId);
      setReplayResult(res);
      const msg = `Deterministic replay completed: run=${res.replay_run_id.slice(
        0,
        8
      )}, parity_verified=${String(res.parity_verified)}.`;
      setNotice(msg);
      onAiStatus?.(
        { state: 'idle', message: msg, stepLabel: res.parity_verified ? 'PARITY OK' : 'MISMATCH' },
        [{ label: `Trace ${traceId.slice(0, 8)}`, view: 'more', subView: 'ai-oversight', traceId }]
      );
      await refreshAll();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Replay failed'
      );
    }
  }

  async function handlePromoteTemplate(
    tpl: FactoryTemplateVersionDto,
    targetStatus: FactoryTemplateVersionDto['status']
  ) {
    setError(null);
    setNotice(null);
    try {
      const updated = await apiClient.promoteFactoryTemplate(
        tpl.template_name,
        tpl.version,
        targetStatus,
        factoryReason
      );
      setNotice(`Promoted ${updated.template_name}@${updated.version} -> ${updated.status}.`);
      await refreshAll();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Promotion failed'
      );
    }
  }

  async function handleRollbackTemplate(tpl: FactoryTemplateVersionDto) {
    const targetVer = rollbackVersionMap[`${tpl.template_name}:${tpl.version}`] ?? '';
    if (!targetVer.trim()) {
      setError('Specify target_version for rollback.');
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const updated = await apiClient.rollbackFactoryTemplate(
        tpl.template_name,
        tpl.version,
        targetVer.trim(),
        factoryReason
      );
      setNotice(`Rolled back ${updated.template_name} to ${targetVer} (status: ${updated.status}).`);
      await refreshAll();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Rollback failed'
      );
    }
  }

  async function handleVoiceSimulate(
    action: 'initiate' | 'press_1' | 'transfer' | 'end' | 'no_answer'
  ) {
    if (!voiceDisputeId.trim()) {
      setError('Enter or select a dispute_id (UUID) for Voice Simulator.');
      return;
    }
    setError(null);
    try {
      const ev = await apiClient.simulateVoiceCall({
        dispute_id: voiceDisputeId.trim(),
        action,
        ...(action === 'press_1' ? { dtmf_digit: voiceDtmf || '1' } : {}),
      });
      setVoiceEvents((prev) => [ev, ...prev]);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Voice simulation failed'
      );
    }
  }

  if (!allowTraces) {
    return (
      <div className="vw-stage-scroll">
        <div className="vw-page-container">
          <div className="vw-card">
            <div className="vw-card-header">
              <div>
                <h2 className="vw-card-title">{t.view4Title}</h2>
                <div className="muted">{t.view4Subtitle}</div>
              </div>
              <VisualStateBadge state="blocked_by_evidence" locale={locale} />
            </div>
            <div className="vw-alert-warn">{t.roleRestrictedNotice}</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="vw-stage">
      {(onBackToMore || (returnAuditId && onReturnToCase)) && (
        <div className="vw-subview-bar">
          <div className="vw-row">
            {returnAuditId && onReturnToCase && (
              <button
                type="button"
                className="vw-btn vw-btn-primary vw-btn-xs"
                data-testid="back-to-case-btn"
                onClick={onReturnToCase}
              >
                <ArrowLeft size={13} aria-hidden="true" />
                {locale === 'es' ? 'Volver al caso' : 'Back to Case'}
              </button>
            )}
            {onBackToMore && (
              <button
                type="button"
                className="vw-btn vw-btn-xs"
                data-testid="ai-back-to-more-btn"
                onClick={onBackToMore}
              >
                <ArrowLeft size={13} aria-hidden="true" />
                {locale === 'es' ? 'Más' : 'More'}
              </button>
            )}
          </div>
          <span className="vw-pane-title">
            {locale === 'es' ? 'Supervisión de IA' : 'AI Oversight'}
          </span>
          <span />
        </div>
      )}

      <div className="vw-seg-wrap">
        <div className="vw-seg-bar" role="tablist" aria-label={t.view4Title}>
          <button
            type="button"
            className={`vw-seg-btn ${activeTab === 'traces' ? 'active' : ''}`}
            onClick={() => selectAgentsTab('traces')}
          >
            <Activity size={13} aria-hidden="true" />
            {locale === 'es' ? 'Trazas y Replay' : 'Traces & Replay'} ({traceSummaries.length})
          </button>
          <button
            type="button"
            className={`vw-seg-btn ${activeTab === 'factory' ? 'active' : ''}`}
            onClick={() => selectAgentsTab('factory')}
          >
            <Cpu size={13} aria-hidden="true" />
            {locale === 'es' ? 'Plantillas Factory' : 'Factory'} ({templates.length})
          </button>
          <button
            type="button"
            className={`vw-seg-btn ${activeTab === 'sandbox' ? 'active' : ''}`}
            onClick={() => selectAgentsTab('sandbox')}
          >
            <Mail size={13} aria-hidden="true" />
            {locale === 'es' ? 'Canales Sandbox' : 'Sandbox Channels'} ({mailbox.length})
          </button>
        </div>

        <button
          type="button"
          className="vw-btn vw-btn-sm"
          onClick={() => void refreshAll()}
          disabled={loading}
        >
          <RefreshCw size={13} aria-hidden="true" />
          {loading ? 'Loading…' : locale === 'es' ? 'Actualizar' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div style={{ padding: '8px 12px 0' }}>
          <div className="vw-alert-danger">{error}</div>
        </div>
      )}
      {notice && (
        <div style={{ padding: '8px 12px 0' }}>
          <div className="vw-alert-success">{notice}</div>
        </div>
      )}

      {/* TAB 1: MASTER-DETAIL TRACE TREE */}
      <div className="vw-split" hidden={activeTab !== 'traces'}>
        <section className={`vw-pane-sidebar ${mobilePane !== 'list' ? 'vw-mobile-hidden' : ''}`}>
          <div className="vw-pane-head">
            <div className="vw-pane-title">Filtered Agent Traces</div>
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-mobile-only"
              onClick={() => setMobilePane('detail')}
            >
              Span Tree →
            </button>
          </div>

          <div className="vw-pane-scroll">
            <details className="catalog-advanced-details">
              <summary>{locale === 'es' ? 'Filtros de Trazas' : 'Trace Filters'}</summary>
              <form
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  void refreshAll();
                }}
                className="vw-stack"
                style={{ marginTop: 8 }}
              >
                <label className="vw-field">
                  <span>Site</span>
                  <select className="vw-select" value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)}>
                    <option value="">All Sites</option>
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="vw-grid-2">
                  <label className="vw-field">
                    <span>Decision</span>
                    <select
                      className="vw-select"
                      value={decisionFilter}
                      onChange={(e) => setDecisionFilter(e.target.value)}
                    >
                      <option value="ALL">ALL</option>
                      <option value="PASS">PASS</option>
                      <option value="BLOCK">BLOCK</option>
                      <option value="REVIEW">REVIEW</option>
                      <option value="ABSTAIN">ABSTAIN</option>
                      <option value="COMPLETE">COMPLETE</option>
                      <option value="ERROR">ERROR</option>
                    </select>
                  </label>
                  <label className="vw-field">
                    <span>Mode</span>
                    <select
                      className="vw-select"
                      value={replayFilter}
                      onChange={(e) => setReplayFilter(e.target.value as 'all' | 'live' | 'replay')}
                    >
                      <option value="all">All</option>
                      <option value="live">Live Only</option>
                      <option value="replay">Replay Only</option>
                    </select>
                  </label>
                </div>
                <div className="vw-row">
                  <input
                    type="text"
                    className="vw-input"
                    style={{ flex: 1 }}
                    value={runIdFilter}
                    onChange={(e) => setRunIdFilter(e.target.value)}
                    placeholder="Filter by run_id (UUID)…"
                  />
                  <button type="submit" className="vw-btn vw-btn-secondary vw-btn-sm">
                    Filter
                  </button>
                </div>
              </form>
            </details>

            {traceSummaries.length === 0 ? (
              <div className="vw-empty-flat">No scrubbed trace logs match these filters.</div>
            ) : (
              <div className="vw-flat-list">
                {traceSummaries.map((tr) => (
                  <button
                    key={tr.trace_id}
                    type="button"
                    className={`vw-flat-row is-clickable ${tr.trace_id === selectedTraceId ? 'selected' : ''}`}
                    onClick={() => {
                      onSelectTraceId(tr.trace_id);
                      setMobilePane('detail');
                    }}
                  >
                    <div className="vw-list-top">
                      <span className="vw-list-title">
                        <strong>{tr.primary_decision}</strong> · {tr.reason_code ?? tr.agent_name}
                      </span>
                      <span className={tr.is_replay ? 'badge-info' : 'badge-success'}>
                        {tr.is_replay ? 'REPLAY' : 'LIVE'}
                      </span>
                    </div>
                    <div className="vw-list-meta">
                      <span>{tr.site_name}</span>
                      <span>{formatDateTimeShort(tr.created_at)}</span>
                    </div>
                    <div className="muted mono" style={{ fontSize: 11 }}>
                      {tr.trace_id.slice(0, 12)}… · {tr.span_count} spans · {tr.total_latency_ms} ms
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className={`vw-pane ${mobilePane !== 'detail' ? 'vw-mobile-hidden' : ''}`}>
          <div className="vw-pane-head">
            <div className="vw-row">
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-mobile-only"
                onClick={() => setMobilePane('list')}
              >
                ← Traces
              </button>
              <div>
                <div className="vw-pane-title">Parent / Child Span Tree</div>
                {tree && (
                  <div className="vw-pane-sub">
                    Trace <code>{tree.trace_id.slice(0, 12)}…</code> · Cost:{' '}
                    <strong>{formatUsdNumber(tree.total_cost_usd, 6)}</strong> (
                    {tree.cost_is_estimated ? 'Estimated' : 'Known'})
                  </div>
                )}
              </div>
            </div>
            {tree && allowReplay && (
              <button
                type="button"
                className="vw-btn vw-btn-primary vw-btn-sm"
                onClick={() => void handleReplayTrace(tree.trace_id)}
              >
                <RotateCcw size={13} aria-hidden="true" />
                Deterministic Replay
              </button>
            )}
          </div>

          <div className="vw-pane-scroll">
            {replayResult && (
              <div className="vw-card-guided">
                <ProofBadges
                  items={[
                    {
                      label: replayResult.parity_verified ? 'PARITY VERIFIED' : 'PARITY MISMATCH',
                      tone: replayResult.parity_verified ? 'ok' : 'no',
                    },
                    { label: 'IS_REPLAY = TRUE', tone: 'ok' },
                    {
                      label: `EXPECTED ${formatUsdMinor(replayResult.replayed_total_expected_minor)}`,
                      tone: 'ok',
                    },
                  ]}
                />
                <div className="muted mono">Replay Run ID: {replayResult.replay_run_id}</div>
              </div>
            )}

            {orderedTree.length === 0 ? (
              <div className="vw-empty-flat">Select a trace to inspect its span tree.</div>
            ) : (
              <div className="vw-flat-list">
                {orderedTree.map(({ span, depth }) => (
                  <div
                    key={span.id}
                    className="vw-flat-row"
                    style={{ marginLeft: `${Math.min(depth, 4) * 14}px` }}
                  >
                    <div className="vw-row-between">
                      <div className="vw-row">
                        <span
                          className={
                            span.decision === 'PASS' || span.decision === 'COMPLETE'
                              ? 'badge-success'
                              : span.decision === 'BLOCK' || span.decision === 'ERROR'
                              ? 'badge-danger'
                              : 'badge-warn'
                          }
                        >
                          {span.decision}
                        </span>
                        <strong>{span.agent_name}</strong>
                        {span.tool_name && <span className="muted">→ {span.tool_name}</span>}
                        {span.is_replay && <span className="badge-info">is_replay</span>}
                      </div>
                      <span className="muted mono">{span.latency_ms} ms</span>
                    </div>

                    {span.reason_code && (
                      <div style={{ color: 'var(--red)', fontSize: 12 }}>
                        Reason: <code>{span.reason_code}</code>
                      </div>
                    )}

                    <details className="vw-disclosure">
                      <summary>Span telemetry &amp; scrubbed metadata</summary>
                      <div className="vw-disclosure-body">
                        <div className="vw-inline-kv muted" style={{ fontSize: 11.5 }}>
                          <span>
                            Prompt: <code>{span.prompt_version ?? '—'}</code>
                          </span>
                          <span>
                            Model: <code>{span.model_id ?? 'deterministic'}</code>
                          </span>
                          <span>
                            Tokens: {span.tokens_in ?? 0}/{span.tokens_cached ?? 0}/{span.tokens_out ?? 0}
                          </span>
                          <span>
                            Cost: {formatUsdNumber(span.cost_usd, 6)} (
                            {span.cost_is_estimated ? 'Est' : 'Known'})
                          </span>
                        </div>
                        {Object.keys(span.metadata_scrubbed).length > 0 && (
                          <pre className="vw-pre">
                            {JSON.stringify(span.metadata_scrubbed, null, 2)}
                          </pre>
                        )}
                      </div>
                    </details>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* TAB 2: FACTORY TEMPLATES */}
      <div className="vw-stage-scroll" hidden={activeTab !== 'factory'} ref={factoryScrollRef}>
        <div className="vw-page-container">
          <section className="vw-card">
          <div className="vw-card-header">
            <div>
              <h2 className="vw-card-title">Factory Template Versions &amp; Promotion / Rollback</h2>
              <div className="muted">
                Operational agents cannot self-modify templates; promotions require human review.
              </div>
            </div>
            {allowFactory && (
              <input
                type="text"
                className="vw-input"
                style={{ maxWidth: 320 }}
                value={factoryReason}
                onChange={(e) => setFactoryReason(e.target.value)}
                placeholder="Promotion/Rollback reason"
              />
            )}
          </div>

          <div className="vw-flat-list">
            {templates.map((tpl) => {
              const key = `${tpl.template_name}:${tpl.version}`;
              return (
                <div key={tpl.id} className="vw-flat-row">
                  <div className="vw-row-between">
                    <div>
                      <strong>{tpl.template_name}</strong>{' '}
                      <span className="muted">v{tpl.version}</span>
                    </div>
                    <span
                      className={
                        tpl.status === 'active'
                          ? 'badge-success'
                          : tpl.status === 'rolled_back'
                          ? 'badge-danger'
                          : 'badge-info'
                      }
                    >
                      {tpl.status}
                    </span>
                  </div>
                  <div className="muted mono">
                    P: {(tpl.eval_metrics.precision * 100).toFixed(1)}% · R:{' '}
                    {(tpl.eval_metrics.recall * 100).toFixed(1)}% · Cov:{' '}
                    {(tpl.eval_metrics.automation_coverage * 100).toFixed(1)}% · FB:{' '}
                    {(tpl.eval_metrics.false_block_rate * 100).toFixed(1)}% ·{' '}
                    {formatUsdNumber(tpl.eval_metrics.avg_cost_usd, 4)}
                  </div>
                  {tpl.changelog.length > 0 && (
                    <div className="muted">{tpl.changelog.join('; ')}</div>
                  )}
                  {allowFactory && (
                    <div className="vw-row">
                      {tpl.status === 'candidate' && (
                        <button
                          type="button"
                          className="vw-btn vw-btn-secondary vw-btn-xs"
                          onClick={() => void handlePromoteTemplate(tpl, 'staging')}
                        >
                          Promote → staging
                        </button>
                      )}
                      {(tpl.status === 'staging' || tpl.status === 'canary') && (
                        <button
                          type="button"
                          className="vw-btn vw-btn-primary vw-btn-xs"
                          onClick={() => void handlePromoteTemplate(tpl, 'active')}
                        >
                          Promote → active
                        </button>
                      )}
                      {tpl.status === 'active' && (
                        <>
                          <input
                            type="text"
                            className="vw-input"
                            style={{ width: 120 }}
                            placeholder="target ver"
                            value={rollbackVersionMap[key] ?? ''}
                            onChange={(e) =>
                              setRollbackVersionMap((prev) => ({
                                ...prev,
                                [key]: e.target.value,
                              }))
                            }
                          />
                          <button
                            type="button"
                            className="vw-btn vw-btn-danger vw-btn-xs"
                            onClick={() => void handleRollbackTemplate(tpl)}
                          >
                            Rollback
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {templates.length === 0 && (
              <div className="muted">No factory template versions registered yet.</div>
            )}
          </div>
          </section>
        </div>
      </div>

      {/* TAB 3: SANDBOX MAILBOX & VOICE SIMULATOR */}
      <div className="vw-stage-scroll" hidden={activeTab !== 'sandbox'} ref={sandboxScrollRef}>
        <div className="vw-page-container">
          <div className="vw-grid-2">
          <section className="vw-card">
            <div className="vw-card-header">
              <div>
                <h2 className="vw-card-title">Local Test Mailbox</h2>
                <div className="muted">Simulated offline dispatch log — no live emails sent.</div>
              </div>
              <VisualStateBadge state="simulated_channel" locale={locale} compact />
            </div>

            {mailbox.length === 0 ? (
              <div className="muted">Local test mailbox is empty.</div>
            ) : (
              <div className="vw-flat-list">
                {mailbox.map((msg) => (
                  <div key={msg.id} className="vw-flat-row">
                    <div className="vw-row-between">
                      <strong>{msg.subject}</strong>
                      <VisualStateBadge
                        state={msg.channel_mode === 'local_mailbox' ? 'simulated_channel' : 'sent'}
                        locale={locale}
                        compact
                      />
                    </div>
                    <div className="muted">
                      To: {msg.recipient} · {msg.delivery_status} · {formatDateTimeShort(msg.created_at)}
                    </div>
                    <div style={{ fontSize: 12 }}>{msg.body_text.slice(0, 180)}</div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="vw-card">
            <div className="vw-card-header">
              <h2 className="vw-card-title">
                <PhoneCall size={14} style={{ verticalAlign: 'middle' }} /> Voice Call Simulator
              </h2>
              <span className="badge-warn">RECORDING BLOCKED</span>
            </div>

            <div className="vw-alert-warn">
              Pressing DTMF <code>1</code> joins a human operator (<code>joined</code>) — does NOT
              constitute financial approval. <code>recording_blocked: true</code> enforced.
            </div>

            <div className="vw-stack">
              <label className="vw-field">
                <span>Dispute ID (UUID)</span>
                <input
                  type="text"
                  className="vw-input"
                  value={voiceDisputeId}
                  onChange={(e) => setVoiceDisputeId(e.target.value)}
                  placeholder="Paste dispute UUID"
                />
              </label>
              {audits.length > 0 && (
                <div className="muted">
                  Org audits: {audits.map((a) => a.invoice_number ?? a.id.slice(0, 8)).join(', ')}
                </div>
              )}
              <label className="vw-field">
                <span>DTMF Digit (for Press-1)</span>
                <input
                  type="text"
                  className="vw-input"
                  maxLength={2}
                  value={voiceDtmf}
                  onChange={(e) => setVoiceDtmf(e.target.value)}
                />
              </label>

              <div className="vw-row">
                <button
                  type="button"
                  className="vw-btn vw-btn-primary vw-btn-sm"
                  onClick={() => void handleVoiceSimulate('initiate')}
                >
                  Initiate
                </button>
                <button
                  type="button"
                  className="vw-btn vw-btn-secondary vw-btn-sm"
                  onClick={() => void handleVoiceSimulate('press_1')}
                >
                  Press 1 (Join)
                </button>
                <button
                  type="button"
                  className="vw-btn vw-btn-sm"
                  onClick={() => void handleVoiceSimulate('transfer')}
                >
                  Transfer
                </button>
                <button
                  type="button"
                  className="vw-btn vw-btn-sm"
                  onClick={() => void handleVoiceSimulate('end')}
                >
                  End
                </button>
                <button
                  type="button"
                  className="vw-btn vw-btn-danger vw-btn-sm"
                  onClick={() => void handleVoiceSimulate('no_answer')}
                >
                  No Answer
                </button>
              </div>

              {voiceEvents.length > 0 && (
                <div className="vw-flat-list">
                  {voiceEvents.map((ev) => (
                    <div key={ev.id} className="vw-flat-row mono" style={{ fontSize: 11.5 }}>
                      [{ev.state}] SID {ev.call_sid.slice(0, 12)} · human={String(ev.human_joined)} ·
                      dtmf={ev.dtmf_digit ?? '—'} · recording_blocked={String(ev.recording_blocked)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
          </div>
        </div>
      </div>
    </div>
  );
}

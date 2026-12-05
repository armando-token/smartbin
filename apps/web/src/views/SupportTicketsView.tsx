import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileSearch,
  Headphones,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  canViewFinancials,
  type AuditListItem,
  type AuthMeResponse,
  type Site,
} from '@veriwaste/contracts';
import {
  apiClient,
  type SupportTicketCategory,
  type SupportTicketDetailResponse,
  type SupportTicketDto,
  type SupportTicketMessageDto,
  type SupportTicketPriority,
  type SupportTicketStatus,
  type SupportTicketSummaryDto,
} from '../api/client';
import type { AiStripStatus } from '../components/AiStatusStrip';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';

interface SupportTicketsViewProps {
  session: AuthMeResponse;
  sites: Site[];
  audits: AuditListItem[];
  selectedSiteId: string;
  initialTicketId?: string | null;
  refreshNonce?: number;
  initialTickets?: SupportTicketDto[];
  initialDetail?: SupportTicketDetailResponse | null;
  onBackToMore: () => void;
  onOpenAudit?: (auditId: string) => void;
  onTicketsChanged?: (summary: SupportTicketSummaryDto) => void;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

const STATUS_LABEL: Record<SupportTicketStatus, string> = {
  open: 'Open',
  in_review: 'In Review',
  waiting_on_carrier: 'Waiting on Carrier',
  resolved: 'Resolved',
  closed: 'Closed',
};

const CATEGORY_LABEL: Record<SupportTicketCategory, string> = {
  billing_dispute: 'Billing Dispute',
  rectification: 'Rectification Request',
  service_issue: 'Service Issue',
  contract_review: 'Contract Review',
  compliance_rsco: 'RSCO / Compliance',
  general: 'General Inquiry',
};

const PRIORITY_LABEL: Record<SupportTicketPriority, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

const SOURCE_LABEL: Record<string, string> = {
  manual: 'Portal',
  ask_chat: 'Ask AI',
  voice_live: 'Voice LIVE',
  system: 'System',
};

function statusBadgeClass(status: SupportTicketStatus): string {
  if (status === 'resolved' || status === 'closed') return 'badge-success';
  if (status === 'waiting_on_carrier' || status === 'in_review') return 'badge-warn';
  return 'badge-info';
}

function priorityBadgeClass(priority: SupportTicketPriority): string {
  if (priority === 'urgent' || priority === 'high') return 'badge-warn';
  return 'badge-info';
}

function formatShortTs(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const EMPTY_SUMMARY: SupportTicketSummaryDto = {
  total: 0,
  open: 0,
  in_review: 0,
  waiting_on_carrier: 0,
  resolved: 0,
  closed: 0,
  unread_replies: 0,
};

export function SupportTicketsView({
  session,
  sites,
  audits,
  selectedSiteId,
  initialTicketId = null,
  refreshNonce = 0,
  initialTickets,
  initialDetail = null,
  onBackToMore,
  onOpenAudit,
  onTicketsChanged,
  onAiStatus,
}: SupportTicketsViewProps) {
  const allowFinancials = canViewFinancials(session.role);
  const isAdminCentral = session.role === 'admin_smartwaste';

  const [tickets, setTickets] = useState<SupportTicketDto[]>(() => initialTickets ?? []);
  const [summary, setSummary] = useState<SupportTicketSummaryDto>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(() => !initialTickets);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | SupportTicketStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(
    () => initialTicketId ?? initialTickets?.[0]?.id ?? null
  );
  const [detail, setDetail] = useState<SupportTicketDetailResponse | null>(initialDetail);
  const [detailLoading, setDetailLoading] = useState(false);

  // Reply composer state
  const [replyText, setReplyText] = useState('');
  const [replyAsCentral, setReplyAsCentral] = useState(false);
  const [replyNextStatus, setReplyNextStatus] = useState<'' | SupportTicketStatus>('');
  const [replyBusy, setReplyBusy] = useState(false);

  // Central Ops status update controls
  const [opsNextStatus, setOpsNextStatus] = useState<SupportTicketStatus>('in_review');
  const [opsResolutionNote, setOpsResolutionNote] = useState('');
  const [statusBusy, setStatusBusy] = useState(false);

  // New Ticket modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newSiteId, setNewSiteId] = useState(() => selectedSiteId || sites[0]?.id || '');
  const [newCategory, setNewCategory] = useState<SupportTicketCategory>(() =>
    allowFinancials ? 'billing_dispute' : 'service_issue'
  );
  const [newPriority, setNewPriority] = useState<SupportTicketPriority>('normal');
  const [newAuditId, setNewAuditId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [createBusy, setCreateBusy] = useState(false);

  const onTicketsChangedRef = useRef(onTicketsChanged);
  onTicketsChangedRef.current = onTicketsChanged;

  useEffect(() => {
    if (selectedSiteId) {
      setNewSiteId((prev) => prev || selectedSiteId);
    } else if (sites[0]?.id) {
      setNewSiteId((prev) => prev || sites[0]!.id);
    }
  }, [selectedSiteId, sites]);

  const loadTickets = useCallback(async (preferredId?: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.listSupportTickets();
      setTickets(res.tickets);
      setSummary(res.summary);
      onTicketsChangedRef.current?.(res.summary);
      setSelectedTicketId((prev) => {
        const target = preferredId ?? prev;
        if (target && res.tickets.some((t) => t.id === target)) {
          return target;
        }
        return res.tickets[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load support tickets');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialTickets && refreshNonce === 0) return;
    void loadTickets(initialTicketId);
  }, [initialTicketId, initialTickets, loadTickets, refreshNonce]);

  useEffect(() => {
    if (initialTicketId) {
      setSelectedTicketId(initialTicketId);
    }
  }, [initialTicketId]);

  useEffect(() => {
    if (!selectedTicketId) {
      setDetail(null);
      return;
    }
    if (initialDetail && initialDetail.ticket.id === selectedTicketId && refreshNonce === 0) {
      setDetail(initialDetail);
      setOpsNextStatus(initialDetail.ticket.status);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    void apiClient
      .getSupportTicket(selectedTicketId, { markRead: true })
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        setOpsNextStatus(res.ticket.status);
        let clearedUnread = false;
        setTickets((prev) => {
          const prevTicket = prev.find((t) => t.id === res.ticket.id);
          if (prevTicket?.unread_for_requester) {
            clearedUnread = true;
          }
          return prev.map((t) =>
            t.id === res.ticket.id ? { ...res.ticket, unread_for_requester: false } : t
          );
        });
        if (clearedUnread) {
          setSummary((prev) => {
            const nextSummary = {
              ...prev,
              unread_replies: Math.max(0, prev.unread_replies - 1),
            };
            onTicketsChangedRef.current?.(nextSummary);
            return nextSummary;
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load ticket details');
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialDetail, refreshNonce, selectedTicketId]);

  const filteredTickets = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.ticket_code.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.site_name.toLowerCase().includes(q) ||
        (t.invoice_number ?? '').toLowerCase().includes(q)
      );
    });
  }, [searchTerm, statusFilter, tickets]);

  async function handleCreateTicket(e: FormEvent) {
    e.preventDefault();
    if (!newTitle.trim() || !newDescription.trim() || !newSiteId) return;
    setCreateBusy(true);
    setError(null);
    try {
      const created = await apiClient.createSupportTicket({
        site_id: newSiteId,
        title: newTitle.trim(),
        description: newDescription.trim(),
        category: newCategory,
        priority: newPriority,
        ...(allowFinancials && newAuditId ? { audit_id: newAuditId } : {}),
        source: 'manual',
      });
      setCreateOpen(false);
      setNewTitle('');
      setNewDescription('');
      setNewAuditId('');
      setDetail(created);
      setSelectedTicketId(created.ticket.id);
      await loadTickets(created.ticket.id);
      onAiStatus?.(
        {
          state: 'idle',
          stepLabel: 'TICKET OPENED',
          message: `Ticket ${created.ticket.ticket_code} submitted to Central Operations.`,
        },
        [{ label: 'Support Tickets', view: 'more', subView: 'tickets' }]
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create support ticket');
    } finally {
      setCreateBusy(false);
    }
  }

  async function handleSendReply(e: FormEvent) {
    e.preventDefault();
    if (!detail || !replyText.trim()) return;
    setReplyBusy(true);
    setError(null);
    try {
      const res = await apiClient.replySupportTicket(detail.ticket.id, {
        message: replyText.trim(),
        as_central_ops: isAdminCentral && replyAsCentral,
        ...(isAdminCentral && replyNextStatus ? { next_status: replyNextStatus } : {}),
        source: 'manual',
      });
      setReplyText('');
      setReplyNextStatus('');
      setDetail((prev) =>
        prev
          ? {
              ticket: res.ticket,
              messages: [...prev.messages, res.message],
            }
          : null
      );
      setOpsNextStatus(res.ticket.status);
      await loadTickets(res.ticket.id);
      onAiStatus?.(
        {
          state: 'idle',
          stepLabel: replyAsCentral ? 'CENTRAL REPLY' : 'REPLY SENT',
          message: `Message posted on ${res.ticket.ticket_code}.`,
        },
        [{ label: 'Support Tickets', view: 'more', subView: 'tickets' }]
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send reply');
    } finally {
      setReplyBusy(false);
    }
  }

  async function handleUpdateStatus() {
    if (!detail) return;
    setStatusBusy(true);
    setError(null);
    try {
      const res = await apiClient.updateSupportTicketStatus(detail.ticket.id, {
        status: opsNextStatus,
        ...(opsResolutionNote.trim() ? { resolution_summary: opsResolutionNote.trim() } : {}),
        expected_version: detail.ticket.expected_version,
      });
      setOpsResolutionNote('');
      setDetail((prev) =>
        prev
          ? {
              ticket: res.ticket,
              messages: [...prev.messages, res.system_message],
            }
          : null
      );
      await loadTickets(res.ticket.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update ticket status');
    } finally {
      setStatusBusy(false);
    }
  }

  const activeTicket = detail?.ticket ?? null;
  const activeMessages: SupportTicketMessageDto[] = detail?.messages ?? [];
  const stepOrder: SupportTicketStatus[] = ['open', 'in_review', 'waiting_on_carrier', 'resolved'];
  const currentStepIdx = activeTicket
    ? activeTicket.status === 'closed'
      ? 3
      : Math.max(0, stepOrder.indexOf(activeTicket.status))
    : 0;

  return (
    <div className="vw-stage" data-testid="support-tickets-view">
      <div className="vw-subview-bar">
        <button
          type="button"
          className="vw-btn vw-btn-xs"
          data-testid="back-to-more-btn"
          onClick={onBackToMore}
        >
          <ArrowLeft size={13} aria-hidden="true" />
          More
        </button>
        <span className="vw-pane-title">Support &amp; Central Tickets</span>
        <button
          type="button"
          className="vw-btn vw-btn-xs vw-btn-primary"
          data-testid="new-support-ticket-btn"
          onClick={() => setCreateOpen(true)}
        >
          <Plus size={13} aria-hidden="true" />
          New Ticket
        </button>
      </div>

      <div className="vw-stage-scroll">
        <div className="vw-page-container">
          {error && <div className="vw-alert-warn">{error}</div>}

          {/* Live Summary KPI Strip */}
          <section className="vw-card">
            <div className="vw-card-header">
              <div className="vw-row">
                <Headphones size={16} aria-hidden="true" style={{ color: 'var(--accent)' }} />
                <h2 className="vw-card-title">Central Operations Queue</h2>
              </div>
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-btn-ghost"
                onClick={() => void loadTickets(selectedTicketId)}
                disabled={loading}
              >
                <RefreshCw size={12} aria-hidden="true" />
                Refresh
              </button>
            </div>

            <div className="vw-metric-strip is-5">
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">Open</span>
                <span className="vw-metric-val">{summary.open}</span>
              </div>
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">In Review</span>
                <span className="vw-metric-val">{summary.in_review}</span>
              </div>
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">Carrier Follow-Up</span>
                <span className="vw-metric-val is-amber">{summary.waiting_on_carrier}</span>
              </div>
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">Resolved</span>
                <span className="vw-metric-val is-green">{summary.resolved + summary.closed}</span>
              </div>
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">New Replies</span>
                <span className={`vw-metric-val ${summary.unread_replies > 0 ? 'is-accent' : ''}`}>
                  {summary.unread_replies}
                </span>
              </div>
            </div>

            <div className="vw-ticket-toolbar" style={{ marginTop: 4 }}>
              <div className="vw-ticket-filters">
                {(['all', 'open', 'in_review', 'waiting_on_carrier', 'resolved', 'closed'] as const).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      className={`vw-btn vw-btn-xs ${statusFilter === st ? 'vw-btn-primary' : ''}`}
                      onClick={() => setStatusFilter(st)}
                    >
                      {st === 'all' ? 'All' : STATUS_LABEL[st]}
                    </button>
                  )
                )}
              </div>
              <div className="vw-ticket-search">
                <Search size={13} aria-hidden="true" />
                <input
                  type="text"
                  className="vw-input"
                  placeholder="Search code, title, site, or invoice…"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>
            </div>
          </section>

          {/* Master-Detail Workspace */}
          <div className="vw-ticket-layout">
            <section className="vw-card vw-ticket-list" data-testid="support-tickets-list">
              <div className="vw-card-header">
                <h3 className="vw-card-title">Tickets ({filteredTickets.length})</h3>
              </div>

              {loading ? (
                <div className="muted">Loading support tickets…</div>
              ) : filteredTickets.length === 0 ? (
                <div className="vw-empty-flat">
                  No support tickets match the current filter. Click &ldquo;New Ticket&rdquo; or ask LIVE
                  voice to open one.
                </div>
              ) : (
                <div className="vw-flat-list">
                  {filteredTickets.map((t) => {
                    const isSelected = t.id === selectedTicketId;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`vw-flat-row is-clickable ${isSelected ? 'is-selected' : ''}`}
                        data-testid={`ticket-row-${t.ticket_code}`}
                        onClick={() => setSelectedTicketId(t.id)}
                      >
                        <div className="vw-list-top">
                          <span className="vw-list-title">
                            <strong>{t.ticket_code}</strong> · {t.title}
                          </span>
                          <span className={statusBadgeClass(t.status)}>{STATUS_LABEL[t.status]}</span>
                        </div>
                        <div className="vw-list-meta">
                          <span>
                            {t.site_name} · {CATEGORY_LABEL[t.category]}
                            {t.invoice_number ? ` · ${t.invoice_number}` : ''}
                          </span>
                          <span className="vw-row" style={{ gap: 6 }}>
                            {t.unread_for_requester && <span className="badge-success">New Reply</span>}
                            {(t.priority === 'urgent' || t.priority === 'high') && (
                              <span className={priorityBadgeClass(t.priority)}>
                                {PRIORITY_LABEL[t.priority]}
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="vw-list-meta">
                          <span className="muted">
                            {t.message_count} message(s) · Via {SOURCE_LABEL[t.source] ?? 'Portal'}
                          </span>
                          <span className="muted">{formatShortTs(t.updated_at)}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="vw-card vw-ticket-detail" data-testid="support-ticket-detail">
              {!activeTicket ? (
                <div className="vw-empty-flat">
                  Select a ticket from the list or open a new ticket to message Central Operations.
                </div>
              ) : detailLoading ? (
                <div className="muted">Loading conversation thread…</div>
              ) : (
                <>
                  <div className="vw-card-header">
                    <div className="vw-stack" style={{ gap: 4 }}>
                      <div className="vw-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                        <strong>{activeTicket.ticket_code}</strong>
                        <span className={statusBadgeClass(activeTicket.status)}>
                          {STATUS_LABEL[activeTicket.status]}
                        </span>
                        {(activeTicket.priority === 'urgent' || activeTicket.priority === 'high') && (
                          <span className={priorityBadgeClass(activeTicket.priority)}>
                            {PRIORITY_LABEL[activeTicket.priority]}
                          </span>
                        )}
                      </div>
                      <h3 className="vw-card-title">{activeTicket.title}</h3>
                      <div className="muted">
                        {activeTicket.site_name} · {CATEGORY_LABEL[activeTicket.category]} · Requested by{' '}
                        {activeTicket.requested_by_name} ({SOURCE_LABEL[activeTicket.source] ?? 'Portal'})
                      </div>
                    </div>

                    {allowFinancials && activeTicket.audit_id && onOpenAudit && (
                      <button
                        type="button"
                        className="vw-btn vw-btn-xs vw-btn-secondary"
                        onClick={() => onOpenAudit(activeTicket.audit_id!)}
                      >
                        <FileSearch size={12} aria-hidden="true" />
                        Open {activeTicket.invoice_number ?? 'Case'}
                      </button>
                    )}
                  </div>

                  {/* 4-stage Progress Tracker */}
                  <div className="vw-ticket-stepper" aria-label="Ticket progress">
                    {stepOrder.map((st, idx) => {
                      const done = idx < currentStepIdx || activeTicket.status === 'closed';
                      const current = idx === currentStepIdx && activeTicket.status !== 'closed';
                      return (
                        <div
                          key={st}
                          className={`vw-ticket-step ${done ? 'is-done' : ''} ${
                            current ? 'is-current' : ''
                          }`}
                        >
                          <span className="vw-ticket-step-dot">
                            {done ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                          </span>
                          <span>{STATUS_LABEL[st]}</span>
                        </div>
                      );
                    })}
                  </div>

                  {activeTicket.resolution_summary && (
                    <div className="vw-alert-info" style={{ marginBottom: 10 }}>
                      <strong>Resolution Note:</strong> {activeTicket.resolution_summary}
                    </div>
                  )}

                  {/* Central Operations Desk controls (admin_smartwaste only) */}
                  {isAdminCentral && (
                    <div className="vw-section-block" data-testid="central-ops-desk" style={{ gap: 8, marginBottom: 10 }}>
                      <div className="vw-row" style={{ gap: 6 }}>
                        <ShieldCheck size={14} aria-hidden="true" />
                        <strong>Central Operations Desk</strong>
                      </div>
                      <div className="vw-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                        <select
                          className="vw-select"
                          aria-label="Update ticket status"
                          value={opsNextStatus}
                          onChange={(e) => setOpsNextStatus(e.target.value as SupportTicketStatus)}
                          style={{ flex: '1 1 160px' }}
                        >
                          {(['open', 'in_review', 'waiting_on_carrier', 'resolved', 'closed'] as const).map(
                            (st) => (
                              <option key={st} value={st}>
                                {STATUS_LABEL[st]}
                              </option>
                            )
                          )}
                        </select>
                        <input
                          type="text"
                          className="vw-input"
                          placeholder="Optional resolution / carrier note…"
                          value={opsResolutionNote}
                          onChange={(e) => setOpsResolutionNote(e.target.value)}
                          style={{ flex: '2 1 200px' }}
                        />
                        <button
                          type="button"
                          className="vw-btn vw-btn-sm vw-btn-secondary"
                          disabled={statusBusy}
                          onClick={() => void handleUpdateStatus()}
                          data-testid="central-ops-update-status-btn"
                        >
                          {statusBusy ? 'Updating…' : 'Update Status'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Message Thread */}
                  <div className="vw-ticket-thread" data-testid="ticket-message-thread">
                    {activeMessages.map((m) => (
                      <div
                        key={m.id}
                        className={`vw-ticket-msg ${
                          m.author_side === 'central_ops'
                            ? 'is-central'
                            : m.author_side === 'system'
                            ? 'is-system'
                            : 'is-requester'
                        }`}
                      >
                        <div className="vw-list-meta">
                          <strong>
                            {m.author_side === 'central_ops' ? 'Central Operations' : m.author_name}
                          </strong>
                          <span>
                            {SOURCE_LABEL[m.source] ?? 'Portal'} · {formatShortTs(m.created_at)}
                          </span>
                        </div>
                        <div className="vw-ticket-msg-body">{m.body}</div>
                      </div>
                    ))}
                  </div>

                  {/* Reply Composer */}
                  <form className="vw-stack" onSubmit={handleSendReply} style={{ gap: 8, marginTop: 12 }}>
                    <textarea
                      className="vw-input"
                      rows={2}
                      placeholder="Write a reply or follow-up note for Central Operations…"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      data-testid="ticket-reply-input"
                    />
                    <div className="vw-row-between" style={{ flexWrap: 'wrap', gap: 8 }}>
                      {isAdminCentral ? (
                        <div className="vw-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                          <label className="vw-row" style={{ gap: 6, fontSize: 12 }}>
                            <input
                              type="checkbox"
                              checked={replyAsCentral}
                              onChange={(e) => setReplyAsCentral(e.target.checked)}
                              data-testid="reply-as-central-checkbox"
                            />
                            <span>Send reply as Central Operations</span>
                          </label>
                          <select
                            className="vw-select"
                            aria-label="Optional next status with reply"
                            value={replyNextStatus}
                            onChange={(e) =>
                              setReplyNextStatus(e.target.value as '' | SupportTicketStatus)
                            }
                          >
                            <option value="">Keep status ({STATUS_LABEL[activeTicket.status]})</option>
                            <option value="in_review">Set In Review</option>
                            <option value="waiting_on_carrier">Set Waiting on Carrier</option>
                            <option value="resolved">Set Resolved</option>
                          </select>
                        </div>
                      ) : (
                        <span className="muted">
                          <MessageSquare size={12} aria-hidden="true" /> Replies update live in Central
                          Operations.
                        </span>
                      )}
                      <button
                        type="submit"
                        className="vw-btn vw-btn-sm vw-btn-primary"
                        disabled={replyBusy || !replyText.trim()}
                        data-testid="ticket-reply-send-btn"
                      >
                        <Send size={13} aria-hidden="true" />
                        {replyBusy ? 'Sending…' : 'Send Reply'}
                      </button>
                    </div>
                  </form>
                </>
              )}
            </section>
          </div>
        </div>
      </div>

      {/* Create Ticket Modal */}
      {createOpen && (
        <div className="modal-bg" role="dialog" aria-modal="true" data-testid="create-ticket-modal">
          <div className="modal vw-modal-card">
            <div className="vw-card-header">
              <h3 className="vw-card-title">Open Support &amp; Central Ticket</h3>
              <button
                type="button"
                className="vw-btn vw-btn-xs"
                onClick={() => setCreateOpen(false)}
                aria-label="Close modal"
              >
                <X size={14} />
              </button>
            </div>
            <form className="vw-stack" onSubmit={handleCreateTicket} style={{ gap: 10 }}>
              <label className="vw-field">
                <span>Site</span>
                <select
                  className="vw-select"
                  value={newSiteId}
                  onChange={(e) => setNewSiteId(e.target.value)}
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.vendor_account_number})
                    </option>
                  ))}
                </select>
              </label>

              <div className="vw-grid-2">
                <label className="vw-field">
                  <span>Category</span>
                  <select
                    className="vw-select"
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as SupportTicketCategory)}
                  >
                    {allowFinancials && (
                      <option value="billing_dispute">Billing Dispute</option>
                    )}
                    <option value="rectification">Rectification Request</option>
                    <option value="service_issue">Service Issue</option>
                    {allowFinancials && (
                      <option value="contract_review">Contract Review</option>
                    )}
                    <option value="compliance_rsco">RSCO / Compliance</option>
                    <option value="general">General Inquiry</option>
                  </select>
                </label>

                <label className="vw-field">
                  <span>Priority</span>
                  <select
                    className="vw-select"
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as SupportTicketPriority)}
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </label>
              </div>

              {allowFinancials && audits.length > 0 && (
                <label className="vw-field">
                  <span>Linked Invoice (Optional)</span>
                  <select
                    className="vw-select"
                    value={newAuditId}
                    onChange={(e) => setNewAuditId(e.target.value)}
                  >
                    <option value="">None</option>
                    {audits.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.invoice_number ?? a.id.slice(0, 8)} · {a.vendor_name ?? 'Vendor'} (
                        {a.status})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="vw-field">
                <span>Subject</span>
                <input
                  type="text"
                  className="vw-input"
                  required
                  minLength={3}
                  maxLength={180}
                  placeholder="Short summary of the claim or rectification request…"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  data-testid="create-ticket-title-input"
                />
              </label>

              <label className="vw-field">
                <span>Details for Central Operations</span>
                <textarea
                  className="vw-input"
                  rows={3}
                  required
                  minLength={3}
                  maxLength={2000}
                  placeholder="Describe what needs to be reviewed or corrected…"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  data-testid="create-ticket-desc-input"
                />
              </label>

              <div className="vw-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  className="vw-btn vw-btn-secondary"
                  onClick={() => setCreateOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="vw-btn vw-btn-primary"
                  disabled={createBusy || !newTitle.trim() || !newDescription.trim()}
                  data-testid="create-ticket-submit-btn"
                >
                  {createBusy ? 'Submitting…' : 'Submit Ticket'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

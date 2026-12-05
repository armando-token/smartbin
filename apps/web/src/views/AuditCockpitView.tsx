import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSearch,
  FileText,
  RefreshCw,
  Scale,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  canApproveDisputes,
  canCreateDispute,
  canManageTariffs,
  canPublishPublicTariffs,
  canReconcileCredits,
  canViewFinancials,
  canViewTraces,
  type AuditDetailResponse,
  type AuditListItem,
  type AuditOperationalView,
  type AuthMeResponse,
  type DisputeAction,
  type EvidenceLink,
  type Finding,
  type InvoiceLine,
  type MunicipalTariffSnapshot,
  type RecipientChannel,
  type Site,
} from '@veriwaste/contracts';
import {
  RESIDENTIAL_PROXY_RATE_MINOR_PER_CY_WK_MO,
  simulateResizing,
} from '@veriwaste/domain';
import type { ShellActionEvent } from '../App';
import { apiClient, ApiClientError } from '../api/client';
import type { AiStripStatus } from '../components/AiStatusStrip';
import { DocumentLightbox } from '../components/DocumentLightbox';
import { ProofBadges } from '../components/ProofBadges';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';
import {
  deriveAuditVisualState,
  deriveDisputeVisualState,
  VisualStateBadge,
} from '../components/VisualStateBadge';
import { TRANSLATIONS, type Locale } from '../i18n/translations';
import { formatUsdMinor } from '../utils/format';

type CockpitTab = 'lines' | 'disputes' | 'evidence' | 'tariffs';

interface AuditCockpitViewProps {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  activeSiteId?: string;
  selectedAuditId: string | null;
  caseOpenNonce?: number;
  navigationRequest?: { tab: CockpitTab; nonce: number; siteId?: string } | null;
  initialAudits?: AuditListItem[];
  initialDetail?: AuditDetailResponse | AuditOperationalView | null;
  onSelectAuditId: (auditId: string | null) => void;
  onAuditsChanged?: (latestAudits: AuditListItem[]) => void;
  onGoToIntake: () => void;
  onOpenTrace: (traceId: string, auditId?: string) => void;
  onOpenWatchdog?: () => void;
  onOpenSiteWeights?: () => void;
  openWatchdogAlertCount?: number;
  shellAction?: ShellActionEvent;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

function getRevalidationBadge(status: string | undefined, locale: Locale) {
  switch (status) {
    case 'pending_revalidation':
      return {
        label: locale === 'es' ? 'Pendiente de revalidación' : 'Pending revalidation',
        cls: 'badge-warn',
      };
    case 'revalidated':
    case 'revalidated_unchanged':
      return {
        label: locale === 'es' ? 'Revalidado' : 'Revalidated',
        cls: 'badge-success',
      };
    case 'revalidated_updated':
      return {
        label: locale === 'es' ? 'Revalidado (actualizado)' : 'Revalidated (updated)',
        cls: 'badge-info',
      };
    case 'lacks_source_provenance':
    case 'preserved_sent_immutable_lacks_source':
      return {
        label: locale === 'es' ? 'Sin procedencia original' : 'Lacks source provenance',
        cls: 'badge-warn',
      };
    default:
      return null;
  }
}

function isOperationalRedacted(
  detail: AuditDetailResponse | AuditOperationalView | null
): detail is AuditOperationalView {
  return Boolean(detail && 'financials_redacted' in detail && detail.financials_redacted === true);
}

function formatAbstentionSummary(reason: string | null | undefined, locale: Locale): string {
  if (!reason) {
    return locale === 'es'
      ? 'Requiere evidencia de respaldo antes de reclamar.'
      : 'Requires supporting field evidence before claiming.';
  }
  const normalized = reason.trim().toUpperCase();
  if (normalized === 'IN_REVIEW' || normalized === 'MISSING_EVIDENCE') {
    return locale === 'es'
      ? 'Pendiente de verificación con evidencia de campo o foto.'
      : 'Pending verification against field photo or scale ticket evidence.';
  }
  return reason;
}

export function AuditCockpitView({
  session,
  locale,
  sites,
  activeSiteId,
  selectedAuditId,
  caseOpenNonce = 0,
  navigationRequest = null,
  initialAudits = [],
  initialDetail = null,
  onSelectAuditId,
  onAuditsChanged,
  onGoToIntake,
  onOpenTrace,
  onOpenWatchdog,
  onOpenSiteWeights,
  openWatchdogAlertCount = 0,
  shellAction,
  onAiStatus,
}: AuditCockpitViewProps) {
  const t = TRANSLATIONS[locale];
  const allowFinancials = canViewFinancials(session.role);
  const allowCreateDispute = canCreateDispute(session.role);
  const allowApprove = canApproveDisputes(session.role);
  const allowCredits = canReconcileCredits(session.role);
  const allowTariffSync = canManageTariffs(session.role);
  const allowTariffPublish = canPublishPublicTariffs(session.role);
  const allowTraces = canViewTraces(session.role);

  const initialNavTab: CockpitTab =
    navigationRequest &&
    navigationRequest.nonce > 0 &&
    ((navigationRequest.tab !== 'disputes' && navigationRequest.tab !== 'tariffs') || allowFinancials)
      ? navigationRequest.tab
      : 'lines';
  const [activeTab, setActiveTab] = useState<CockpitTab>(initialNavTab);
  const [mobilePane, setMobilePane] = useState<'cases' | 'inspector'>(
    (selectedAuditId && caseOpenNonce > 0) || (navigationRequest?.nonce ?? 0) > 0
      ? 'inspector'
      : 'cases'
  );
  const lastCaseNonceRef = useRef(0);
  const lastNavNonceRef = useRef(0);
  const inspectorScrollRef = useRef<HTMLDivElement | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const [audits, setAudits] = useState<AuditListItem[]>(initialAudits);
  const [detail, setDetail] = useState<AuditDetailResponse | AuditOperationalView | null>(initialDetail);
  const [tariffs, setTariffs] = useState<MunicipalTariffSnapshot[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [selectedFindingIds, setSelectedFindingIds] = useState<string[]>([]);
  const [newDisputeEmail, setNewDisputeEmail] = useState('billing@recology-demo.local');
  const [newDisputeChannel, setNewDisputeChannel] = useState<RecipientChannel>('local_mailbox');
  const [requestedActionText, setRequestedActionText] = useState(
    'Issue diversion discount & line adjustment credit to account.'
  );

  const [inspectedLine, setInspectedLine] = useState<InvoiceLine | null>(null);
  const [previewObjectId, setPreviewObjectId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [downloadingObject, setDownloadingObject] = useState(false);

  const [resolvingLink, setResolvingLink] = useState<EvidenceLink | null>(null);
  const [resolveStatus, setResolveStatus] = useState<
    'MATCHED' | 'PARTIAL' | 'CONTRADICTORY' | 'BLOCKED_OUT_OF_SCOPE'
  >('MATCHED');
  const [resolvePhotoId, setResolvePhotoId] = useState('');
  const [resolveTicketId, setResolveTicketId] = useState('');
  const [resolveReason, setResolveReason] = useState('');

  const [approvingDispute, setApprovingDispute] = useState<DisputeAction | null>(null);
  const [approveEmail, setApproveEmail] = useState('');
  const [approveChannel, setApproveChannel] = useState<RecipientChannel>('local_mailbox');

  const [creditDispute, setCreditDispute] = useState<DisputeAction | null>(null);
  const [creditProofRef, setCreditProofRef] = useState('');
  const [creditProofObjectId, setCreditProofObjectId] = useState('');
  const [creditAmountDollars, setCreditAmountDollars] = useState('40.00');
  const [creditLineId, setCreditLineId] = useState('');

  const [denyingDispute, setDenyingDispute] = useState<DisputeAction | null>(null);
  const [denialReason, setDenialReason] = useState('');
  const [operationalLookupId, setOperationalLookupId] = useState('');

  function selectCockpitTab(next: CockpitTab) {
    setActiveTab(next);
    setMobilePane('inspector');
    if (inspectorScrollRef.current && typeof inspectorScrollRef.current.scrollTo === 'function') {
      inspectorScrollRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  async function refreshAudits() {
    if (!allowFinancials) return;
    setLoadingList(true);
    setError(null);
    try {
      const list = await apiClient.listAudits();
      const sorted = [...list].sort((a, b) => {
        if (a.has_risk_lt_7d !== b.has_risk_lt_7d) return a.has_risk_lt_7d ? -1 : 1;
        return b.buckets.possible_minor - a.buckets.possible_minor;
      });
      setAudits(sorted);
      onAuditsChanged?.(sorted);
      const targetSite = navigationRequest?.siteId ?? activeSiteId;
      if (!selectedAuditId && sorted.length > 0) {
        const siteMatch = targetSite ? sorted.find((a) => a.site_id === targetSite) : undefined;
        if (siteMatch) {
          onSelectAuditId(siteMatch.id);
        } else if (!navigationRequest?.siteId) {
          onSelectAuditId(sorted[0]!.id);
        }
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Failed to load audits'
      );
    } finally {
      setLoadingList(false);
    }
  }

  async function refreshDetail(auditId: string) {
    setLoadingDetail(true);
    setError(null);
    setInspectedLine(null);
    try {
      const d = await apiClient.getAuditDetail(auditId);
      setDetail(d);
      if (!isOperationalRedacted(d)) {
        const latestRev = d.revisions[d.revisions.length - 1];
        setPreviewObjectId(latestRev?.object_id ?? null);
        setSelectedFindingIds(
          d.findings.filter((f) => f.status === 'validated').map((f) => f.id)
        );
        if (d.lines[0]) {
          setInspectedLine(d.lines[0]);
        }
        onAiStatus?.(
          {
            state: 'idle',
            message: `${d.audit.invoice_number ?? d.audit.id.slice(0, 8)}: ${formatUsdMinor(
              d.buckets.possible_minor
            )} detected · ${d.lines.filter((l) => l.abstained).length} line(s) pending verification.`,
            stepLabel: d.audit.status.toUpperCase(),
          },
          [{ label: d.audit.invoice_number ?? 'Audit Case', view: 'cases', auditId: d.audit.id }]
        );
      } else {
        setPreviewObjectId(null);
        setSelectedFindingIds([]);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Failed to load audit detail'
      );
    } finally {
      setLoadingDetail(false);
    }
  }

  async function refreshTariffs() {
    try {
      const list = await apiClient.listTariffs();
      setTariffs(list);
    } catch {
      // Tariffs may be gated or empty
    }
  }

  useEffect(() => {
    void refreshAudits();
    void refreshTariffs();
  }, [session.org.id, session.role]);

  useEffect(() => {
    if (selectedAuditId) {
      void refreshDetail(selectedAuditId);
    } else {
      setDetail(null);
      setPreviewObjectId(null);
      setPreviewUrl(null);
      setPreviewError(null);
      setInspectedLine(null);
      setSelectedFindingIds([]);
    }
  }, [selectedAuditId]);

  useEffect(() => {
    if (caseOpenNonce > 0 && caseOpenNonce !== lastCaseNonceRef.current) {
      lastCaseNonceRef.current = caseOpenNonce;
      if (selectedAuditId) {
        selectCockpitTab('lines');
      }
    }
  }, [caseOpenNonce, selectedAuditId]);

  useEffect(() => {
    if (navigationRequest && navigationRequest.nonce > 0 && navigationRequest.nonce !== lastNavNonceRef.current) {
      lastNavNonceRef.current = navigationRequest.nonce;
      if (navigationRequest.tab === 'disputes' || navigationRequest.tab === 'tariffs') {
        if (!allowFinancials) return;
      }
      selectCockpitTab(navigationRequest.tab);
    }
  }, [navigationRequest?.nonce, navigationRequest?.tab, allowFinancials]);

  useEffect(() => {
    if (!previewObjectId) {
      setPreviewUrl(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    void apiClient
      .getObjectSignedUrl(previewObjectId)
      .then((url) => {
        if (!cancelled) setPreviewUrl(url);
      })
      .catch((err) => {
        if (!cancelled) {
          setPreviewUrl(null);
          setPreviewError(
            err instanceof ApiClientError
              ? `${err.code}: ${err.message}`
              : err instanceof Error
              ? err.message
              : 'Failed to resolve signed preview URL'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewObjectId]);

  useEffect(() => {
    if (!shellAction || shellAction.nonce === 0) return;
    if (shellAction.kind === 'secondary') {
      void refreshAudits();
    } else if (shellAction.kind === 'primary') {
      if (previewUrl) {
        setLightboxOpen(true);
      } else {
        selectCockpitTab('evidence');
      }
    }
  }, [shellAction?.nonce, shellAction?.kind]);

  async function refreshPreviewUrl(objectId: string) {
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const url = await apiClient.getObjectSignedUrl(objectId);
      setPreviewUrl(url);
    } catch (err) {
      setPreviewUrl(null);
      setPreviewError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Failed to resolve signed preview URL'
      );
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleDownloadObject(objectId: string) {
    setDownloadingObject(true);
    setError(null);
    try {
      const url = await apiClient.getObjectSignedUrl(objectId);
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Failed to download original object'
      );
    } finally {
      setDownloadingObject(false);
    }
  }

  const fullDetail = !isOperationalRedacted(detail) ? detail : null;

  const portfolioBuckets = useMemo(() => {
    if (fullDetail) return fullDetail.buckets;
    return audits.reduce(
      (acc, a) => ({
        possible_minor: acc.possible_minor + a.buckets.possible_minor,
        validated_minor: acc.validated_minor + a.buckets.validated_minor,
        reclaimed_minor: acc.reclaimed_minor + a.buckets.reclaimed_minor,
        credited_minor: acc.credited_minor + a.buckets.credited_minor,
        prospective_annual_minor:
          acc.prospective_annual_minor + (a.buckets.prospective_annual_minor ?? 0),
      }),
      {
        possible_minor: 0,
        validated_minor: 0,
        reclaimed_minor: 0,
        credited_minor: 0,
        prospective_annual_minor: 0,
      }
    );
  }, [fullDetail, audits]);

  const caseFinancials = useMemo(() => {
    if (!fullDetail) return null;
    const linesBilledMinor = fullDetail.lines.reduce(
      (acc, ln) => acc + Math.max(0, ln.billed_minor ?? 0),
      0
    );
    const totalInvoicedMinor =
      fullDetail.lines.length > 0
        ? Math.max(fullDetail.audit.total_billed_minor ?? 0, linesBilledMinor)
        : (fullDetail.audit.total_billed_minor ?? 0);
    const confirmedOverchargeMinor = fullDetail.buckets.validated_minor;
    const recoveredMinor = fullDetail.buckets.credited_minor;
    const totalClaimedDisputes = fullDetail.disputes.reduce(
      (acc, d) => acc + d.claimed_minor,
      0
    );
    const totalCreditedDisputes = fullDetail.disputes.reduce(
      (acc, d) => acc + d.credited_minor,
      0
    );
    const outstandingRecoveryMinor =
      totalClaimedDisputes > 0
        ? Math.max(0, totalClaimedDisputes - totalCreditedDisputes)
        : Math.max(0, confirmedOverchargeMinor - recoveredMinor);
    const pendingVerificationMinor = fullDetail.lines
      .filter((ln) => ln.abstained)
      .reduce((acc, ln) => acc + Math.max(0, ln.delta_minor ?? ln.billed_minor), 0);
    const totalSurplusMinor = fullDetail.disputes.reduce(
      (acc, d) => acc + (d.surplus_minor ?? 0),
      0
    );
    const recoveryBaseMinor = Math.max(confirmedOverchargeMinor, totalClaimedDisputes);
    const recoveryPct =
      recoveryBaseMinor > 0
        ? Math.min(100, Math.round((recoveredMinor / recoveryBaseMinor) * 100))
        : 0;
    const primaryFindingLine =
      fullDetail.lines.find((ln) => (ln.delta_minor ?? 0) > 0 || ln.abstained) ??
      fullDetail.lines[0] ??
      null;
    const primaryCitation = primaryFindingLine?.citations[0] ?? null;

    return {
      totalInvoicedMinor,
      confirmedOverchargeMinor,
      recoveredMinor,
      outstandingRecoveryMinor,
      pendingVerificationMinor,
      totalSurplusMinor,
      recoveryBaseMinor,
      recoveryPct,
      primaryFindingLine,
      primaryCitation,
    };
  }, [fullDetail]);

  const sortedLines = useMemo(() => {
    if (!fullDetail) return [];
    const rank = (line: InvoiceLine) => {
      if (line.deadline_status === 'risk_lt_7d') return 0;
      if (line.deadline_status === 'uncertain_deadline') return 1;
      if (line.deadline_status === 'eligible') return 2;
      return 3;
    };
    return [...fullDetail.lines].sort((a, b) => {
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      if (b.priority_score !== a.priority_score) return b.priority_score - a.priority_score;
      return (b.delta_minor ?? 0) - (a.delta_minor ?? 0);
    });
  }, [fullDetail]);

  const resizingSimulation = useMemo(() => {
    const activeSite =
      sites.find((s) => s.id === fullDetail?.audit.site_id) ?? sites[0] ?? null;
    const isCommercial = activeSite?.customer_class === 'commercial';
    return simulateResizing({
      customer_class: activeSite?.customer_class ?? 'commercial',
      current_trash: { bin_count: 2, bin_capacity_cy: 3, pickups_per_week: 3 },
      current_recycling: { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3 },
      current_compost: { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3 },
      observation_weeks: 4,
      observation_shifts: 8,
      peak_trash_cy_week: 8,
      peak_recycling_cy_week: 12,
      peak_compost_cy_week: 12,
      safety_margin_ratio: 0.1,
      constraints: {
        max_footprint_bins: 8,
        max_bin_capacity_cy: 4,
        min_pickups_per_week: 2,
        max_pickups_per_week: 5,
        accessibility_ok: true,
      },
      candidate_trash_options: [
        { bin_count: 1, bin_capacity_cy: 2, pickups_per_week: 5 },
        { bin_count: 2, bin_capacity_cy: 3, pickups_per_week: 3 },
      ],
      candidate_recycling_options: [
        { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3.5 },
        { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3 },
      ],
      candidate_compost_options: [
        { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3.5 },
        { bin_count: 2, bin_capacity_cy: 2, pickups_per_week: 3 },
      ],
      variable_rate_minor_per_cy_wk_mo: RESIDENTIAL_PROXY_RATE_MINOR_PER_CY_WK_MO,
      is_proxy_rate: isCommercial ?? true,
    });
  }, [sites, fullDetail]);

  function findFindingForLine(lineId: string): Finding | undefined {
    return fullDetail?.findings.find((f) => f.line_id === lineId);
  }

  function findLinkForLine(lineId: string): EvidenceLink | undefined {
    return fullDetail?.evidence_links.find((l) => l.line_id === lineId);
  }

  async function handleCreateDispute(e: FormEvent) {
    e.preventDefault();
    if (!fullDetail || selectedFindingIds.length === 0) return;
    setError(null);
    setActionNotice(null);
    try {
      const created = await apiClient.createDispute({
        audit_id: fullDetail.audit.id,
        finding_ids: selectedFindingIds,
        recipient_email: newDisputeEmail.trim() || null,
        recipient_channel: newDisputeChannel,
        requested_action: requestedActionText.trim() || undefined,
      });
      setActionNotice(
        `Dispute draft ${created.id.slice(0, 8)} created (claimed ${formatUsdMinor(created.claimed_minor)}).`
      );
      selectCockpitTab('disputes');
      await refreshDetail(fullDetail.audit.id);
      await refreshAudits();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Failed to create dispute'
      );
    }
  }

  async function handleApproveDispute(e: FormEvent) {
    e.preventDefault();
    if (!approvingDispute || !fullDetail) return;
    setError(null);
    setActionNotice(null);
    try {
      const updated = await apiClient.approveDispute(approvingDispute.id, {
        expected_version: approvingDispute.expected_version,
        package_digest: approvingDispute.package_digest,
        recipient_email: approveEmail.trim() || null,
        recipient_channel: approveChannel,
      });
      setActionNotice(
        `Approved dispute ${updated.id.slice(0, 8)} -> status "${updated.status}" (queued for delivery).`
      );
      setApprovingDispute(null);
      await refreshDetail(fullDetail.audit.id);
      await refreshAudits();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Approval failed'
      );
    }
  }

  async function handleRecordCredit(e: FormEvent) {
    e.preventDefault();
    if (!creditDispute || !fullDetail) return;
    const dollars = Number(creditAmountDollars);
    const amountMinor = Math.round(dollars * 100);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      setError('Credit amount must be a positive USD dollar amount (e.g. 40.00).');
      return;
    }
    const targetLineId =
      creditLineId || creditDispute.package_payload.lines[0]?.line_id || '';
    const allocations = targetLineId
      ? [{ line_id: targetLineId, amount_minor: amountMinor }]
      : [];

    setError(null);
    setActionNotice(null);
    try {
      const res = await apiClient.recordDisputeCredit(creditDispute.id, {
        proof_object_id: creditProofObjectId.trim() || null,
        proof_ref: creditProofRef.trim(),
        amount_minor: amountMinor,
        allocations,
      });
      setActionNotice(
        `Reconciled credit: credited ${formatUsdMinor(res.credited_minor)}, surplus ${formatUsdMinor(
          res.surplus_minor
        )}, remaining ${formatUsdMinor(res.remaining_minor)}.`
      );
      setCreditDispute(null);
      await refreshDetail(fullDetail.audit.id);
      await refreshAudits();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Credit reconciliation failed'
      );
    }
  }

  async function handleDenyDispute(e: FormEvent) {
    e.preventDefault();
    if (!denyingDispute || !fullDetail) return;
    setError(null);
    setActionNotice(null);
    try {
      const updated = await apiClient.denyDispute(denyingDispute.id, {
        expected_version: denyingDispute.expected_version,
        denial_reason: denialReason.trim(),
      });
      setActionNotice(`Logged carrier denial on dispute ${updated.id.slice(0, 8)}.`);
      setDenyingDispute(null);
      setDenialReason('');
      await refreshDetail(fullDetail.audit.id);
      await refreshAudits();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Denial logging failed'
      );
    }
  }

  async function handleResolveEvidenceLink(e: FormEvent) {
    e.preventDefault();
    if (!resolvingLink) return;
    setError(null);
    setActionNotice(null);
    try {
      await apiClient.resolveEvidenceLink(resolvingLink.id, {
        ...(resolvePhotoId.trim() ? { selected_photo_id: resolvePhotoId.trim() } : {}),
        ...(resolveTicketId.trim() ? { selected_ticket_id: resolveTicketId.trim() } : {}),
        match_status: resolveStatus,
        resolution_reason: resolveReason.trim(),
      });
      setActionNotice(`Resolved evidence link ${resolvingLink.id.slice(0, 8)} as ${resolveStatus}.`);
      setResolvingLink(null);
      setResolveReason('');
      if (selectedAuditId) await refreshDetail(selectedAuditId);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Resolution failed'
      );
    }
  }

  async function handleTariffSync() {
    setError(null);
    setActionNotice(null);
    try {
      const res = await apiClient.syncTariffs();
      setActionNotice(`Tariff sync (${res.status}): ${res.message}`);
      await refreshTariffs();
    } catch (err) {
      setError(err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Tariff sync failed');
    }
  }

  async function handlePublishTariff(snapshotId: string) {
    setError(null);
    setActionNotice(null);
    try {
      await apiClient.publishTariffSnapshot(snapshotId);
      setActionNotice(`Published tariff snapshot ${snapshotId.slice(0, 8)}.`);
      await refreshTariffs();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Tariff publish failed'
      );
    }
  }

  // Gate view for site_ops / zwf_partner (redacted financial view, operational case evidence accessible)
  if (!allowFinancials) {
    return (
      <div className="vw-stage-scroll" data-testid="operational-redacted-case-view">
        <div className="vw-page-container">
          <div className="vw-card">
            <div className="vw-card-header">
              <div>
                <h2 className="vw-card-title">{t.view2Title}</h2>
                <div className="muted">{t.view2Subtitle}</div>
              </div>
              <VisualStateBadge state="blocked_by_evidence" locale={locale} />
            </div>
            <div className="vw-alert-warn">{t.roleRestrictedNotice}</div>

            <form
              className="vw-row"
              onSubmit={(e) => {
                e.preventDefault();
                if (operationalLookupId.trim()) {
                  onSelectAuditId(operationalLookupId.trim());
                }
              }}
            >
              <input
                type="text"
                className="vw-input"
                style={{ flex: 1 }}
                value={operationalLookupId}
                onChange={(e) => setOperationalLookupId(e.target.value)}
                placeholder={
                  locale === 'es'
                    ? 'Consultar expediente por ID (UUID)…'
                    : 'Inspect operational case by ID (UUID)…'
                }
                data-testid="operational-case-lookup-input"
              />
              <button type="submit" className="vw-btn vw-btn-primary vw-btn-sm">
                {locale === 'es' ? 'Abrir caso' : 'Open Case'}
              </button>
            </form>

            {error && <div className="vw-alert-danger">{error}</div>}
            {actionNotice && <div className="vw-alert-success">{actionNotice}</div>}

            {isOperationalRedacted(detail) && (
              <div className="vw-section-block" data-testid="operational-redacted-detail">
                <div className="vw-row-between">
                  <div className="vw-pane-title">
                    {locale === 'es'
                      ? 'Evidencia operativa del caso (finanzas redactadas)'
                      : 'Operational Evidence Links (Financials Redacted)'}
                  </div>
                  <span className="badge-info">{detail.status}</span>
                </div>
                <div className="muted">
                  Audit <code>{detail.audit_id}</code> · {detail.billing_period_start ?? '—'} →{' '}
                  {detail.billing_period_end ?? '—'}
                </div>
                <div className="vw-flat-list">
                  {detail.evidence_links.map((lk) => (
                    <div key={lk.id} className="vw-flat-row">
                      <div className="vw-row-between">
                        <code>{lk.id.slice(0, 8)}</code>
                        <span className="badge-info">
                          {lk.match_status} ({(lk.confidence * 100).toFixed(0)}%)
                        </span>
                        {lk.match_status === 'AMBIGUOUS' && (
                          <button
                            type="button"
                            className="vw-btn vw-btn-secondary vw-btn-xs"
                            onClick={() => {
                              setResolvingLink(lk);
                              setResolvePhotoId(lk.candidate_ids[0] ?? '');
                            }}
                          >
                            Resolve Ambiguous
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="vw-stage">
      {/* Slim Workspace Header Bar */}
      <div className="vw-seg-wrap">
        <div className="vw-row">
          <span className="vw-pane-title">
            {locale === 'es' ? 'Auditorías financieras' : 'Financial Audits'}
          </span>
          <span className="muted">
            {audits.length} {audits.length === 1 ? 'case' : 'cases'}
          </span>
        </div>

        <div className="vw-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {onOpenWatchdog && (
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-btn-ghost"
              data-testid="cases-open-watchdog-btn"
              onClick={onOpenWatchdog}
            >
              <ShieldAlert size={12} aria-hidden="true" />
              Watchdog Center
              {openWatchdogAlertCount > 0 && (
                <span className="badge-danger" style={{ marginLeft: 4 }}>
                  {openWatchdogAlertCount}
                </span>
              )}
            </button>
          )}
          {onOpenSiteWeights && (
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-btn-ghost"
              data-testid="cases-open-site-weights-btn"
              onClick={onOpenSiteWeights}
            >
              <Scale size={12} aria-hidden="true" />
              Site Weights
            </button>
          )}
          {mobilePane === 'cases' && selectedAuditId && (
            <button
              type="button"
              className="vw-btn vw-btn-xs vw-mobile-only"
              onClick={() => setMobilePane('inspector')}
            >
              {locale === 'es' ? 'Ver Caso →' : 'Inspect Case →'}
            </button>
          )}
          <button
            type="button"
            className="vw-btn vw-btn-xs vw-btn-secondary"
            data-testid="refresh-cases-btn"
            onClick={() => void refreshAudits()}
            disabled={loadingList}
          >
            <RefreshCw size={12} aria-hidden="true" />
            {loadingList
              ? locale === 'es'
                ? 'Actualizando…'
                : 'Refreshing…'
              : t.refreshCasesBtn}
          </button>
        </div>
      </div>

      {error && (
        <div style={{ padding: '8px 14px 0' }}>
          <div className="vw-alert-danger">{error}</div>
        </div>
      )}
      {actionNotice && (
        <div style={{ padding: '8px 14px 0' }}>
          <div className="vw-alert-success">{actionNotice}</div>
        </div>
      )}

      {/* Master-Detail Split */}
      <div className="vw-split">
        {/* LEFT PANE: URGENCY-SORTED AUDIT CASES */}
        <section className={`vw-pane-sidebar ${mobilePane !== 'cases' ? 'vw-mobile-hidden' : ''}`}>
          <div className="vw-pane-head">
            <div className="vw-pane-title">Invoice Audits ({audits.length})</div>
            <span className="muted">{locale === 'es' ? 'Por urgencia' : 'Urgency sorted'}</span>
          </div>

          <div className="vw-pane-scroll" style={{ padding: 0 }}>
            {audits.length === 0 ? (
              <div className="vw-empty-flat" style={{ padding: 16 }}>
                <VisualStateBadge state="empty" locale={locale} />
                <div className="muted">No invoice audits yet. Upload a PDF to start.</div>
                <button type="button" className="vw-btn vw-btn-primary vw-btn-sm" onClick={onGoToIntake}>
                  Go to Intake &amp; Upload
                </button>
              </div>
            ) : (
              <div className="vw-flat-list">
                {audits.map((a) => {
                  const isSelected = a.id === selectedAuditId;
                  const reval = getRevalidationBadge(a.revalidation_status, locale);
                  return (
                    <div
                      key={a.id}
                      role="button"
                      tabIndex={0}
                      className={`vw-flat-row is-clickable ${isSelected ? 'selected' : ''} ${
                        a.has_risk_lt_7d ? 'is-urgent' : ''
                      }`}
                      onClick={() => {
                        onSelectAuditId(a.id);
                        setMobilePane('inspector');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          onSelectAuditId(a.id);
                          setMobilePane('inspector');
                        }
                      }}
                    >
                      <div className="vw-list-top">
                        <span className="vw-list-title">{a.invoice_number ?? a.id.slice(0, 8)}</span>
                        <VisualStateBadge state={deriveAuditVisualState(a)} locale={locale} compact />
                      </div>
                      <div className="vw-list-meta">
                        <span>{a.vendor_name ?? 'Pending extraction'}</span>
                        <strong style={{ color: (a.total_delta_minor ?? 0) > 0 ? 'var(--amber)' : 'var(--text-1)' }}>
                          {formatUsdMinor(a.total_delta_minor)}
                        </strong>
                      </div>
                      <div className="vw-list-meta">
                        <span>
                          {a.billing_period_start ?? '—'} → {a.billing_period_end ?? '—'}
                        </span>
                        {allowTraces && (
                          <button
                            type="button"
                            className="vw-btn vw-btn-xs vw-btn-ghost"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenTrace(a.active_run_id, a.id);
                            }}
                          >
                            {locale === 'es' ? 'Traza IA' : 'Trace'}
                          </button>
                        )}
                      </div>
                      {reval && (
                        <div style={{ marginTop: 2 }}>
                          <span className={reval.cls}>{reval.label}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PANE: SELECTED CASE INSPECTOR */}
        <section className={`vw-pane ${mobilePane !== 'inspector' ? 'vw-mobile-hidden' : ''}`}>
          {/* 1. Clean Single Case Title Header (no repeated Billed/Expected/Delta numbers) */}
          <div className="vw-pane-head">
            <div className="vw-row">
              <button
                type="button"
                className="vw-btn vw-btn-xs vw-mobile-only"
                data-testid="back-to-cases-btn"
                onClick={() => setMobilePane('cases')}
              >
                <ArrowLeft size={12} aria-hidden="true" />
                {locale === 'es' ? 'Casos' : 'Cases'}
              </button>
              <div>
                <div className="vw-pane-title" style={{ fontSize: 14, textTransform: 'none', letterSpacing: 0 }}>
                  {fullDetail
                    ? `${fullDetail.audit.invoice_number ?? fullDetail.audit.id.slice(0, 8)} · ${
                        fullDetail.audit.vendor_name ?? 'Vendor'
                      }`
                    : t.view2Title}
                </div>
                <div className="vw-pane-sub">
                  {fullDetail
                    ? `${fullDetail.audit.billing_period_start ?? '—'} → ${
                        fullDetail.audit.billing_period_end ?? '—'
                      } · ${fullDetail.lines.length} ${
                        fullDetail.lines.length === 1 ? 'line item' : 'line items'
                      }`
                    : t.view2Subtitle}
                </div>
              </div>
            </div>

            {fullDetail && (
              <div className="vw-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <VisualStateBadge state={deriveAuditVisualState(fullDetail.audit)} locale={locale} />
                {(() => {
                  const reval = getRevalidationBadge(fullDetail.audit.revalidation_status, locale);
                  return reval ? <span className={reval.cls}>{reval.label}</span> : null;
                })()}
                {allowTraces && (
                  <button
                    type="button"
                    className="vw-btn vw-btn-xs vw-btn-ghost"
                    data-testid="case-open-trace-btn"
                    onClick={() => onOpenTrace(fullDetail.audit.active_run_id, fullDetail.audit.id)}
                  >
                    {locale === 'es' ? 'Ver traza IA' : 'Trace'}
                  </button>
                )}
                <button
                  type="button"
                  className="vw-btn vw-btn-primary vw-btn-xs"
                  data-testid="case-direct-evidence-btn"
                  onClick={() => {
                    if (activeTab === 'evidence' && previewUrl) {
                      setLightboxOpen(true);
                      return;
                    }
                    if (caseFinancials?.primaryFindingLine) {
                      setInspectedLine(caseFinancials.primaryFindingLine);
                    }
                    const rev = fullDetail.revisions[fullDetail.revisions.length - 1];
                    if (rev) setPreviewObjectId(rev.object_id);
                    selectCockpitTab('evidence');
                  }}
                >
                  <ExternalLink size={12} aria-hidden="true" />
                  {activeTab === 'evidence' && previewUrl
                    ? locale === 'es'
                      ? 'Ampliar PDF'
                      : 'Zoom PDF'
                    : t.openEvidenceBtn}
                </button>
              </div>
            )}
          </div>

          {/* 2. Single Source of Financial Truth: 5 Dynamic Indicators + Recovery Progress Bar */}
          {fullDetail && caseFinancials ? (
            <div data-testid="case-difference-summary">
              <div className="vw-metric-strip is-5">
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Total facturado' : 'Total invoiced'}
                  </span>
                  <span className="vw-metric-val" data-testid="case-metric-total-invoiced">
                    {formatUsdMinor(caseFinancials.totalInvoicedMinor)}
                  </span>
                </div>

                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Sobrecargo confirmado' : 'Confirmed overcharge'}
                  </span>
                  <span
                    className={`vw-metric-val ${
                      caseFinancials.confirmedOverchargeMinor > 0 ? 'is-danger' : 'is-green'
                    }`}
                    data-testid="case-metric-confirmed-overcharge"
                  >
                    {formatUsdMinor(caseFinancials.confirmedOverchargeMinor)}
                  </span>
                </div>

                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Recuperado' : 'Recovered'}
                  </span>
                  <span className="vw-metric-val is-green" data-testid="case-metric-recovered">
                    {formatUsdMinor(caseFinancials.recoveredMinor)}
                  </span>
                </div>

                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Saldo por recuperar' : 'Outstanding recovery'}
                  </span>
                  <span
                    className={`vw-metric-val ${
                      caseFinancials.outstandingRecoveryMinor > 0 ? 'is-amber' : 'is-green'
                    }`}
                    data-testid="case-metric-outstanding"
                  >
                    {formatUsdMinor(caseFinancials.outstandingRecoveryMinor)}
                  </span>
                </div>

                <div
                  className={`vw-metric-cell ${
                    caseFinancials.pendingVerificationMinor > 0 ? 'is-pending' : ''
                  }`}
                >
                  <span className="vw-metric-lbl">
                    {locale === 'es' ? 'Pendiente verificación' : 'Pending verification'}
                  </span>
                  <span
                    className={`vw-metric-val ${
                      caseFinancials.pendingVerificationMinor > 0 ? 'is-amber' : ''
                    }`}
                    data-testid="case-metric-pending"
                  >
                    {formatUsdMinor(caseFinancials.pendingVerificationMinor)}
                  </span>
                </div>
              </div>

              {/* Visual Recovery Progress Bar + Contract Citation */}
              <div className="vw-progress-wrap" data-testid="case-recovery-progress">
                <div className="vw-progress-header">
                  <span>
                    {locale === 'es' ? 'Progreso de recuperación:' : 'Recovery progress:'}{' '}
                    <strong>{caseFinancials.recoveryPct}%</strong>{' '}
                    <span className="muted">
                      ({formatUsdMinor(caseFinancials.recoveredMinor)} of{' '}
                      {formatUsdMinor(caseFinancials.recoveryBaseMinor)} confirmed)
                    </span>
                  </span>
                  <span className="muted">
                    {caseFinancials.primaryCitation
                      ? `${
                          caseFinancials.primaryCitation.page_number &&
                          !caseFinancials.primaryCitation.label.includes(
                            String(caseFinancials.primaryCitation.page_number)
                          )
                            ? `p. ${caseFinancials.primaryCitation.page_number} `
                            : ''
                        }${caseFinancials.primaryCitation.label}`
                      : ''}
                    {caseFinancials.pendingVerificationMinor > 0
                      ? `${caseFinancials.primaryCitation ? ' · ' : ''}${formatUsdMinor(
                          caseFinancials.pendingVerificationMinor
                        )} unverified excluded from claim`
                      : ''}
                    {caseFinancials.totalSurplusMinor > 0
                      ? ` · Surplus ${formatUsdMinor(caseFinancials.totalSurplusMinor)}`
                      : ''}
                  </span>
                </div>
                <div
                  className="vw-progress-track"
                  role="progressbar"
                  aria-valuenow={caseFinancials.recoveryPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="vw-progress-fill"
                    style={{ width: `${caseFinancials.recoveryPct}%` }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="vw-metric-strip">
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">{t.posibleLabel}</span>
                <span className="vw-metric-val is-amber">
                  {formatUsdMinor(portfolioBuckets.possible_minor)}
                </span>
              </div>
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">{t.validadoLabel}</span>
                <span className="vw-metric-val is-accent">
                  {formatUsdMinor(portfolioBuckets.validated_minor)}
                </span>
              </div>
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">{t.reclamadoLabel}</span>
                <span className="vw-metric-val">{formatUsdMinor(portfolioBuckets.reclaimed_minor)}</span>
              </div>
              <div className="vw-metric-cell">
                <span className="vw-metric-lbl">{t.abonadoLabel}</span>
                <span className="vw-metric-val is-green">
                  {formatUsdMinor(portfolioBuckets.credited_minor)}
                </span>
              </div>
            </div>
          )}

          {/* 3. Unmistakable Inline Case Sub-Tabs Directly Above Scroll Content (fixes Section 8) */}
          <div className="vw-case-tabs" role="tablist" aria-label={t.view2Title}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'lines'}
              data-testid="cases-tab-lines"
              className={`vw-case-tab ${activeTab === 'lines' ? 'active' : ''}`}
              onClick={() => selectCockpitTab('lines')}
            >
              <FileSearch size={14} aria-hidden="true" />
              {locale === 'es' ? 'Líneas y Hallazgos' : 'Lines & Findings'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'disputes'}
              data-testid="cases-tab-disputes"
              className={`vw-case-tab ${activeTab === 'disputes' ? 'active' : ''}`}
              onClick={() => selectCockpitTab('disputes')}
            >
              <Scale size={14} aria-hidden="true" />
              {locale === 'es' ? 'Disputas y Créditos' : 'Disputes & Credits'}
              {fullDetail && fullDetail.disputes.length > 0 ? ` (${fullDetail.disputes.length})` : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'evidence'}
              data-testid="cases-tab-evidence"
              className={`vw-case-tab ${activeTab === 'evidence' ? 'active' : ''}`}
              onClick={() => selectCockpitTab('evidence')}
            >
              <FileText size={14} aria-hidden="true" />
              {locale === 'es' ? 'PDF y Citas' : 'PDF & Citations'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'tariffs'}
              data-testid="cases-tab-tariffs"
              className={`vw-case-tab ${activeTab === 'tariffs' ? 'active' : ''}`}
              onClick={() => selectCockpitTab('tariffs')}
            >
              <TrendingUp size={14} aria-hidden="true" />
              {locale === 'es' ? 'Tarifas y Proyección' : 'Tariffs & Forecast'}
            </button>
          </div>

          {/* 4. Scrollable Active Tab Content (immediately visible at scrollTop=0) */}
          <div className="vw-pane-scroll" ref={inspectorScrollRef}>
            {fullDetail && ['queued', 'extracting', 'auditing'].includes(fullDetail.audit.status) && (
              <div className="vw-alert-info vw-row-between" role="status">
                <span>
                  {locale === 'es'
                    ? `Procesando expediente (${fullDetail.audit.status}): actualiza para ver los hallazgos completos.`
                    : `Processing case (${fullDetail.audit.status}): refresh cases to view completed findings.`}
                </span>
                <button
                  type="button"
                  className="vw-btn vw-btn-xs"
                  onClick={() => void refreshDetail(fullDetail.audit.id)}
                >
                  {t.refreshCasesBtn}
                </button>
              </div>
            )}

            {loadingDetail && <div className="muted">Loading case details…</div>}

            {/* SUB-TAB 1: LINES & FINDINGS */}
            <div className="vw-stack" hidden={activeTab !== 'lines'} data-testid="cases-panel-lines">
              {!fullDetail ? (
                <div className="vw-empty-flat" data-testid="lines-empty-state">
                  {activeSiteId &&
                  sites.some((s) => s.id === activeSiteId) &&
                  !audits.some((a) => a.site_id === activeSiteId)
                    ? `No invoice audits recorded for ${
                        sites.find((s) => s.id === activeSiteId)?.name ?? 'this site'
                      } yet. Select another site audit or upload an invoice in Home.`
                    : 'Select an invoice audit to inspect line items.'}
                </div>
              ) : (
                <>
                  {fullDetail.lines.length === 0 &&
                    !['queued', 'extracting', 'auditing'].includes(fullDetail.audit.status) && (
                      <div className="vw-alert-warn" role="status">
                        {locale === 'es'
                          ? `Sin datos suficientes para líneas (${fullDetail.audit.status}). Siguiente paso: revisar evidencia o actualizar caso.`
                          : `Insufficient line data (${fullDetail.audit.status}). Next step: review evidence or refresh case.`}
                      </div>
                    )}

                  <div className="vw-flat-list">
                    {sortedLines.map((line) => {
                      const finding = findFindingForLine(line.id);
                      const link = findLinkForLine(line.id);
                      const isUrgent =
                        line.deadline_status === 'risk_lt_7d' ||
                        line.deadline_status === 'uncertain_deadline';
                      const canCheckFinding =
                        finding && finding.status === 'validated' && !line.abstained;
                      const primaryCitation = line.citations[0];

                      return (
                        <div
                          key={line.id}
                          className={`vw-flat-row ${isUrgent ? 'is-urgent' : ''}`}
                        >
                          <div className="vw-row-between">
                            <div className="vw-row">
                              {finding && (
                                <input
                                  type="checkbox"
                                  disabled={!canCheckFinding}
                                  checked={selectedFindingIds.includes(finding.id)}
                                  onChange={(e) => {
                                    setSelectedFindingIds((prev) =>
                                      e.target.checked
                                        ? [...prev, finding.id]
                                        : prev.filter((id) => id !== finding.id)
                                    );
                                  }}
                                  aria-label={`Select finding ${finding.finding_code}`}
                                />
                              )}
                              <div>
                                <strong>{line.description}</strong>
                                <div className="muted">
                                  Line #{line.line_number} · {line.stream}
                                  {primaryCitation
                                    ? ` · ${primaryCitation.label}${
                                        primaryCitation.page_number
                                          ? ` (p. ${primaryCitation.page_number})`
                                          : ''
                                      }`
                                    : ''}
                                </div>
                              </div>
                            </div>

                            {line.abstained ? (
                              <span className="badge-warn">
                                <AlertTriangle size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                                {locale === 'es' ? 'Pendiente verificación' : 'Pending verification'}
                              </span>
                            ) : (line.delta_minor ?? 0) > 0 ? (
                              <span className="badge-danger">
                                {locale === 'es' ? 'Sobrecargo' : 'Overcharge'}{' '}
                                {formatUsdMinor(line.delta_minor)}
                              </span>
                            ) : (
                              <span className="badge-success">
                                <CheckCircle2 size={11} aria-hidden="true" style={{ marginRight: 4 }} />
                                Verified
                              </span>
                            )}
                          </div>

                          <div className="vw-row-between" style={{ gap: 10 }}>
                            <div className="vw-inline-kv">
                              <span>
                                Billed <strong>{formatUsdMinor(line.billed_minor)}</strong>
                              </span>
                              {line.abstained ? (
                                <span>
                                  Status:{' '}
                                  <strong style={{ color: 'var(--amber)' }}>
                                    {locale === 'es' ? 'Pendiente verificación' : 'Pending verification'}
                                  </strong>
                                </span>
                              ) : (
                                <>
                                  <span>
                                    Expected{' '}
                                    <strong>
                                      {line.expected_minor === null
                                        ? '—'
                                        : formatUsdMinor(line.expected_minor)}
                                    </strong>
                                  </span>
                                  {(line.delta_minor ?? 0) > 0 && (
                                    <span>
                                      Confirmed overcharge{' '}
                                      <strong style={{ color: 'var(--red)' }}>
                                        {formatUsdMinor(line.delta_minor)}
                                      </strong>
                                    </span>
                                  )}
                                </>
                              )}
                            </div>

                            <div className="vw-row">
                              {link && link.match_status === 'AMBIGUOUS' && (
                                <button
                                  type="button"
                                  className="vw-btn vw-btn-warn vw-btn-xs"
                                  onClick={() => {
                                    setResolvingLink(link);
                                    setResolveStatus('MATCHED');
                                    setResolvePhotoId(link.candidate_ids[0] ?? '');
                                    setResolveTicketId('');
                                  }}
                                >
                                  Resolve Ambiguous
                                </button>
                              )}
                              <button
                                type="button"
                                className="vw-btn vw-btn-secondary vw-btn-xs"
                                onClick={() => {
                                  setInspectedLine(line);
                                  const rev = fullDetail.revisions[fullDetail.revisions.length - 1];
                                  if (rev) setPreviewObjectId(rev.object_id);
                                  selectCockpitTab('evidence');
                                }}
                              >
                                Steps &amp; PDF
                              </button>
                            </div>
                          </div>

                          {line.abstained && (
                            <div className="muted" style={{ color: 'var(--amber)' }}>
                              {formatAbstentionSummary(line.abstention_reason, locale)}
                            </div>
                          )}

                          <details className="vw-disclosure">
                            <summary>Details &amp; traceability</summary>
                            <div className="vw-disclosure-body">
                              <div className="vw-inline-kv">
                                <span>
                                  Rule: <code>{line.rule_id ?? '—'}</code>
                                </span>
                                <span>
                                  Evidence: <code>{line.evidence_status}</code>
                                </span>
                                <span>
                                  Deadline: <code>{line.eligibility_deadline ?? line.deadline_status}</code>
                                </span>
                                <span>
                                  Finding:{' '}
                                  <code>
                                    {finding ? `${finding.finding_code} (${finding.status})` : 'none'}
                                  </code>
                                </span>
                              </div>
                              {line.abstained && line.abstention_reason && (
                                <div className="muted mono">
                                  Abstention reason: {line.abstention_reason}
                                </div>
                              )}
                            </div>
                          </details>
                        </div>
                      );
                    })}
                  </div>

                  {allowCreateDispute && fullDetail.findings.some((f) => f.status === 'validated') && (
                    <form onSubmit={handleCreateDispute} className="vw-section-block">
                      <div className="vw-row-between">
                        <h3 className="vw-card-title">
                          Create Dispute Draft ({selectedFindingIds.length} selected)
                        </h3>
                      </div>
                      <div className="vw-grid-3">
                        <label className="vw-field">
                          <span>Recipient Email</span>
                          <input
                            type="email"
                            className="vw-input"
                            value={newDisputeEmail}
                            onChange={(e) => setNewDisputeEmail(e.target.value)}
                          />
                        </label>
                        <label className="vw-field">
                          <span>Channel</span>
                          <select
                            className="vw-select"
                            value={newDisputeChannel}
                            onChange={(e) => setNewDisputeChannel(e.target.value as RecipientChannel)}
                          >
                            <option value="local_mailbox">local_mailbox (Simulated)</option>
                            <option value="email">email</option>
                            <option value="whatsapp">whatsapp</option>
                            <option value="voice_sim">voice_sim (Simulated)</option>
                            <option value="manual_export">manual_export</option>
                          </select>
                        </label>
                        <label className="vw-field">
                          <span>Requested Action</span>
                          <input
                            type="text"
                            className="vw-input"
                            value={requestedActionText}
                            onChange={(e) => setRequestedActionText(e.target.value)}
                          />
                        </label>
                      </div>
                      <div>
                        <button
                          type="submit"
                          className="vw-btn vw-btn-primary"
                          disabled={selectedFindingIds.length === 0}
                        >
                          Create Dispute Draft
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>

            {/* SUB-TAB 2: DISPUTES & CREDITS */}
            <div className="vw-stack" hidden={activeTab !== 'disputes'} data-testid="cases-panel-disputes">
              {!fullDetail || fullDetail.disputes.length === 0 ? (
                <div className="vw-empty-flat" data-testid="disputes-empty-state">
                  {!fullDetail
                    ? activeSiteId &&
                      sites.some((s) => s.id === activeSiteId) &&
                      !audits.some((a) => a.site_id === activeSiteId)
                      ? `No disputes or reconciled credits recorded for ${
                          sites.find((s) => s.id === activeSiteId)?.name ?? 'this site'
                        } yet.`
                      : 'Select an invoice audit to view disputes and reconciled credits.'
                    : 'No disputes or reconciled credits for this audit yet. Select validated findings in “Lines & Findings” to draft one.'}
                </div>
              ) : (
                <div className="vw-flat-list">
                  {fullDetail.disputes.map((d) => {
                    const remaining = Math.max(0, d.claimed_minor - d.credited_minor);
                    const pct =
                      d.claimed_minor > 0
                        ? Math.min(100, Math.round((d.credited_minor / d.claimed_minor) * 100))
                        : 0;
                    const canSendOrRecord = [
                      'sent',
                      'delivery_unknown',
                      'acknowledged',
                      'credited_partial',
                    ].includes(d.status);

                    return (
                      <div key={d.id} className="vw-flat-row">
                        <div className="vw-row-between">
                          <div>
                            <strong>Dispute #{d.id.slice(0, 8)}</strong>
                            <div className="muted">
                              Channel: {d.recipient_channel}
                              {d.recipient_email ? ` · ${d.recipient_email}` : ''}
                            </div>
                          </div>
                          <VisualStateBadge state={deriveDisputeVisualState(d)} locale={locale} />
                        </div>

                        <div className="vw-metric-strip is-3" style={{ borderRadius: 6, border: '1px solid var(--border)' }}>
                          <div className="vw-metric-cell">
                            <span className="vw-metric-lbl">Claimed</span>
                            <span className="vw-metric-val">{formatUsdMinor(d.claimed_minor)}</span>
                          </div>
                          <div className="vw-metric-cell">
                            <span className="vw-metric-lbl">Recovered</span>
                            <span className="vw-metric-val is-green">{formatUsdMinor(d.credited_minor)}</span>
                          </div>
                          <div className="vw-metric-cell">
                            <span className="vw-metric-lbl">Outstanding balance</span>
                            <span className={`vw-metric-val ${remaining > 0 ? 'is-amber' : 'is-green'}`}>
                              {formatUsdMinor(remaining)}
                            </span>
                            {d.surplus_minor > 0 && (
                              <span className="vw-metric-note">
                                Surplus: {formatUsdMinor(d.surplus_minor)}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="vw-progress-track" style={{ marginTop: 2 }}>
                          <div className="vw-progress-fill" style={{ width: `${pct}%` }} />
                        </div>

                        {d.denial_reason && (
                          <div className="vw-alert-danger">Carrier denial: {d.denial_reason}</div>
                        )}

                        <div className="vw-row-between" style={{ marginTop: 4 }}>
                          <div className="vw-row">
                            {allowApprove && d.status === 'ready' && (
                              <button
                                type="button"
                                className="vw-btn vw-btn-primary vw-btn-sm"
                                onClick={() => {
                                  setApprovingDispute(d);
                                  setApproveEmail(d.recipient_email ?? '');
                                  setApproveChannel(d.recipient_channel);
                                }}
                              >
                                Approve &amp; Queue
                              </button>
                            )}
                            {allowCredits && canSendOrRecord && (
                              <button
                                type="button"
                                className="vw-btn vw-btn-primary vw-btn-sm"
                                onClick={() => {
                                  setCreditDispute(d);
                                  setCreditLineId(d.package_payload.lines[0]?.line_id ?? '');
                                  setCreditAmountDollars((remaining / 100).toFixed(2));
                                }}
                              >
                                Record Credit
                              </button>
                            )}
                            {allowApprove && canSendOrRecord && (
                              <button
                                type="button"
                                className="vw-btn vw-btn-ghost vw-btn-sm"
                                style={{ color: 'var(--red)' }}
                                onClick={() => setDenyingDispute(d)}
                              >
                                Log Denial
                              </button>
                            )}
                          </div>

                          <details className="vw-disclosure">
                            <summary>Technical integrity details</summary>
                            <div className="vw-disclosure-body mono">
                              <div>
                                Rev {d.revision_number} · v{d.expected_version} · Status: {d.status}
                              </div>
                              <div style={{ wordBreak: 'break-all' }}>
                                Digest SHA-256: {d.package_digest}
                              </div>
                            </div>
                          </details>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* SUB-TAB 3: PDF & CITATIONS (Prioritize Document + Clear Clauses) */}
            <div className="vw-stack" hidden={activeTab !== 'evidence'} data-testid="cases-panel-evidence">
              {!fullDetail ? (
                <div className="vw-empty-flat">
                  Select an invoice audit to inspect the source document and cited clauses.
                </div>
              ) : (
                <div className="vw-evidence-split">
                  {/* Left: Cited Contract Clauses & Clear Rationale */}
                  <div className="vw-stack">
                    {fullDetail.lines.length > 1 && (
                      <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        {fullDetail.lines.map((ln) => (
                          <button
                            key={ln.id}
                            type="button"
                            className={`vw-btn vw-btn-xs ${
                              inspectedLine?.id === ln.id ? 'vw-btn-primary' : 'vw-btn-ghost'
                            }`}
                            onClick={() => setInspectedLine(ln)}
                          >
                            Line #{ln.line_number}: {ln.description.slice(0, 22)}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="vw-section-block" style={{ borderTop: 'none', paddingTop: 0 }}>
                      <div className="vw-row-between">
                        <h3 className="vw-card-title">
                          {locale === 'es' ? 'Cláusulas y fundamento' : 'Contract Citations & Rationale'}
                          {inspectedLine ? ` — Line #${inspectedLine.line_number}` : ''}
                        </h3>
                      </div>

                      {inspectedLine ? (
                        <>
                          {inspectedLine.citations.length > 0 ? (
                            <div className="vw-flat-list">
                              {inspectedLine.citations.map((cit, idx) => (
                                <div key={`${cit.source_id}-${idx}`} className="vw-flat-row">
                                  <div className="vw-row-between">
                                    <strong>{cit.label}</strong>
                                    {cit.page_number && (
                                      <span className="badge-info">p. {cit.page_number}</span>
                                    )}
                                  </div>
                                  {cit.clause_text && (
                                    <div style={{ fontSize: 13, color: 'var(--text-1)' }}>
                                      “{cit.clause_text}”
                                    </div>
                                  )}
                                  <div className="muted">Source: {cit.source_type}</div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="muted">No contract citations linked to this line item.</div>
                          )}

                          <div className="vw-section-block">
                            <h4 className="vw-card-title" style={{ fontSize: 12.5 }}>
                              {locale === 'es' ? 'Pasos de cálculo' : 'Calculation Breakdown'}
                            </h4>
                            <ol style={{ paddingLeft: 18, margin: 0, fontSize: 12.5, lineHeight: 1.5 }}>
                              {inspectedLine.calculation_steps.map((st) => (
                                <li key={st.step_index} style={{ marginBottom: 4 }}>
                                  <strong>{st.label}:</strong> {String(st.output_value)} {st.unit ?? ''}{' '}
                                  <span className="muted mono">({st.formula})</span>
                                </li>
                              ))}
                            </ol>
                          </div>
                        </>
                      ) : (
                        <div className="muted">Select a line item to view contract clauses and breakdown.</div>
                      )}

                      <details className="vw-disclosure">
                        <summary>Technical manifest &amp; rule metadata</summary>
                        <div className="vw-disclosure-body">
                          {inspectedLine && (
                            <div className="muted">
                              Rule ID: <code>{inspectedLine.rule_id ?? '—'}</code>
                            </div>
                          )}
                          <pre className="vw-pre">
                            {JSON.stringify(fullDetail.audit.calculation_manifest, null, 2)}
                          </pre>
                        </div>
                      </details>
                    </div>
                  </div>

                  {/* Right: Original Document Viewer */}
                  <div className="vw-stack">
                    <div className="vw-row-between">
                      <h3 className="vw-card-title">Original Invoice / Sanitized Document</h3>
                      {previewObjectId && (
                        <div className="vw-row">
                          <button
                            type="button"
                            className="vw-btn vw-btn-xs vw-btn-ghost"
                            disabled={previewLoading}
                            onClick={() => void refreshPreviewUrl(previewObjectId)}
                          >
                            Refresh
                          </button>
                          <button
                            type="button"
                            className="vw-btn vw-btn-secondary vw-btn-xs"
                            disabled={!previewUrl}
                            onClick={() => setLightboxOpen(true)}
                          >
                            Fullscreen
                          </button>
                          <button
                            type="button"
                            className="vw-btn vw-btn-primary vw-btn-xs"
                            disabled={downloadingObject}
                            onClick={() => void handleDownloadObject(previewObjectId)}
                          >
                            <Download size={12} aria-hidden="true" />
                            Download
                          </button>
                        </div>
                      )}
                    </div>

                    {fullDetail.revisions.length > 1 && (
                      <div className="vw-row">
                        {fullDetail.revisions.map((rev) => (
                          <button
                            key={rev.id}
                            type="button"
                            className={`vw-btn vw-btn-xs ${
                              previewObjectId === rev.object_id ? 'vw-btn-primary' : 'vw-btn-ghost'
                            }`}
                            onClick={() => setPreviewObjectId(rev.object_id)}
                          >
                            Revision {rev.revision_number}
                          </button>
                        ))}
                      </div>
                    )}

                    {previewLoading ? (
                      <div className="muted">Loading signed preview…</div>
                    ) : previewError ? (
                      <div className="vw-alert-danger">{previewError}</div>
                    ) : previewUrl ? (
                      <iframe title="Original Document Preview" src={previewUrl} className="vw-doc-frame" />
                    ) : (
                      <div className="muted">Preview URL unavailable.</div>
                    )}

                    {fullDetail.revisions.length > 0 && (
                      <details className="vw-disclosure">
                        <summary>Document revision SHA-256 hashes</summary>
                        <div className="vw-disclosure-body mono">
                          {fullDetail.revisions.map((rev) => (
                            <div key={rev.id}>
                              Rev {rev.revision_number}: {rev.object_sha256}
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* SUB-TAB 4: TARIFFS & PROSPECTIVE RESIZING */}
            <div className="vw-stack" hidden={activeTab !== 'tariffs'} data-testid="cases-panel-tariffs">
              {(() => {
                const bestWeekly = resizingSimulation.best_candidate?.total_weekly_cy ?? 0;
                const currentWeekly = Math.max(0.1, resizingSimulation.current_weekly_cy);
                const maxScale = Math.max(currentWeekly, bestWeekly, 1);
                const currentBarPct = Math.round((currentWeekly / maxScale) * 100);
                const bestBarPct = Math.round((bestWeekly / maxScale) * 100);
                const annualSavingsMinor =
                  portfolioBuckets.prospective_annual_minor ||
                  resizingSimulation.best_candidate?.prospective_annual_minor ||
                  0;

                return (
                  <div className="vw-stack">
                    <div className="vw-row-between">
                      <div>
                        <h3 className="vw-card-title">{t.prospectiveCardTitle}</h3>
                        <div className="muted">{t.prospectiveDisclaimer}</div>
                      </div>
                      {resizingSimulation.is_proxy_rate && (
                        <span className="badge-warn">PROSPECTIVE ESTIMATE — SEPARATE FROM RECOVERY</span>
                      )}
                    </div>

                    <div className="vw-metric-strip" style={{ border: '1px solid var(--border)', borderRadius: 6 }}>
                      <div className="vw-metric-cell">
                        <span className="vw-metric-lbl">{t.prospectiveAnnualLabel}</span>
                        <span className="vw-metric-val is-accent">
                          {formatUsdMinor(annualSavingsMinor)}
                        </span>
                      </div>
                      <div className="vw-metric-cell">
                        <span className="vw-metric-lbl">Monthly savings</span>
                        <span className="vw-metric-val is-green">
                          {resizingSimulation.best_candidate
                            ? formatUsdMinor(resizingSimulation.best_candidate.monthly_savings_minor)
                            : '—'}
                        </span>
                      </div>
                      <div className="vw-metric-cell">
                        <span className="vw-metric-lbl">Current weekly</span>
                        <span className="vw-metric-val">{resizingSimulation.current_weekly_cy} CY</span>
                      </div>
                      <div className="vw-metric-cell">
                        <span className="vw-metric-lbl">Recommended weekly</span>
                        <span className="vw-metric-val">
                          {resizingSimulation.best_candidate
                            ? `${resizingSimulation.best_candidate.total_weekly_cy} CY`
                            : '—'}
                        </span>
                      </div>
                    </div>

                    {/* Visual Capacity Comparison Chart */}
                    <div className="vw-bar-chart" aria-label="Service capacity comparison">
                      <div className="vw-bar-row">
                        <div className="vw-bar-meta">
                          <span>Current Contracted Capacity</span>
                          <strong>{resizingSimulation.current_weekly_cy} CY / week</strong>
                        </div>
                        <div className="vw-bar-track">
                          <div className="vw-bar-fill" style={{ width: `${currentBarPct}%` }} />
                        </div>
                      </div>
                      <div className="vw-bar-row">
                        <div className="vw-bar-meta">
                          <span>Recommended Right-Sized Capacity</span>
                          <strong>
                            {resizingSimulation.best_candidate
                              ? `${resizingSimulation.best_candidate.total_weekly_cy} CY / week`
                              : '—'}
                          </strong>
                        </div>
                        <div className="vw-bar-track">
                          <div
                            className="vw-bar-fill is-recommended"
                            style={{ width: `${bestBarPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className="vw-section-block">
                <div className="vw-row-between">
                  <h3 className="vw-card-title">Municipal Tariff Snapshots</h3>
                  {allowTariffSync && (
                    <button
                      type="button"
                      className="vw-btn vw-btn-secondary vw-btn-sm"
                      onClick={() => void handleTariffSync()}
                    >
                      Sync Public Tariffs
                    </button>
                  )}
                </div>

                {tariffs.length === 0 ? (
                  <div className="muted">No tariff snapshots loaded.</div>
                ) : (
                  <div className="vw-flat-list">
                    {tariffs.map((snap) => (
                      <div key={snap.id} className="vw-flat-row">
                        <div className="vw-row-between">
                          <div>
                            <strong>
                              {snap.jurisdiction} ({snap.customer_class})
                            </strong>
                            <div className="muted">
                              {snap.effective_from} → {snap.effective_to ?? 'open'} ·{' '}
                              {snap.is_live ? 'Live tariff' : 'Cached'}
                            </div>
                          </div>
                          <div className="vw-row">
                            <span className="badge-info">{snap.status}</span>
                            {allowTariffPublish && snap.status === 'candidate' && (
                              <button
                                type="button"
                                className="vw-btn vw-btn-primary vw-btn-xs"
                                onClick={() => void handlePublishTariff(snap.id)}
                              >
                                Publish Snapshot
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* LIGHTBOX */}
      <DocumentLightbox
        open={lightboxOpen}
        title={fullDetail?.audit.invoice_number ?? 'Original Document'}
        url={previewUrl}
        mimeType="application/pdf"
        locale={locale}
        onClose={() => setLightboxOpen(false)}
      />

      {/* MODALS */}
      {resolvingLink && (
        <div className="modal-bg">
          <form onSubmit={handleResolveEvidenceLink} className="modal-box">
            <div className="modal-head">
              <div>
                <div className="modal-kicker">3-WAY MATCH</div>
                <h2>Resolve Ambiguous Link</h2>
              </div>
              <button type="button" className="btn-x" onClick={() => setResolvingLink(null)}>
                ✕
              </button>
            </div>
            <div className="modal-body vw-stack">
              <div className="muted">Link ID: <code>{resolvingLink.id}</code></div>
              <label className="vw-field">
                <span>Target Match Status</span>
                <select
                  className="vw-select"
                  value={resolveStatus}
                  onChange={(e) =>
                    setResolveStatus(
                      e.target.value as
                        | 'MATCHED'
                        | 'PARTIAL'
                        | 'CONTRADICTORY'
                        | 'BLOCKED_OUT_OF_SCOPE'
                    )
                  }
                >
                  <option value="MATCHED">MATCHED</option>
                  <option value="PARTIAL">PARTIAL</option>
                  <option value="CONTRADICTORY">CONTRADICTORY</option>
                  <option value="BLOCKED_OUT_OF_SCOPE">BLOCKED_OUT_OF_SCOPE</option>
                </select>
              </label>
              <label className="vw-field">
                <span>Selected Photo Evidence ID (optional)</span>
                <input
                  type="text"
                  className="vw-input"
                  value={resolvePhotoId}
                  onChange={(e) => setResolvePhotoId(e.target.value)}
                />
              </label>
              <label className="vw-field">
                <span>Selected Weight Ticket ID (optional)</span>
                <input
                  type="text"
                  className="vw-input"
                  value={resolveTicketId}
                  onChange={(e) => setResolveTicketId(e.target.value)}
                />
              </label>
              <label className="vw-field">
                <span>Resolution Reason (required)</span>
                <input
                  type="text"
                  className="vw-input"
                  required
                  value={resolveReason}
                  onChange={(e) => setResolveReason(e.target.value)}
                />
              </label>
              <div className="vw-row">
                <button type="submit" className="vw-btn vw-btn-primary">
                  Confirm Resolution
                </button>
                <button type="button" className="vw-btn" onClick={() => setResolvingLink(null)}>
                  Cancel
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {approvingDispute && (
        <div className="modal-bg">
          <form onSubmit={handleApproveDispute} className="modal-box">
            <div className="modal-head">
              <div>
                <div className="modal-kicker">APPROVAL</div>
                <h2>Approve Dispute Package</h2>
              </div>
              <button type="button" className="btn-x" onClick={() => setApprovingDispute(null)}>
                ✕
              </button>
            </div>
            <div className="modal-body vw-stack">
              <ProofBadges
                items={[
                  { label: `CLAIMED ${formatUsdMinor(approvingDispute.claimed_minor)}`, tone: 'ok' },
                  { label: `v${approvingDispute.expected_version}`, tone: 'ok' },
                  { label: 'DIGEST SEALED', tone: 'ok' },
                ]}
              />
              <details className="vw-disclosure">
                <summary>Package integrity digest (SHA-256)</summary>
                <div className="vw-disclosure-body mono" style={{ wordBreak: 'break-all' }}>
                  {approvingDispute.package_digest}
                </div>
              </details>
              <label className="vw-field">
                <span>Recipient Email</span>
                <input
                  type="email"
                  className="vw-input"
                  value={approveEmail}
                  onChange={(e) => setApproveEmail(e.target.value)}
                />
              </label>
              <label className="vw-field">
                <span>Channel</span>
                <select
                  className="vw-select"
                  value={approveChannel}
                  onChange={(e) => setApproveChannel(e.target.value as RecipientChannel)}
                >
                  <option value="local_mailbox">local_mailbox</option>
                  <option value="email">email</option>
                  <option value="whatsapp">whatsapp</option>
                  <option value="voice_sim">voice_sim</option>
                  <option value="manual_export">manual_export</option>
                </select>
              </label>
              <div className="vw-row">
                <button type="submit" className="vw-btn vw-btn-primary">
                  Approve &amp; Enqueue Outbox
                </button>
                <button type="button" className="vw-btn" onClick={() => setApprovingDispute(null)}>
                  Cancel
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {creditDispute && (
        <div className="modal-bg">
          <form onSubmit={handleRecordCredit} className="modal-box">
            <div className="modal-head">
              <div>
                <div className="modal-kicker">CREDIT RECONCILIATION</div>
                <h2>Reconcile Credit Payment</h2>
              </div>
              <button type="button" className="btn-x" onClick={() => setCreditDispute(null)}>
                ✕
              </button>
            </div>
            <div className="modal-body vw-stack">
              <div className="muted">
                Claimed: {formatUsdMinor(creditDispute.claimed_minor)} · Credited:{' '}
                {formatUsdMinor(creditDispute.credited_minor)}.
              </div>
              <label className="vw-field">
                <span>Proof Reference</span>
                <input
                  type="text"
                  className="vw-input"
                  required
                  value={creditProofRef}
                  onChange={(e) => setCreditProofRef(e.target.value)}
                  placeholder="CM-2026-1004"
                />
              </label>
              <label className="vw-field">
                <span>Proof Object ID (optional UUID)</span>
                <input
                  type="text"
                  className="vw-input"
                  value={creditProofObjectId}
                  onChange={(e) => setCreditProofObjectId(e.target.value)}
                />
              </label>
              <label className="vw-field">
                <span>Credit Amount (USD $)</span>
                <input
                  type="number"
                  className="vw-input"
                  step="0.01"
                  min="0.01"
                  required
                  value={creditAmountDollars}
                  onChange={(e) => setCreditAmountDollars(e.target.value)}
                />
              </label>
              {creditDispute.package_payload.lines.length > 0 && (
                <label className="vw-field">
                  <span>Primary Invoice Line</span>
                  <select
                    className="vw-select"
                    value={creditLineId}
                    onChange={(e) => setCreditLineId(e.target.value)}
                  >
                    {creditDispute.package_payload.lines.map((ln) => (
                      <option key={ln.line_id} value={ln.line_id}>
                        Line #{ln.line_number}: {ln.description}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="vw-row">
                <button type="submit" className="vw-btn vw-btn-primary">
                  Reconcile Credit
                </button>
                <button type="button" className="vw-btn" onClick={() => setCreditDispute(null)}>
                  Cancel
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {denyingDispute && (
        <div className="modal-bg">
          <form onSubmit={handleDenyDispute} className="modal-box">
            <div className="modal-head">
              <div>
                <div className="modal-kicker">DISPUTE DENIAL</div>
                <h2>Log Carrier Denial</h2>
              </div>
              <button type="button" className="btn-x" onClick={() => setDenyingDispute(null)}>
                ✕
              </button>
            </div>
            <div className="modal-body vw-stack">
              <label className="vw-field">
                <span>Denial Reason</span>
                <textarea
                  className="vw-textarea"
                  required
                  rows={3}
                  value={denialReason}
                  onChange={(e) => setDenialReason(e.target.value)}
                />
              </label>
              <div className="vw-row">
                <button type="submit" className="vw-btn vw-btn-danger">
                  Record Denial
                </button>
                <button type="button" className="vw-btn" onClick={() => setDenyingDispute(null)}>
                  Cancel
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

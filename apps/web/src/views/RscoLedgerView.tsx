import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  Recycle,
  RefreshCw,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import {
  canEditRsco,
  canExportReports,
  type AuthMeResponse,
  type CreateReportResponse,
  type DepositBondClaimDto,
  type EsgFramework,
  type Site,
  type WasteStream,
  type WeightTicket,
  type WeightUnit,
} from '@veriwaste/contracts';
import {
  computeMassDiversion,
  computeWeeklyCy,
  convertWeightToKg,
  evaluateRscoAccount,
  evaluateSb1383Compliance,
  evaluateSb54Watch,
  evaluateTrueV2Readiness,
  RSCO_CONTAMINATION_THRESHOLDS_PCT,
} from '@veriwaste/domain';
import type { ShellActionEvent } from '../App';
import { apiClient, ApiClientError, type ExtendedRscoSummary } from '../api/client';
import type { AiStripStatus } from '../components/AiStatusStrip';
import type { ActivityFeedItem } from '../components/SlideOverDrawer';
import { VisualStateBadge } from '../components/VisualStateBadge';
import {
  getMaterialLabel,
  MATERIAL_CATALOG,
  TRANSLATIONS,
  type Locale,
} from '../i18n/translations';
import { formatUnitValue } from '../utils/format';

type RscoTab = 'overview' | 'tickets' | 'deposits' | 'reports';

interface RscoLedgerViewProps {
  session: AuthMeResponse;
  locale: Locale;
  sites: Site[];
  selectedSiteId: string;
  onSelectSiteId: (siteId: string) => void;
  initialSummary?: ExtendedRscoSummary | null;
  initialClaims?: DepositBondClaimDto[];
  navigationRequest?: {
    tab: RscoTab;
    nonce: number;
    dateFilter?: string;
    highlightTicketIds?: string[];
  } | null;
  onTasksChanged?: (openCount: number) => void;
  onBackToMore?: () => void;
  shellAction?: ShellActionEvent;
  onAiStatus?: (status: AiStripStatus, citations?: ActivityFeedItem['citations']) => void;
}

export function RscoLedgerView({
  session,
  locale,
  sites,
  selectedSiteId,
  onSelectSiteId,
  initialSummary = null,
  initialClaims = [],
  navigationRequest = null,
  onTasksChanged,
  onBackToMore,
  shellAction,
  onAiStatus,
}: RscoLedgerViewProps) {
  const t = TRANSLATIONS[locale];
  const allowEditRsco = canEditRsco(session.role);
  const allowExport = canExportReports(session.role);
  const allowDeposits =
    session.role === 'admin_smartwaste' ||
    session.role === 'client_cfo' ||
    session.role === 'zwf_partner';

  const [activeTab, setActiveTab] = useState<RscoTab>('overview');
  const stageScrollRef = useRef<HTMLDivElement | null>(null);

  function selectRscoTab(next: RscoTab) {
    setActiveTab(next);
    if (stageScrollRef.current && typeof stageScrollRef.current.scrollTo === 'function') {
      stageScrollRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  const selectedSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) ?? sites[0] ?? null,
    [sites, selectedSiteId]
  );

  const defaultPeriodEnd = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return today > '2026-10-31' ? today : '2026-10-31';
  }, []);
  const [periodStart, setPeriodStart] = useState('2026-10-01');
  const [periodEnd, setPeriodEnd] = useState(defaultPeriodEnd);
  const [streamFilter, setStreamFilter] = useState<'all' | 'trash' | 'recycling' | 'compost'>('all');
  const [highlightedTicketIds, setHighlightedTicketIds] = useState<string[]>([]);
  const [activeWatchdogDate, setActiveWatchdogDate] = useState<string | null>(null);
  const [framework, setFramework] = useState<EsgFramework>('TRUE_V2');

  const [summary, setSummary] = useState<ExtendedRscoSummary | null>(initialSummary);
  const [localAddedTickets, setLocalAddedTickets] = useState<WeightTicket[]>([]);
  const [reportResult, setReportResult] = useState<CreateReportResponse | null>(null);
  const [signExport, setSignExport] = useState(false);
  const [downloadingReport, setDownloadingReport] = useState(false);
  const [openingArtifactId, setOpeningArtifactId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [ticketNumber, setTicketNumber] = useState('');
  const [haulerName, setHaulerName] = useState('Recology SF');
  const [wtMaterialCode, setWtMaterialCode] = useState('CARDBOARD_CLEAN');
  const [wtStream, setWtStream] = useState<WasteStream>('recycling');
  const [rawWeight, setRawWeight] = useState('600');
  const [rawUnit, setRawUnit] = useState<WeightUnit>('kg');
  const [destFacility, setDestFacility] = useState('Recology Pier 96 MRF');
  const [destVerified, setDestVerified] = useState(false);
  const [destEvidenceObjectId, setDestEvidenceObjectId] = useState('');
  const [wtVerifiedTreatment, setWtVerifiedTreatment] = useState('');
  const [wtDestVerifiedRef, setWtDestVerifiedRef] = useState('');
  const [allocMethod, setAllocMethod] = useState<'measured' | 'prorated' | 'estimated'>('measured');
  const [transferDate, setTransferDate] = useState('2026-10-15');
  const [manifestRef, setManifestRef] = useState('');

  const [verifyTicketId, setVerifyTicketId] = useState('');
  const [verifyDestFacility, setVerifyDestFacility] = useState('Recology Pier 96 MRF');
  const [verifyTreatment, setVerifyTreatment] = useState('recycling_mrf');
  const [verifyRef, setVerifyRef] = useState('');
  const [verifyEvidenceObjectId, setVerifyEvidenceObjectId] = useState('');

  const [depositClaims, setDepositClaims] = useState<DepositBondClaimDto[]>(initialClaims);
  const [claimCode, setClaimCode] = useState('DEP-2026-Q4');
  const [claimPotentialMinor, setClaimPotentialMinor] = useState('25000');
  const [selectedClaimTicketIds, setSelectedClaimTicketIds] = useState<string[]>([]);
  const [reconcileDrafts, setReconcileDrafts] = useState<
    Record<
      string,
      {
        payment_proof_object_id: string;
        payment_proof_ref: string;
        received_amount_minor: string;
        last_surplus_minor?: number;
        last_idempotent_replay?: boolean;
      }
    >
  >({});

  const [caShift, setCaShift] = useState('AM');
  const [caStream, setCaStream] = useState<WasteStream>('compost');
  const [caIssueType, setCaIssueType] = useState('contamination_threshold_exceeded');
  const [caMaterialCode, setCaMaterialCode] = useState('CONTAM_GLASS_IN_COMPOST');
  const [caAssignedTo, setCaAssignedTo] = useState('Kitchen Shift Lead');
  const [caInstruction, setCaInstruction] = useState(
    locale === 'es'
      ? 'Retirar vidrio del contenedor de compost antes del retiro y reforzar señalización.'
      : 'Remove glass from compost bin prior to pickup and brief kitchen staff.'
  );
  const [caDueDate, setCaDueDate] = useState('2026-10-20');

  const [sampleStream, setSampleStream] = useState<'compost' | 'recycling' | 'trash'>('compost');
  const [sampleMethod, setSampleMethod] = useState('volumetric_container_audit');
  const [sampleUnit, setSampleUnit] = useState('L');
  const [sampleNumerator, setSampleNumerator] = useState('5');
  const [sampleDenominator, setSampleDenominator] = useState('100');
  const [sampleAuditLevel, setSampleAuditLevel] = useState<
    'observation' | 'self_assessment' | 'official_audit'
  >('self_assessment');

  const [closureDrafts, setClosureDrafts] = useState<
    Record<string, { followup_photo_id: string; closure_notes: string; verify: boolean }>
  >({});

  const [rscopFindingsNotes, setRscopFindingsNotes] = useState(
    'Glass contamination observed in compost stream; targeted shift coaching assigned.'
  );
  const [rscopTrainingNotes, setRscopTrainingNotes] = useState(
    '15-min bilingual EN/ES sorting briefing completed'
  );

  async function refreshRsco() {
    if (!selectedSite) return;
    setLoading(true);
    setError(null);
    try {
      const [data, claims] = await Promise.all([
        apiClient.getRscoSiteSummary(selectedSite.id),
        allowDeposits ? apiClient.listDepositClaims(selectedSite.id) : Promise.resolve([]),
      ]);
      setSummary(data);
      onTasksChanged?.(data.corrective_actions.filter((ca) => ca.status === 'open').length);
      if (allowDeposits) {
        setDepositClaims(claims);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Failed to load RSCO ledger'
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setLocalAddedTickets([]);
    setReportResult(null);
    setSelectedClaimTicketIds([]);
    void refreshRsco();
  }, [selectedSite?.id]);

  useEffect(() => {
    if (!shellAction || shellAction.nonce === 0) return;
    if (shellAction.kind === 'secondary') {
      void refreshRsco();
    } else if (shellAction.kind === 'primary') {
      selectRscoTab('reports');
    }
  }, [shellAction?.nonce, shellAction?.kind]);

  useEffect(() => {
    if (navigationRequest && navigationRequest.nonce > 0) {
      if (navigationRequest.tab === 'deposits' && !allowDeposits) return;
      selectRscoTab(navigationRequest.tab);
      if (navigationRequest.dateFilter) {
        setPeriodStart(navigationRequest.dateFilter);
        setPeriodEnd(navigationRequest.dateFilter);
        setStreamFilter('all');
        setActiveWatchdogDate(navigationRequest.dateFilter);
      } else {
        setActiveWatchdogDate(null);
      }
      setHighlightedTicketIds(navigationRequest.highlightTicketIds ?? []);
    }
  }, [
    navigationRequest?.nonce,
    navigationRequest?.tab,
    navigationRequest?.dateFilter,
    navigationRequest?.highlightTicketIds,
    allowDeposits,
  ]);

  const contractedCy = useMemo(() => {
    if (!selectedSite) return null;
    return computeWeeklyCy(selectedSite.bins_config, false);
  }, [selectedSite]);

  const effectiveAssessment = useMemo(() => {
    if (summary?.assessment) return summary.assessment;
    if (!selectedSite) return null;
    return evaluateRscoAccount({
      site_id: selectedSite.id,
      has_compactor: selectedSite.has_compactor,
      uncompacted_weekly_cy: contractedCy?.total_weekly_cy ?? null,
      service_data_complete: !contractedCy?.has_zero_or_null_volume,
      audit_level: 'observation',
    });
  }, [summary, selectedSite, contractedCy]);

  const filteredTickets = useMemo(() => {
    const serverTickets = summary?.weight_tickets ?? [];
    const mergedMap = new Map<string, WeightTicket>();
    for (const tk of [...serverTickets, ...localAddedTickets]) {
      mergedMap.set(tk.id, tk);
    }
    return Array.from(mergedMap.values()).filter((tk) => {
      if (tk.transfer_date < periodStart || tk.transfer_date > periodEnd) return false;
      if (streamFilter !== 'all' && tk.stream !== streamFilter) return false;
      return true;
    });
  }, [summary?.weight_tickets, localAddedTickets, periodStart, periodEnd, streamFilter]);

  const pendingEvidenceTicketCount = useMemo(
    () =>
      filteredTickets.filter(
        (tk) => !tk.destination_verified || tk.requires_destination_evidence_review
      ).length,
    [filteredTickets]
  );

  const massDiversion = useMemo(() => {
    if (reportResult?.mass_diversion) return reportResult.mass_diversion;
    return computeMassDiversion(filteredTickets);
  }, [reportResult, filteredTickets]);

  const sb1383Matrix = useMemo(() => {
    if (!selectedSite) return null;
    const hasCompostService = (contractedCy?.by_stream.compost ?? 0) > 0;
    return evaluateSb1383Compliance({
      site_id: selectedSite.id,
      generator_tier: selectedSite.customer_class === 'commercial' ? 'tier_1' : 'commercial_standard',
      organics_service_active: hasCompostService,
      education_completed: (summary?.rscop_plans.length ?? 0) > 0,
      inspection_logs_present: (summary?.evidence?.length ?? 0) > 0 || (summary?.corrective_actions.length ?? 0) > 0,
      food_recovery_agreement_present: false,
    });
  }, [selectedSite, contractedCy, summary]);

  const trueV2Matrix = useMemo(
    () =>
      evaluateTrueV2Readiness({
        months_covered: filteredTickets.length > 0 ? 1 : 0,
        tickets: filteredTickets,
        relies_only_on_contracted_cy: filteredTickets.length === 0,
      }),
    [filteredTickets]
  );

  const sb54Matrix = useMemo(
    () =>
      evaluateSb54Watch({
        subject_defined: false,
        units_defined: filteredTickets.length > 0,
        applicable_obligation_defined: false,
      }),
    [filteredTickets.length]
  );

  const previewKg = useMemo(() => {
    const n = Number(rawWeight);
    if (!Number.isFinite(n) || n < 0) return 0;
    return convertWeightToKg(n, rawUnit);
  }, [rawWeight, rawUnit]);

  async function handleAddWeightTicket(e: FormEvent) {
    e.preventDefault();
    if (!selectedSite) return;
    setError(null);
    setNotice(null);

    const evidenceObjId = destEvidenceObjectId.trim();
    if (destVerified && !evidenceObjId) {
      setError(
        'Select or upload a valid destination_evidence_object_id (UUID) before marking Destination Verified.'
      );
      return;
    }

    try {
      const created = await apiClient.createWeightTicket({
        site_id: selectedSite.id,
        ticket_number: ticketNumber.trim(),
        hauler_name: haulerName.trim(),
        material_code: wtMaterialCode,
        stream: wtStream,
        raw_weight: Number(rawWeight),
        raw_unit: rawUnit,
        destination_facility: destFacility.trim(),
        destination_verified: destVerified,
        ...(destVerified
          ? {
              verified_destination: destFacility.trim(),
              destination_evidence_object_id: evidenceObjId,
              ...(wtVerifiedTreatment.trim()
                ? { verified_treatment: wtVerifiedTreatment.trim() }
                : {}),
              ...(wtDestVerifiedRef.trim()
                ? { destination_verified_ref: wtDestVerifiedRef.trim() }
                : {}),
            }
          : {
              declared_destination: destFacility.trim(),
              destination_evidence_object_id: null,
            }),
        allocation_method: allocMethod,
        transfer_date: transferDate,
        manifest_ref: manifestRef.trim() || null,
        object_id: null,
      });
      setLocalAddedTickets((prev) => [...prev, created]);
      setNotice(
        `Recorded weight ticket ${created.ticket_number} (${created.raw_weight} ${created.raw_unit} = ${created.normalized_kg} kg).`
      );
      setTicketNumber('');
      setDestVerified(false);
      setDestEvidenceObjectId('');
      setWtVerifiedTreatment('');
      setWtDestVerifiedRef('');
      await refreshRsco();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Failed to create weight ticket'
      );
    }
  }

  async function handleUploadEvidenceObject(
    file: File | null,
    purpose: 'weight_ticket' | 'credit_proof',
    onSuccess: (objectId: string) => void
  ) {
    if (!file || !selectedSite) return;
    setError(null);
    setNotice(null);
    try {
      const uploaded = await apiClient.uploadFile({
        siteId: selectedSite.id,
        purpose,
        file,
        filename: file.name || 'receipt.pdf',
      });
      onSuccess(uploaded.object_id);
      setNotice(`Uploaded evidence object ${uploaded.object_id} (${purpose}).`);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Evidence upload failed'
      );
    }
  }

  async function handleVerifyTicketDestination(e: FormEvent) {
    e.preventDefault();
    const targetTicketId =
      verifyTicketId.trim() ||
      filteredTickets.find((tk) => !tk.destination_verified || tk.requires_destination_evidence_review)
        ?.id ||
      filteredTickets[0]?.id ||
      '';
    if (!targetTicketId) {
      setError('Select a weight ticket to verify.');
      return;
    }
    const evidenceObjId = verifyEvidenceObjectId.trim();
    if (!evidenceObjId) {
      setError('Provide or upload a valid destination_evidence_object_id (UUID) to verify destination.');
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const updated = await apiClient.verifyTicketDestination(targetTicketId, {
        verified_destination: verifyDestFacility.trim(),
        verified_treatment: verifyTreatment.trim() || null,
        destination_evidence_object_id: evidenceObjId,
        destination_verified_ref: verifyRef.trim() || null,
        reason: 'Destination verified against receiving facility receipt',
      });
      setLocalAddedTickets((prev) => {
        const idx = prev.findIndex((tk) => tk.id === updated.id);
        return idx >= 0 ? prev.map((tk) => (tk.id === updated.id ? updated : tk)) : [...prev, updated];
      });
      setNotice(
        `Verified destination for ticket ${updated.ticket_number} (${updated.verified_destination ?? updated.destination_facility}).`
      );
      setVerifyEvidenceObjectId('');
      setVerifyRef('');
      await refreshRsco();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to verify ticket destination'
      );
    }
  }

  async function handleCreateDepositClaim(e: FormEvent) {
    e.preventDefault();
    if (!selectedSite) return;
    setError(null);
    setNotice(null);
    try {
      const created = await apiClient.createDepositClaim({
        site_id: selectedSite.id,
        claim_code: claimCode.trim(),
        period_start: periodStart,
        period_end: periodEnd,
        eligible_mass_kg: 0,
        potential_amount_minor: Number(claimPotentialMinor),
        ...(selectedClaimTicketIds.length > 0 ? { ticket_ids: selectedClaimTicketIds } : {}),
      });
      setDepositClaims((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
      setNotice(
        `Deposit claim ${created.claim_code} created: status=${created.readiness_status}, verified_mass=${created.verified_eligible_mass_kg} kg.`
      );
      await refreshRsco();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Failed to create deposit claim'
      );
    }
  }

  async function handleReconcileDepositPayment(claimId: string) {
    const draft = reconcileDrafts[claimId];
    const proofObjId = draft?.payment_proof_object_id?.trim() ?? '';
    const proofRef = draft?.payment_proof_ref?.trim() ?? '';
    const receivedMinor = Number(draft?.received_amount_minor ?? '0');

    if (!proofObjId || !proofRef || !Number.isInteger(receivedMinor) || receivedMinor <= 0) {
      setError(
        'Enter valid payment_proof_object_id (UUID), payment_proof_ref, and positive received_amount_minor.'
      );
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.reconcileDepositPayment(claimId, {
        payment_proof_object_id: proofObjId,
        payment_proof_ref: proofRef,
        received_amount_minor: receivedMinor,
      });
      const updatedClaim = 'claim' in res ? res.claim : (res as unknown as DepositBondClaimDto);
      const surplusMinor = 'surplus_minor' in res ? res.surplus_minor : (updatedClaim.surplus_minor ?? 0);
      const isReplay = 'idempotent_replay' in res ? res.idempotent_replay : false;

      setDepositClaims((prev) =>
        prev.map((c) =>
          c.id === updatedClaim.id ? { ...updatedClaim, surplus_minor: surplusMinor } : c
        )
      );
      setReconcileDrafts((prev) => ({
        ...prev,
        [claimId]: {
          ...(prev[claimId] ?? {
            payment_proof_object_id: '',
            payment_proof_ref: '',
            received_amount_minor: '',
          }),
          last_surplus_minor: surplusMinor,
          last_idempotent_replay: isReplay,
        },
      }));
      setNotice(
        `Reconciled payment for ${updatedClaim.claim_code}: status=${updatedClaim.readiness_status}, surplus_minor=${surplusMinor}.`
      );
      await refreshRsco();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to reconcile deposit payment'
      );
    }
  }

  async function handleCreateCorrectiveAction(e: FormEvent) {
    e.preventDefault();
    if (!selectedSite) return;
    setError(null);
    setNotice(null);
    try {
      const created = await apiClient.createCorrectiveAction({
        site_id: selectedSite.id,
        shift: caShift.trim(),
        stream: caStream,
        issue_type: caIssueType.trim(),
        material_code: caMaterialCode,
        assigned_to: caAssignedTo.trim(),
        instruction: caInstruction.trim(),
        due_date: caDueDate,
      });
      setNotice(`Corrective action ${created.id.slice(0, 8)} assigned.`);
      await refreshRsco();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to create corrective action'
      );
    }
  }

  async function handleRecordMeasuredSample(e: FormEvent) {
    e.preventDefault();
    if (!selectedSite) return;
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.createRscoMeasuredSample(selectedSite.id, {
        stream: sampleStream,
        period_start: periodStart,
        period_end: periodEnd,
        sample_method: sampleMethod.trim(),
        sample_unit: sampleUnit.trim(),
        measured_numerator: Number(sampleNumerator),
        measured_denominator: Number(sampleDenominator),
        audit_level: sampleAuditLevel,
      });
      const created = (res as unknown as { sample?: typeof res }).sample ?? res;
      setNotice(
        `Recorded measured sample (${created.stream}): ${created.observed_contamination_pct}% via ${created.sample_method}.`
      );
      await refreshRsco();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to record measured sample'
      );
    }
  }

  async function handleCloseCorrectiveAction(actionId: string) {
    const draft = closureDrafts[actionId];
    const fallbackPhotoId = summary?.evidence?.[0]?.id ?? '';
    const photoId = draft?.followup_photo_id?.trim() || fallbackPhotoId;
    const notes = draft?.closure_notes?.trim() || 'Follow-up verification photo attached';
    if (!photoId) {
      setError('Select or enter a followup_photo_id (UUID) before closing corrective action.');
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const closed = await apiClient.closeCorrectiveAction(actionId, {
        followup_photo_id: photoId,
        closure_notes: notes,
        verify: draft?.verify ?? false,
      });
      setNotice(`Corrective action ${closed.id.slice(0, 8)} updated to "${closed.status}".`);
      await refreshRsco();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : 'Failed to close corrective action'
      );
    }
  }

  async function handleCreateRscopPlan(e: FormEvent) {
    e.preventDefault();
    if (!selectedSite) return;
    setError(null);
    setNotice(null);
    try {
      const plan = await apiClient.createRscopPlan({
        site_id: selectedSite.id,
        period_start: periodStart,
        period_end: periodEnd,
        findings_summary: { notes: rscopFindingsNotes, eligibility: effectiveAssessment?.eligibility_status },
        training_log: [{ note: rscopTrainingNotes, locale }],
        actions_summary: { open_actions: summary?.corrective_actions.length ?? 0 },
      });
      setNotice(`RSCOP plan ${plan.id.slice(0, 8)} created in status "${plan.status}".`);
      await refreshRsco();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Failed to create RSCOP plan'
      );
    }
  }

  async function handleGenerateReport() {
    if (!selectedSite) return;
    setError(null);
    setNotice(null);
    try {
      const res = await apiClient.createReport({
        site_id: selectedSite.id,
        framework,
        period_start: periodStart,
        period_end: periodEnd,
        sign_export: signExport,
      });
      setReportResult(res);
      const msg = `Generated ${res.report.framework} export rev ${res.report.revision_number}.`;
      setNotice(msg);
      onAiStatus?.({ state: 'idle', message: msg, stepLabel: 'REPORT READY' });
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.code}: ${err.message}` : 'Report generation failed'
      );
    }
  }

  async function handleOpenArtifact(objectId: string) {
    setError(null);
    setOpeningArtifactId(objectId);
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
          : 'Failed to open artifact'
      );
    } finally {
      setOpeningArtifactId((prev) => (prev === objectId ? null : prev));
    }
  }

  async function handleDownloadReportZip(reportId: string) {
    setError(null);
    setDownloadingReport(true);
    try {
      const url = await apiClient.getReportExportSignedUrl(reportId);
      if (typeof document !== 'undefined') {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `veriwaste_report_${reportId.slice(0, 8)}.zip`;
        anchor.target = '_blank';
        anchor.rel = 'noreferrer';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      } else if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.code}: ${err.message}`
          : err instanceof Error
          ? err.message
          : 'Failed to download report ZIP'
      );
    } finally {
      setDownloadingReport(false);
    }
  }

  return (
    <div className="vw-stage">
      <div className="vw-subview-bar">
        {onBackToMore ? (
          <button
            type="button"
            className="vw-btn vw-btn-xs"
            data-testid="rsco-back-to-more-btn"
            onClick={onBackToMore}
          >
            <ArrowLeft size={13} aria-hidden="true" />
            {locale === 'es' ? 'Más' : 'More'}
          </button>
        ) : (
          <span />
        )}
        <span className="vw-pane-title">
          {locale === 'es' ? 'Cumplimiento (RSCO y Zero Waste)' : 'Compliance (RSCO & Zero Waste)'}
        </span>
        <span
          className={pendingEvidenceTicketCount > 0 ? 'badge-warn' : 'badge-success'}
          data-testid="rsco-pending-evidence-count"
        >
          {locale === 'es'
            ? `Evidencia pendiente: ${pendingEvidenceTicketCount}`
            : `Pending evidence: ${pendingEvidenceTicketCount}`}
        </span>
      </div>

      {/* Segmented Navigation Bar */}
      <div className="vw-seg-wrap">
        <div className="vw-seg-bar" role="tablist" aria-label={t.view3Title}>
          <button
            type="button"
            className={`vw-seg-btn ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => selectRscoTab('overview')}
          >
            <Recycle size={13} aria-hidden="true" />
            {locale === 'es' ? 'Resumen RSCO' : 'RSCO Overview'}
          </button>
          <button
            type="button"
            className={`vw-seg-btn ${activeTab === 'tickets' ? 'active' : ''}`}
            onClick={() => selectRscoTab('tickets')}
          >
            <Scale size={13} aria-hidden="true" />
            {locale === 'es' ? 'Tickets de Peso' : 'Weight Tickets'} ({filteredTickets.length})
          </button>
          {allowDeposits && (
            <button
              type="button"
              className={`vw-seg-btn ${activeTab === 'deposits' ? 'active' : ''}`}
              onClick={() => selectRscoTab('deposits')}
            >
              <ShieldCheck size={13} aria-hidden="true" />
              {locale === 'es' ? 'Fianzas y Pagos' : 'Deposit Claims'} ({depositClaims.length})
            </button>
          )}
          <button
            type="button"
            className={`vw-seg-btn ${activeTab === 'reports' ? 'active' : ''}`}
            onClick={() => selectRscoTab('reports')}
          >
            <FileSpreadsheet size={13} aria-hidden="true" />
            {locale === 'es' ? 'Reportes ESG' : 'ESG Reports'}
          </button>
        </div>

        <div className="vw-row">
          {effectiveAssessment && (
            <span
              className={
                effectiveAssessment.eligibility_status === 'ELIGIBLE' ? 'badge-success' : 'badge-warn'
              }
              data-testid="rsco-eligibility-badge"
            >
              RSCO: {effectiveAssessment.eligibility_status}
            </span>
          )}
          <button
            type="button"
            className="vw-btn vw-btn-sm"
            onClick={() => void refreshRsco()}
            disabled={loading}
          >
            <RefreshCw size={13} aria-hidden="true" />
            {loading ? 'Loading…' : locale === 'es' ? 'Actualizar' : 'Refresh'}
          </button>
        </div>
      </div>

      <div className="vw-stage-scroll" ref={stageScrollRef}>
        <div className="vw-page-container">
          {error && <div className="vw-alert-danger">{error}</div>}
          {notice && <div className="vw-alert-success">{notice}</div>}

        {/* TAB 1: RSCO OVERVIEW & CORRECTIVE ACTIONS */}
        <div className="vw-stack" hidden={activeTab !== 'overview'}>
          <div className="vw-filter-toolbar">
            <label className="vw-field">
              <span>Site</span>
              <select
                className="vw-select"
                value={selectedSite?.id ?? ''}
                onChange={(e) => onSelectSiteId(e.target.value)}
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.customer_class})
                  </option>
                ))}
              </select>
            </label>
            <label className="vw-field">
              <span>Period Start</span>
              <input
                type="date"
                className="vw-input"
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
              />
            </label>
            <label className="vw-field">
              <span>Period End</span>
              <input
                type="date"
                className="vw-input"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
              />
            </label>
            <label className="vw-field">
              <span>Stream Filter</span>
              <select
                className="vw-select"
                value={streamFilter}
                onChange={(e) =>
                  setStreamFilter(e.target.value as 'all' | 'trash' | 'recycling' | 'compost')
                }
              >
                <option value="all">all streams</option>
                <option value="trash">trash</option>
                <option value="recycling">recycling</option>
                <option value="compost">compost</option>
              </select>
            </label>
          </div>

          {effectiveAssessment && (
            <section className="vw-card">
              <div className="vw-card-header">
                <h2 className="vw-card-title">RSCO Classification &amp; Evidence Pillars</h2>
                {effectiveAssessment.requires_zwf_escalation && (
                  <span className="badge-danger">ZWF ESCALATION REQUIRED</span>
                )}
              </div>

              <div className="vw-metric-strip">
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">Contracted CY/wk</span>
                  <span className="vw-metric-val is-accent">
                    {formatUnitValue(effectiveAssessment.uncompacted_weekly_cy, 'CY', 1)}
                  </span>
                  <span className="vw-metric-note">{effectiveAssessment.eligibility_reason}</span>
                </div>
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">Field Photos</span>
                  <span className="vw-metric-val">{summary?.evidence?.length ?? 0}</span>
                  <span className="vw-metric-note">{effectiveAssessment.audit_level}</span>
                </div>
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">Weight Tickets</span>
                  <span className="vw-metric-val is-green">
                    {formatUnitValue(massDiversion.total_kg, 'kg', 1)}
                  </span>
                  <span className="vw-metric-note">
                    Dupes excl: {massDiversion.coverage.duplicate_count_excluded}
                  </span>
                </div>
                <div className="vw-metric-cell">
                  <span className="vw-metric-lbl">Verified Destination</span>
                  <span
                    className={`vw-metric-val ${
                      massDiversion.certified_diversion_pct !== null ? 'is-green' : 'is-amber'
                    }`}
                  >
                    {massDiversion.certified_diversion_pct !== null
                      ? `${massDiversion.certified_diversion_pct.toFixed(1)}%`
                      : 'Incomplete'}
                  </span>
                  <span className="vw-metric-note">
                    Verified {massDiversion.coverage.verified_destination_count} / Unverified{' '}
                    {massDiversion.coverage.unverified_destination_count}
                  </span>
                </div>
              </div>

              {/* Clean Diversion Progress Indicator */}
              {(() => {
                const diversionPct =
                  massDiversion.certified_diversion_pct !== null
                    ? Math.min(100, Math.max(0, Math.round(massDiversion.certified_diversion_pct)))
                    : 0;
                return (
                  <div className="vw-progress-wrap" style={{ marginLeft: -16, marginRight: -16 }}>
                    <div className="vw-progress-header">
                      <span>
                        Certified mass diversion:{' '}
                        <strong>
                          {massDiversion.certified_diversion_pct !== null
                            ? `${massDiversion.certified_diversion_pct.toFixed(1)}%`
                            : 'Pending destination verification'}
                        </strong>
                      </span>
                      <span className="muted">
                        Target: ≥ 90% for TRUE v2
                      </span>
                    </div>
                    <div className="vw-progress-track">
                      <div
                        className="vw-progress-fill is-accent"
                        style={{ width: `${diversionPct}%` }}
                      />
                    </div>
                  </div>
                );
              })()}

              {/* Contamination checks */}
              <div className="vw-section-block" style={{ borderTop: 'none', paddingTop: 2 }}>
                <div className="vw-pane-title">
                  Observed Contamination (Limits: Compost {RSCO_CONTAMINATION_THRESHOLDS_PCT.compost}%,
                  Recycling {RSCO_CONTAMINATION_THRESHOLDS_PCT.recycling}%, Trash{' '}
                  {RSCO_CONTAMINATION_THRESHOLDS_PCT.trash}%)
                </div>
                {effectiveAssessment.contamination_checks.length === 0 ? (
                  <div className="muted">No contamination observations recorded for this filter.</div>
                ) : (
                  <div className="vw-flat-list">
                    {effectiveAssessment.contamination_checks.map((chk) => (
                      <div key={chk.stream} data-testid={`rsco-contam-${chk.stream}`} className="vw-flat-row">
                        <div className="vw-row-between">
                          <div>
                            <strong>{chk.stream}:</strong>{' '}
                            {chk.observed_contamination_pct === null ? (
                              <span className="badge-warn">{t.unmeasuredVisualOnly}</span>
                            ) : (
                              <span>
                                {chk.observed_contamination_pct}% (limit {chk.threshold_pct}%)
                              </span>
                            )}{' '}
                            {chk.measurement_source && (
                              <span className="muted">
                                [<code>{chk.measurement_source}</code>]
                              </span>
                            )}
                          </div>
                          <div className="vw-row">
                            {chk.exceeds_threshold && <span className="badge-danger">EXCEEDS</span>}
                            {chk.prohibited_materials_detected.length > 0 && (
                              <span className="badge-danger">
                                {chk.prohibited_materials_detected.join(', ')}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {allowEditRsco && (
                <details className="vw-disclosure">
                  <summary>Record Measured Contamination Sample</summary>
                  <form
                    onSubmit={handleRecordMeasuredSample}
                    className="vw-disclosure-body vw-stack"
                    data-testid="rsco-measured-sample-form"
                  >
                    <div className="vw-grid-4">
                      <label className="vw-field">
                        <span>Stream</span>
                        <select
                          className="vw-select"
                          value={sampleStream}
                          onChange={(e) =>
                            setSampleStream(e.target.value as 'compost' | 'recycling' | 'trash')
                          }
                        >
                          <option value="compost">compost</option>
                          <option value="recycling">recycling</option>
                          <option value="trash">trash</option>
                        </select>
                      </label>
                      <label className="vw-field">
                        <span>Sample Method</span>
                        <input
                          type="text"
                          className="vw-input"
                          required
                          value={sampleMethod}
                          onChange={(e) => setSampleMethod(e.target.value)}
                        />
                      </label>
                      <label className="vw-field">
                        <span>Unit</span>
                        <input
                          type="text"
                          className="vw-input"
                          required
                          value={sampleUnit}
                          onChange={(e) => setSampleUnit(e.target.value)}
                        />
                      </label>
                      <label className="vw-field">
                        <span>Audit Level</span>
                        <select
                          className="vw-select"
                          value={sampleAuditLevel}
                          onChange={(e) =>
                            setSampleAuditLevel(
                              e.target.value as 'observation' | 'self_assessment' | 'official_audit'
                            )
                          }
                        >
                          <option value="self_assessment">self_assessment</option>
                          <option value="official_audit">official_audit</option>
                          <option value="observation">observation</option>
                        </select>
                      </label>
                    </div>
                    <div className="vw-row-between">
                      <div className="vw-row">
                        <label className="vw-field">
                          <span>Numerator</span>
                          <input
                            type="number"
                            className="vw-input"
                            step="0.01"
                            min="0"
                            required
                            value={sampleNumerator}
                            onChange={(e) => setSampleNumerator(e.target.value)}
                          />
                        </label>
                        <label className="vw-field">
                          <span>Denominator</span>
                          <input
                            type="number"
                            className="vw-input"
                            step="0.01"
                            min="0.01"
                            required
                            value={sampleDenominator}
                            onChange={(e) => setSampleDenominator(e.target.value)}
                          />
                        </label>
                      </div>
                      <button type="submit" className="vw-btn vw-btn-primary">
                        Record Measured Sample
                      </button>
                    </div>
                  </form>
                </details>
              )}
            </section>
          )}

          {/* Corrective Actions & RSCOP Plans */}
          <div className="vw-grid-2">
            <section className="vw-card">
              <div className="vw-card-header">
                <h2 className="vw-card-title">
                  <ClipboardList size={14} style={{ verticalAlign: 'middle' }} />{' '}
                  {t.correctiveActionHeading}
                </h2>
              </div>

              {summary?.corrective_actions && summary.corrective_actions.length > 0 && (
                <div className="vw-flat-list">
                  {summary.corrective_actions.map((ca) => {
                    const draft = closureDrafts[ca.id] ?? {
                      followup_photo_id: summary.evidence?.[0]?.id ?? '',
                      closure_notes: '',
                      verify: false,
                    };
                    const canClose = allowEditRsco && (ca.status === 'open' || ca.status === 'in_progress');
                    const followupPhoto = ca.followup_photo_id
                      ? summary.evidence?.find((ev) => ev.id === ca.followup_photo_id)
                      : undefined;
                    return (
                      <div key={ca.id} className="vw-flat-row">
                        <div className="vw-row-between">
                          <strong>
                            {ca.shift} · {ca.stream} · {ca.material_code}
                          </strong>
                          <span className={ca.status === 'verified' || ca.status === 'completed' ? 'badge-success' : 'badge-warn'}>
                            {ca.status}
                          </span>
                        </div>
                        <div className="muted">
                          {ca.assigned_to} (due {ca.due_date}): {ca.instruction}
                        </div>
                        {followupPhoto?.object_id && (
                          <div>
                            <button
                              type="button"
                              className="vw-btn vw-btn-xs vw-btn-ghost"
                              disabled={openingArtifactId === followupPhoto.object_id}
                              onClick={() => void handleOpenArtifact(followupPhoto.object_id)}
                            >
                              {openingArtifactId === followupPhoto.object_id
                                ? 'Opening…'
                                : 'View Follow-up Photo'}
                            </button>
                          </div>
                        )}
                        {canClose && (
                          <div className="vw-row">
                            <input
                              type="text"
                              className="vw-input"
                              style={{ flex: 1 }}
                              value={draft.followup_photo_id}
                              onChange={(e) =>
                                setClosureDrafts((prev) => ({
                                  ...prev,
                                  [ca.id]: { ...draft, followup_photo_id: e.target.value },
                                }))
                              }
                              placeholder="Follow-up Photo Evidence ID (UUID)"
                            />
                            <input
                              type="text"
                              className="vw-input"
                              style={{ flex: 1 }}
                              value={draft.closure_notes}
                              onChange={(e) =>
                                setClosureDrafts((prev) => ({
                                  ...prev,
                                  [ca.id]: { ...draft, closure_notes: e.target.value },
                                }))
                              }
                              placeholder="Closure notes"
                            />
                            <button
                              type="button"
                              className="vw-btn vw-btn-secondary vw-btn-xs"
                              onClick={() => void handleCloseCorrectiveAction(ca.id)}
                            >
                              Close Action
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {allowEditRsco && (
                <details className="vw-disclosure">
                  <summary>{t.createActionBtn}</summary>
                  <form onSubmit={handleCreateCorrectiveAction} className="vw-disclosure-body vw-stack">
                    <div className="vw-grid-3">
                      <label className="vw-field">
                        <span>{t.shiftLabel}</span>
                        <input
                          type="text"
                          className="vw-input"
                          required
                          value={caShift}
                          onChange={(e) => setCaShift(e.target.value)}
                        />
                      </label>
                      <label className="vw-field">
                        <span>Stream</span>
                        <select
                          className="vw-select"
                          value={caStream}
                          onChange={(e) => setCaStream(e.target.value as WasteStream)}
                        >
                          <option value="compost">compost</option>
                          <option value="recycling">recycling</option>
                          <option value="trash">trash</option>
                        </select>
                      </label>
                      <label className="vw-field">
                        <span>{t.dueDateLabel}</span>
                        <input
                          type="date"
                          className="vw-input"
                          required
                          value={caDueDate}
                          onChange={(e) => setCaDueDate(e.target.value)}
                        />
                      </label>
                    </div>
                    <div className="vw-grid-2">
                      <label className="vw-field">
                        <span>Material</span>
                        <select
                          className="vw-select"
                          value={caMaterialCode}
                          onChange={(e) => setCaMaterialCode(e.target.value)}
                        >
                          {MATERIAL_CATALOG.map((m) => (
                            <option key={m.material_code} value={m.material_code}>
                              {getMaterialLabel(m.material_code, locale)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="vw-field">
                        <span>{t.assignedToLabel}</span>
                        <input
                          type="text"
                          className="vw-input"
                          required
                          value={caAssignedTo}
                          onChange={(e) => setCaAssignedTo(e.target.value)}
                        />
                      </label>
                    </div>
                    <label className="vw-field">
                      <span>{t.issueTypeLabel}</span>
                      <input
                        type="text"
                        className="vw-input"
                        required
                        value={caIssueType}
                        onChange={(e) => setCaIssueType(e.target.value)}
                      />
                    </label>
                    <label className="vw-field">
                      <span>{t.instructionLabel}</span>
                      <textarea
                        rows={2}
                        className="vw-textarea"
                        required
                        value={caInstruction}
                        onChange={(e) => setCaInstruction(e.target.value)}
                      />
                    </label>
                    <button type="submit" className="vw-btn vw-btn-primary vw-btn-sm">
                      {t.createActionBtn}
                    </button>
                  </form>
                </details>
              )}
            </section>

            <section className="vw-card">
              <h2 className="vw-card-title">RSCOP Compliance Plans</h2>
              {summary?.rscop_plans && summary.rscop_plans.length > 0 ? (
                <div className="vw-flat-list">
                  {summary.rscop_plans.map((p) => (
                    <div key={p.id} className="vw-flat-row">
                      <div className="vw-row-between">
                        <span>
                          {p.period_start} → {p.period_end}{' '}
                          <span className="muted">(Plan {p.id.slice(0, 8)})</span>
                        </span>
                        <span className="badge-info">{p.status}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="muted">No RSCOP compliance plans created yet.</div>
              )}

              {allowEditRsco && (
                <details className="vw-disclosure">
                  <summary>Create RSCOP Plan Draft</summary>
                  <form onSubmit={handleCreateRscopPlan} className="vw-disclosure-body vw-stack">
                    <label className="vw-field">
                      <span>Findings Summary</span>
                      <textarea
                        rows={2}
                        className="vw-textarea"
                        value={rscopFindingsNotes}
                        onChange={(e) => setRscopFindingsNotes(e.target.value)}
                      />
                    </label>
                    <label className="vw-field">
                      <span>Training Log Entry</span>
                      <input
                        type="text"
                        className="vw-input"
                        value={rscopTrainingNotes}
                        onChange={(e) => setRscopTrainingNotes(e.target.value)}
                      />
                    </label>
                    <button type="submit" className="vw-btn vw-btn-secondary vw-btn-sm">
                      Create RSCOP Plan Draft
                    </button>
                  </form>
                </details>
              )}
            </section>
          </div>
        </div>

        {/* TAB 2: WEIGHT TICKETS & VERIFY DESTINATION */}
        <div className="vw-stack" hidden={activeTab !== 'tickets'}>
          {(activeWatchdogDate || highlightedTicketIds.length > 0) && (
            <div className="vw-alert-info vw-row-between" data-testid="rsco-watchdog-filter-banner" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span>
                Watchdog Evidence Filter
                {activeWatchdogDate ? ` · Date ${activeWatchdogDate}` : ''}
                {highlightedTicketIds.length > 0
                  ? ` · ${highlightedTicketIds.length} linked weight ticket(s)`
                  : ''}
              </span>
              <button
                type="button"
                className="vw-btn vw-btn-xs"
                onClick={() => {
                  setPeriodStart('2026-10-01');
                  setPeriodEnd(defaultPeriodEnd);
                  setActiveWatchdogDate(null);
                  setHighlightedTicketIds([]);
                }}
              >
                Clear Filter
              </button>
            </div>
          )}

          <section className="vw-card">
            <div className="vw-card-header">
              <h2 className="vw-card-title">Weight Tickets &amp; Scale Transfers</h2>
              <span className="muted">{filteredTickets.length} ticket(s)</span>
            </div>

            {filteredTickets.length === 0 ? (
              <div className="vw-empty-flat">No weight tickets in selected period/stream.</div>
            ) : (
              <div className="vw-flat-list">
                {filteredTickets.map((tk) => {
                  const isWatchdogLinked = highlightedTicketIds.includes(tk.id);
                  return (
                  <div
                    key={tk.id}
                    className={`vw-flat-row ${isWatchdogLinked ? 'is-selected' : ''}`}
                    data-testid={isWatchdogLinked ? `watchdog-linked-ticket-${tk.id}` : undefined}
                  >
                    <div className="vw-row-between">
                      <div className="vw-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        <strong>{tk.ticket_number}</strong> · {tk.transfer_date} · {tk.stream} (
                        <code>{tk.material_code}</code>)
                        {isWatchdogLinked && (
                          <span className="badge-info">Watchdog Linked</span>
                        )}
                      </div>
                      <div className="vw-row" data-testid={`ticket-status-${tk.id}`}>
                        {tk.requires_destination_evidence_review ? (
                          <span className="badge-warn">
                            {locale === 'es'
                              ? 'Contradictorio · Requiere revisión de evidencia'
                              : 'Contradictory · Needs Evidence Review'}
                          </span>
                        ) : tk.destination_verified ? (
                          <span className="badge-success">
                            <CheckCircle2 size={11} aria-hidden="true" />{' '}
                            {locale === 'es' ? 'Verificado' : 'Verified'}
                          </span>
                        ) : (
                          <span className="badge-danger">
                            {locale === 'es' ? 'Pendiente · Sin verificar' : 'Pending · Unverified'}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="vw-row-between">
                      <span className="muted">
                        {tk.raw_weight} {tk.raw_unit} ={' '}
                        <strong>{formatUnitValue(tk.normalized_kg, 'kg', 2)}</strong> ·{' '}
                        {tk.verified_destination ?? tk.destination_facility}
                      </span>
                      <div className="vw-row">
                        {(tk.destination_evidence_object_id || tk.object_id) && (
                          <button
                            type="button"
                            className="vw-btn vw-btn-xs"
                            onClick={() =>
                              void handleOpenArtifact(
                                (tk.destination_evidence_object_id ?? tk.object_id)!
                              )
                            }
                          >
                            View Evidence
                          </button>
                        )}
                        {allowEditRsco &&
                          (!tk.destination_verified || tk.requires_destination_evidence_review) && (
                            <button
                              type="button"
                              className="vw-btn vw-btn-secondary vw-btn-xs"
                              onClick={() => {
                                setVerifyTicketId(tk.id);
                                setVerifyDestFacility(
                                  tk.verified_destination ??
                                    tk.declared_destination ??
                                    tk.destination_facility ??
                                    ''
                                );
                              }}
                            >
                              Select to Verify
                            </button>
                          )}
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}

            {allowEditRsco && (
              <details className="catalog-advanced-details" open>
                <summary>{t.verifyDestinationHeading}</summary>
                <form
                  onSubmit={handleVerifyTicketDestination}
                  className="vw-stack"
                  style={{ marginTop: 8 }}
                  data-testid="verify-destination-panel"
                >
                  <div className="vw-grid-4">
                    <label className="vw-field">
                      <span>Weight Ticket</span>
                      <select
                        className="vw-select"
                        value={
                          verifyTicketId ||
                          filteredTickets.find(
                            (tk) => !tk.destination_verified || tk.requires_destination_evidence_review
                          )?.id ||
                          filteredTickets[0]?.id ||
                          ''
                        }
                        onChange={(e) => setVerifyTicketId(e.target.value)}
                      >
                        {filteredTickets.length === 0 && <option value="">No tickets in period</option>}
                        {filteredTickets.map((tk) => (
                          <option key={tk.id} value={tk.id}>
                            {tk.ticket_number} ({tk.destination_verified ? 'verified' : 'pending'})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="vw-field">
                      <span>{t.verifiedDestinationLabel}</span>
                      <input
                        type="text"
                        className="vw-input"
                        required
                        value={verifyDestFacility}
                        onChange={(e) => setVerifyDestFacility(e.target.value)}
                      />
                    </label>
                    <label className="vw-field">
                      <span>{t.verifiedTreatmentLabel}</span>
                      <input
                        type="text"
                        className="vw-input"
                        value={verifyTreatment}
                        onChange={(e) => setVerifyTreatment(e.target.value)}
                        placeholder="recycling_mrf"
                      />
                    </label>
                    <label className="vw-field">
                      <span>{t.destVerifiedRefLabel}</span>
                      <input
                        type="text"
                        className="vw-input"
                        value={verifyRef}
                        onChange={(e) => setVerifyRef(e.target.value)}
                        placeholder="MRF-RCPT-2026-01"
                      />
                    </label>
                  </div>
                  <div className="vw-row-between">
                    <div className="vw-row" style={{ flex: 1 }}>
                      <input
                        type="text"
                        className="vw-input"
                        style={{ flex: 1 }}
                        value={verifyEvidenceObjectId}
                        onChange={(e) => setVerifyEvidenceObjectId(e.target.value)}
                        placeholder={t.destEvidenceObjectLabel}
                      />
                      <label className="vw-btn vw-btn-sm">
                        {t.uploadReceiptFileBtn}
                        <input
                          type="file"
                          accept="image/*,.pdf"
                          hidden
                          onChange={(e) =>
                            void handleUploadEvidenceObject(
                              e.target.files?.[0] ?? null,
                              'weight_ticket',
                              setVerifyEvidenceObjectId
                            )
                          }
                        />
                      </label>
                    </div>
                    <button type="submit" className="vw-btn vw-btn-primary">
                      {t.verifyDestinationBtn}
                    </button>
                  </div>
                </form>
              </details>
            )}

            {allowEditRsco && (
              <details className="catalog-advanced-details">
                <summary>Add New Weight Ticket (lb / kg / ton / metric_ton)</summary>
                <form onSubmit={handleAddWeightTicket} className="vw-stack" style={{ marginTop: 8 }}>
                  <div className="vw-grid-4">
                    <label className="vw-field">
                      <span>Ticket #</span>
                      <input
                        type="text"
                        className="vw-input"
                        required
                        value={ticketNumber}
                        onChange={(e) => setTicketNumber(e.target.value)}
                        placeholder="WT-2026-1015"
                      />
                    </label>
                    <label className="vw-field">
                      <span>Stream</span>
                      <select
                        className="vw-select"
                        value={wtStream}
                        onChange={(e) => setWtStream(e.target.value as WasteStream)}
                      >
                        <option value="recycling">recycling</option>
                        <option value="compost">compost</option>
                        <option value="trash">trash</option>
                      </select>
                    </label>
                    <label className="vw-field">
                      <span>Material</span>
                      <select
                        className="vw-select"
                        value={wtMaterialCode}
                        onChange={(e) => setWtMaterialCode(e.target.value)}
                      >
                        {MATERIAL_CATALOG.map((m) => (
                          <option key={m.material_code} value={m.material_code}>
                            {getMaterialLabel(m.material_code, locale)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="vw-field">
                      <span>Transfer Date</span>
                      <input
                        type="date"
                        className="vw-input"
                        required
                        value={transferDate}
                        onChange={(e) => setTransferDate(e.target.value)}
                      />
                    </label>
                    <label className="vw-field">
                      <span>Raw Weight ({previewKg} kg)</span>
                      <input
                        type="number"
                        className="vw-input"
                        step="0.001"
                        min="0"
                        required
                        value={rawWeight}
                        onChange={(e) => setRawWeight(e.target.value)}
                      />
                    </label>
                    <label className="vw-field">
                      <span>Unit</span>
                      <select
                        className="vw-select"
                        value={rawUnit}
                        onChange={(e) => setRawUnit(e.target.value as WeightUnit)}
                      >
                        <option value="kg">kg</option>
                        <option value="lb">lb</option>
                        <option value="ton">ton (short)</option>
                        <option value="metric_ton">metric_ton (t)</option>
                      </select>
                    </label>
                    <label className="vw-field">
                      <span>Destination Facility</span>
                      <input
                        type="text"
                        className="vw-input"
                        required
                        value={destFacility}
                        onChange={(e) => setDestFacility(e.target.value)}
                      />
                    </label>
                    <label className="vw-field">
                      <span>Allocation Method</span>
                      <select
                        className="vw-select"
                        value={allocMethod}
                        onChange={(e) =>
                          setAllocMethod(e.target.value as 'measured' | 'prorated' | 'estimated')
                        }
                      >
                        <option value="measured">measured</option>
                        <option value="prorated">prorated</option>
                        <option value="estimated">estimated</option>
                      </select>
                    </label>
                  </div>

                  <div className="vw-row-between">
                    <div className="vw-row">
                      <label className="vw-check-row">
                        <input
                          type="checkbox"
                          data-testid="wt-dest-verified-checkbox"
                          checked={destVerified}
                          onChange={(e) => setDestVerified(e.target.checked)}
                        />
                        <span>Destination Verified (Requires Evidence Object)</span>
                      </label>
                      <input
                        type="text"
                        className="vw-input"
                        style={{ width: 160 }}
                        value={manifestRef}
                        onChange={(e) => setManifestRef(e.target.value)}
                        placeholder="Manifest ref"
                      />
                      <input
                        type="text"
                        className="vw-input"
                        style={{ width: 150 }}
                        value={haulerName}
                        onChange={(e) => setHaulerName(e.target.value)}
                        placeholder="Hauler name"
                      />
                    </div>
                    <button type="submit" className="vw-btn vw-btn-secondary">
                      Add Weight Ticket
                    </button>
                  </div>

                  {destVerified && (
                    <div className="vw-grid-3" data-testid="wt-create-evidence-fields">
                      <label className="vw-field">
                        <span>{t.destEvidenceObjectLabel}</span>
                        <div className="vw-row">
                          <input
                            type="text"
                            className="vw-input"
                            style={{ flex: 1 }}
                            required
                            value={destEvidenceObjectId}
                            onChange={(e) => setDestEvidenceObjectId(e.target.value)}
                            placeholder="UUID of receiving receipt object"
                          />
                          <label className="vw-btn vw-btn-xs">
                            {t.uploadReceiptFileBtn}
                            <input
                              type="file"
                              accept="image/*,.pdf"
                              hidden
                              onChange={(e) =>
                                void handleUploadEvidenceObject(
                                  e.target.files?.[0] ?? null,
                                  'weight_ticket',
                                  setDestEvidenceObjectId
                                )
                              }
                            />
                          </label>
                        </div>
                      </label>
                      <label className="vw-field">
                        <span>{t.verifiedTreatmentLabel}</span>
                        <input
                          type="text"
                          className="vw-input"
                          value={wtVerifiedTreatment}
                          onChange={(e) => setWtVerifiedTreatment(e.target.value)}
                        />
                      </label>
                      <label className="vw-field">
                        <span>{t.destVerifiedRefLabel}</span>
                        <input
                          type="text"
                          className="vw-input"
                          value={wtDestVerifiedRef}
                          onChange={(e) => setWtDestVerifiedRef(e.target.value)}
                        />
                      </label>
                    </div>
                  )}
                </form>
              </details>
            )}
          </section>
        </div>

        {/* TAB 3: DEPOSIT & BOND CLAIMS */}
        {allowDeposits && (
          <div className="vw-stack" hidden={activeTab !== 'deposits'}>
            <section className="vw-card" data-testid="deposit-claims-panel">
              <div className="vw-card-header">
                <div>
                  <h2 className="vw-card-title">{t.depositClaimsHeading}</h2>
                  <div className="muted">
                    Server-derived readiness from verified weight tickets; immutable payment ledger.
                  </div>
                </div>
              </div>

              <details className="catalog-advanced-details">
                <summary>{t.createDepositClaimBtn}</summary>
                <form
                  onSubmit={handleCreateDepositClaim}
                  className="vw-stack"
                  style={{ marginTop: 8 }}
                  data-testid="create-deposit-claim-form"
                >
                  <div className="vw-grid-3">
                    <label className="vw-field">
                      <span>Claim Code</span>
                      <input
                        type="text"
                        className="vw-input"
                        required
                        value={claimCode}
                        onChange={(e) => setClaimCode(e.target.value)}
                        placeholder="DEP-2026-Q4"
                      />
                    </label>
                    <label className="vw-field">
                      <span>Potential Amount (minor cents)</span>
                      <input
                        type="number"
                        className="vw-input"
                        min="1"
                        required
                        value={claimPotentialMinor}
                        onChange={(e) => setClaimPotentialMinor(e.target.value)}
                      />
                    </label>
                    <div className="vw-field">
                      <span>Period Window</span>
                      <div className="muted">
                        {periodStart} → {periodEnd}
                      </div>
                    </div>
                  </div>
                  {filteredTickets.length > 0 && (
                    <div className="vw-row">
                      {filteredTickets.map((tk) => (
                        <label key={tk.id} className="vw-check-row">
                          <input
                            type="checkbox"
                            checked={selectedClaimTicketIds.includes(tk.id)}
                            onChange={(e) => {
                              setSelectedClaimTicketIds((prev) =>
                                e.target.checked
                                  ? [...prev, tk.id]
                                  : prev.filter((id) => id !== tk.id)
                              );
                            }}
                          />
                          <span>
                            {tk.ticket_number} ({tk.normalized_kg} kg)
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                  <div>
                    <button type="submit" className="vw-btn vw-btn-primary vw-btn-sm">
                      {t.createDepositClaimBtn}
                    </button>
                  </div>
                </form>
              </details>

              {depositClaims.length === 0 ? (
                <div className="vw-empty-flat">No deposit/bond claims recorded for this site yet.</div>
              ) : (
                <div className="vw-flat-list">
                  {depositClaims.map((claim) => {
                    const draft = reconcileDrafts[claim.id] ?? {
                      payment_proof_object_id: '',
                      payment_proof_ref: '',
                      received_amount_minor: '',
                    };
                    const displaySurplus =
                      draft.last_surplus_minor ??
                      claim.surplus_minor ??
                      Math.max(0, claim.received_amount_minor - claim.potential_amount_minor);
                    return (
                      <div
                        key={claim.id}
                        className="vw-flat-row"
                        data-testid={`deposit-claim-${claim.id}`}
                      >
                        <div className="vw-row-between">
                          <div>
                            <strong>{claim.claim_code}</strong> ({claim.period_start} →{' '}
                            {claim.period_end})
                          </div>
                          <div className="vw-row">
                            <span
                              className={
                                claim.readiness_status === 'recovered' ||
                                claim.readiness_status === 'ready_for_claim'
                                  ? 'badge-success'
                                  : claim.readiness_status === 'missing_receipt' ||
                                    claim.readiness_status === 'denied'
                                  ? 'badge-danger'
                                  : 'badge-warn'
                              }
                            >
                              {claim.readiness_status}
                            </span>
                            {claim.lacks_verified_ticket_evidence && (
                              <span className="badge-danger">lacks_verified_ticket_evidence</span>
                            )}
                          </div>
                        </div>

                        <div className="muted">
                          Verified Eligible Mass: <strong>{claim.verified_eligible_mass_kg} kg</strong>{' '}
                          · Linked Tickets ({claim.linked_ticket_ids.length}):{' '}
                          <code>
                            {claim.linked_ticket_ids.length > 0
                              ? claim.linked_ticket_ids.map((id) => id.slice(0, 8)).join(', ')
                              : 'none'}
                          </code>
                        </div>

                        <div className="muted">
                          Potential: <strong>{claim.potential_amount_minor}</strong> minor · Received:{' '}
                          <strong>{claim.received_amount_minor}</strong> minor ·{' '}
                          {t.surplusMinorLabel}: <strong>{displaySurplus}</strong> minor
                        </div>

                        <div
                          className="vw-grid-4"
                          data-testid={`reconcile-payment-form-${claim.id}`}
                        >
                          <label className="vw-field">
                            <span>{t.paymentProofObjectLabel}</span>
                            <div className="vw-row">
                              <input
                                type="text"
                                className="vw-input"
                                style={{ flex: 1 }}
                                value={draft.payment_proof_object_id}
                                onChange={(e) =>
                                  setReconcileDrafts((prev) => ({
                                    ...prev,
                                    [claim.id]: { ...draft, payment_proof_object_id: e.target.value },
                                  }))
                                }
                                placeholder="UUID"
                              />
                              <label className="vw-btn vw-btn-xs">
                                {t.uploadReceiptFileBtn}
                                <input
                                  type="file"
                                  accept="image/*,.pdf"
                                  hidden
                                  onChange={(e) =>
                                    void handleUploadEvidenceObject(
                                      e.target.files?.[0] ?? null,
                                      session.role === 'zwf_partner' ? 'weight_ticket' : 'credit_proof',
                                      (objectId) =>
                                        setReconcileDrafts((prev) => ({
                                          ...prev,
                                          [claim.id]: { ...draft, payment_proof_object_id: objectId },
                                        }))
                                    )
                                  }
                                />
                              </label>
                            </div>
                          </label>
                          <label className="vw-field">
                            <span>{t.paymentProofRefLabel}</span>
                            <input
                              type="text"
                              className="vw-input"
                              value={draft.payment_proof_ref}
                              onChange={(e) =>
                                setReconcileDrafts((prev) => ({
                                  ...prev,
                                  [claim.id]: { ...draft, payment_proof_ref: e.target.value },
                                }))
                              }
                              placeholder="WIRE-2026-001"
                            />
                          </label>
                          <label className="vw-field">
                            <span>{t.receivedAmountMinorLabel}</span>
                            <input
                              type="number"
                              className="vw-input"
                              min="1"
                              value={draft.received_amount_minor}
                              onChange={(e) =>
                                setReconcileDrafts((prev) => ({
                                  ...prev,
                                  [claim.id]: { ...draft, received_amount_minor: e.target.value },
                                }))
                              }
                              placeholder="10000"
                            />
                          </label>
                          <div className="vw-field">
                            <span>Action</span>
                            <button
                              type="button"
                              className="vw-btn vw-btn-secondary"
                              onClick={() => void handleReconcileDepositPayment(claim.id)}
                            >
                              {t.reconcilePaymentBtn}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 4: REGULATORY REPORTS & ZIP EXPORT */}
        <div className="vw-stack" hidden={activeTab !== 'reports'}>
          <section className="vw-card">
            <div className="vw-card-header">
              <div>
                <h2 className="vw-card-title">
                  Regulatory Coverage Matrix (SB 1383 · SB 253 Cat 5 · TRUE v2 · SB 54)
                </h2>
                <div className="muted">
                  Synthetic factors and incomplete weight-ticket coverage block official claims.
                </div>
              </div>
              {allowExport && (
                <div className="vw-row">
                  <select
                    className="vw-select"
                    style={{ width: 'auto' }}
                    value={framework}
                    onChange={(e) => setFramework(e.target.value as EsgFramework)}
                  >
                    <option value="TRUE_V2">TRUE_V2</option>
                    <option value="SB_1383">SB_1383</option>
                    <option value="SB_253_CAT5">SB_253_CAT5</option>
                    <option value="SB_54">SB_54</option>
                  </select>
                  <label className="vw-check-row">
                    <input
                      type="checkbox"
                      checked={signExport}
                      onChange={(e) => setSignExport(e.target.checked)}
                    />
                    <span>Sign &amp; Freeze</span>
                  </label>
                  <button
                    type="button"
                    className="vw-btn vw-btn-primary"
                    onClick={() => void handleGenerateReport()}
                  >
                    Generate ZIP Report
                  </button>
                </div>
              )}
            </div>

            <div className="vw-flat-list">
              <div className="vw-flat-row">
                <div className="vw-row-between">
                  <strong>SB 1383</strong>
                  <span className={sb1383Matrix?.compliant ? 'badge-success' : 'badge-warn'}>
                    {sb1383Matrix?.compliant ? 'COMPLIANT' : 'GAPS_PRESENT'}
                  </span>
                </div>
                <div className="muted">
                  Tier: {sb1383Matrix?.generator_tier ?? '—'} ·{' '}
                  {sb1383Matrix?.missing_obligations.join(', ') || 'All obligations evidenced'}
                </div>
              </div>

              <div className="vw-flat-row">
                <div className="vw-row-between">
                  <strong>SB 253 Cat 5</strong>
                  <span
                    className={
                      reportResult?.sb253_cat5?.official_export_blocked ? 'badge-danger' : 'badge-warn'
                    }
                  >
                    {reportResult?.sb253_cat5?.official_export_blocked
                      ? 'OFFICIAL_EXPORT_BLOCKED (SYNTHETIC)'
                      : 'NEEDS_REPORT_RUN'}
                  </span>
                </div>
                <div className="muted">
                  {reportResult?.sb253_cat5
                    ? `${reportResult.sb253_cat5.total_kg_co2e} kgCO2e (${reportResult.sb253_cat5.reporting_role})`
                    : 'Generate SB_253_CAT5 report to compute kgCO2e'}
                </div>
              </div>

              <div className="vw-flat-row">
                <div className="vw-row-between">
                  <strong>TRUE v2</strong>
                  <span className={trueV2Matrix.certification_eligible ? 'badge-success' : 'badge-warn'}>
                    {trueV2Matrix.certification_eligible ? 'ELIGIBLE (>=90%)' : 'INCOMPLETE_COVERAGE'}
                  </span>
                </div>
                <div className="muted">
                  Certified Diversion:{' '}
                  {massDiversion.certified_diversion_pct !== null
                    ? `${massDiversion.certified_diversion_pct.toFixed(2)}%`
                    : 'Omitted (incomplete)'}{' '}
                  · Gaps: {trueV2Matrix.blocking_gaps.join(', ') || 'None'}
                </div>
              </div>

              <div className="vw-flat-row">
                <div className="vw-row-between">
                  <strong>SB 54</strong>
                  <span className="badge-info">{sb54Matrix.watch_status.toUpperCase()}</span>
                </div>
                <div className="muted">
                  Calculations: {sb54Matrix.calculations_enabled ? 'Active' : 'Monitoring Only'}
                </div>
              </div>
            </div>

            {reportResult && (
              <div className="vw-alert-success">
                <div className="vw-row-between">
                  <div>
                    <strong>Export Ready:</strong> <code>{reportResult.report.framework}</code> Rev{' '}
                    {reportResult.report.revision_number} · SHA-256{' '}
                    <code>{reportResult.report.package_sha256.slice(0, 12)}…</code>
                  </div>
                  <button
                    type="button"
                    className="vw-btn vw-btn-primary vw-btn-sm"
                    disabled={downloadingReport}
                    onClick={() => void handleDownloadReportZip(reportResult.report.id)}
                  >
                    <Download size={13} aria-hidden="true" />
                    {downloadingReport ? 'Preparing ZIP…' : 'Download ZIP Bundle'}
                  </button>
                </div>
              </div>
            )}
          </section>
          </div>
        </div>
      </div>
    </div>
  );
}

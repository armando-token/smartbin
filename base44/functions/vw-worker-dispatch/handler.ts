import {
  canViewFinancials,
  VeriWasteError,
  type Citation,
  type DeadlineStatus,
  type OutboundPolicy,
  type RecipientChannel,
  type RunProfile,
} from '../../shared/contracts/index.ts';
import {
  evaluateCreditEligibilityClock,
  evaluateDailyMeasuredWeightWatchdog,
  evaluateEvergreen60DayNotice,
  evaluateInvoiceDiscrepancyWatchdog,
} from '../../shared/domain/index.ts';
import { isVeriWasteRole } from '../../shared/rbac.ts';
import {
  evaluateChannelPolicy,
  fetchPublicTariffViaMcp,
  simulateVoiceCallEvent,
} from '../../shared/adapters/index.ts';
import {
  claimAndExecuteJob,
  validateDisputePackageWithGuardian,
} from './auditPipeline.ts';
import {
  conditionalClaimByStatus,
  conditionalUpdateVersioned,
  emitTraceSpan,
  filterAllByQuery,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  mapDisputeDto,
  mapTariffSnapshotDto,
  mapWeightTicketDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  toCivilDate,
  todayLocalDate,
  toDtoId,
  toNullableNum,
  toNum,
  type Base44ClientLike,
} from './runtime.ts';

function toJson(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function timingSafeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function parseChannel(raw: unknown): RecipientChannel {
  if (
    raw === 'local_mailbox' ||
    raw === 'email' ||
    raw === 'whatsapp' ||
    raw === 'voice_sim' ||
    raw === 'manual_export'
  ) {
    return raw;
  }
  return 'local_mailbox';
}

export interface WorkerDispatchAuthOptions {
  readonly configuredWorkflowSecret?: string | null;
  readonly now?: () => Date;
}

async function authorizeWorkerInvocation(
  req: Request,
  base44: Base44ClientLike,
  body: Record<string, unknown>,
  options: WorkerDispatchAuthOptions
): Promise<{ actorRole: 'worker_system' | 'admin_smartwaste'; actorUserId: string }> {
  const configured = options.configuredWorkflowSecret?.trim() || null;
  const providedHeader = req.headers.get('x-vw-workflow-secret')?.trim() || null;
  const providedBody =
    typeof body.workflow_secret === 'string' && body.workflow_secret.trim()
      ? body.workflow_secret.trim()
      : null;
  const providedSecret = providedBody ?? providedHeader;

  if (configured && providedSecret && timingSafeEquals(configured, providedSecret)) {
    return { actorRole: 'worker_system', actorUserId: 'workflow-dispatcher' };
  }

  const session = await resolveAuthenticatedSession(base44);
  if (session.role === 'admin_smartwaste') {
    return { actorRole: 'admin_smartwaste', actorUserId: session.user_id };
  }
  throw new VeriWasteError(
    'VW_FORBIDDEN',
    `Role "${session.role}" cannot invoke worker dispatch`
  );
}

async function dispatchSingleOutboxMessage(
  base44: Base44ClientLike,
  outboxRow: Record<string, unknown> & { id: string },
  traceId: string,
  actorRole: string
): Promise<'sent' | 'skipped' | 'blocked' | 'failed'> {
  const srv = base44.asServiceRole;
  const outboxId = toDtoId(outboxRow);
  const orgId = String(outboxRow.org_id);
  const now = nowIso();

  const claimed = await conditionalClaimByStatus(
    srv.entities.OutboxMessage,
    String(outboxRow.id),
    ['pending'],
    {
      status: 'dispatching',
      lease_token: newUuid(),
      lease_expires_at: new Date(Date.now() + 120_000).toISOString(),
      attempt_count: toNum(outboxRow.attempt_count ?? outboxRow.attempts, 0) + 1,
      updated_at: now,
    }
  );
  if (!claimed) {
    return 'skipped';
  }

  const eventKey = `outbox:${outboxId}`;
  const consumed = await filterAllByQuery(srv.entities.ConsumedEvent, {
    event_id: outboxId,
    consumer_name: 'outbox_dispatcher',
  });
  if (consumed.length > 0) {
    await srv.entities.OutboxMessage.update(String(outboxRow.id), {
      status: 'sent',
      sent_at: now,
      updated_at: now,
    });
    return 'skipped';
  }

  try {
    const outboxPayload =
      outboxRow.payload && typeof outboxRow.payload === 'object'
        ? (outboxRow.payload as Record<string, unknown>)
        : {};
    const disputeId = String(
      outboxRow.aggregate_id ?? outboxPayload.dispute_id ?? outboxRow.dispute_id ?? ''
    );
    const disputeRow = await findOneByVwId(srv.entities.DisputeAction, disputeId, orgId);
    if (!disputeRow) {
      await srv.entities.OutboxMessage.update(String(outboxRow.id), {
        status: 'failed',
        external_ref: `ERR: Dispute "${disputeId}" not found`,
        updated_at: now,
      });
      return 'failed';
    }

    const auditId = String(disputeRow.audit_id);
    const auditRow = await findOneByVwId(srv.entities.InvoiceAudit, auditId, orgId);
    const siteId = auditRow ? String(auditRow.site_id) : String(disputeRow.site_id ?? '');
    const siteRow = siteId
      ? await findOneByVwId(srv.entities.Site, siteId, orgId)
      : null;
    const orgRow = await findOneByVwId(srv.entities.Organization, orgId);
    const vendorRow = siteRow?.vendor_id
      ? await findOneByVwId(srv.entities.VendorMaster, String(siteRow.vendor_id))
      : null;

    const disputeDto = mapDisputeDto(disputeRow);
    const channel = parseChannel(
      outboxPayload.recipient_channel ?? outboxRow.recipient_channel ?? disputeDto.recipient_channel
    );
    const recipientEmail =
      typeof outboxPayload.recipient_email === 'string'
        ? outboxPayload.recipient_email
        : typeof outboxRow.recipient_email === 'string'
          ? outboxRow.recipient_email
          : disputeDto.recipient_email;

    evaluateChannelPolicy({
      runProfile: (auditRow?.run_profile as RunProfile | undefined) ?? 'synthetic_local',
      dispatchEnabled: true,
      channelMode: 'local_mailbox',
      recipientChannel: channel,
      recipientEmail,
      outboundPolicy: (orgRow?.outbound_policy as OutboundPolicy | undefined) ?? undefined,
      approvedRecipients: Array.isArray(vendorRow?.approved_recipients)
        ? (vendorRow.approved_recipients as string[])
        : undefined,
    });

    const revRows = auditRow
      ? await filterAllByQuery(srv.entities.InvoiceRevision, {
          org_id: orgId,
          audit_id: auditId,
          revision_number: toNum(auditRow.latest_revision, 1),
        })
      : [];
    const currentRevisionId = revRows[0]
      ? toDtoId(revRows[0])
      : auditRow?.current_revision_id
        ? String(auditRow.current_revision_id)
        : null;
    const [lineRows, findingRows, linkRows] = auditId
      ? await Promise.all([
          filterAllByQuery(srv.entities.InvoiceLine, {
            audit_id: auditId,
            ...(currentRevisionId ? { revision_id: currentRevisionId } : {}),
          }),
          filterAllByQuery(srv.entities.Finding, {
            audit_id: auditId,
            ...(currentRevisionId ? { revision_id: currentRevisionId } : {}),
          }),
          filterAllByQuery(srv.entities.EvidenceLink, {
            audit_id: auditId,
          }),
        ])
      : [[], [], []];
    const linesById = new Map<string, Record<string, unknown>>();
    for (const lr of lineRows) {
      linesById.set(toDtoId(lr), lr);
    }

    const lineProvenance = disputeDto.package_payload.lines.map((pl) => {
      const fr = findingRows.find((f) => String(f.line_id ?? '') === pl.line_id);
      const lr = linesById.get(pl.line_id);
      const lineLinks = linkRows.filter((lk) => String(lk.line_id ?? '') === pl.line_id);
      const hasUnresolvedBadLink =
        lineLinks.length > 0 && lineLinks.every((lk) => lk.corroborated === false);
      const lineCitations =
        pl.citations.length > 0
          ? pl.citations
          : Array.isArray(lr?.citations)
            ? (lr.citations as Citation[])
            : [];
      return {
        line_id: pl.line_id,
        rule_source_type:
          typeof fr?.rule_source_type === 'string'
            ? fr.rule_source_type
            : typeof lr?.rule_source_type === 'string'
              ? lr.rule_source_type
              : lineCitations.find(
                  (c) => c.source_type === 'contract_rule' || c.source_type === 'tariff_snapshot'
                )?.source_type ?? null,
        contract_rule_id:
          typeof fr?.contract_rule_id === 'string'
            ? fr.contract_rule_id
            : typeof lr?.contract_rule_id === 'string'
              ? lr.contract_rule_id
              : null,
        evidence_corroborated: !hasUnresolvedBadLink,
        eligibility_deadline:
          typeof fr?.eligibility_deadline === 'string'
            ? fr.eligibility_deadline
            : typeof lr?.eligibility_deadline === 'string'
              ? lr.eligibility_deadline
              : null,
        deadline_status:
          ((fr?.deadline_status ?? lr?.deadline_status) as DeadlineStatus | undefined) ??
          undefined,
      };
    });

    const guardianRes = validateDisputePackageWithGuardian({
      package_payload: disputeDto.package_payload,
      package_digest: disputeDto.package_digest,
      expected_sealing_digest:
        typeof disputeRow.sealing_digest === 'string' ? disputeRow.sealing_digest : undefined,
      credit_window_days: toNum(vendorRow?.credit_window_days, 30),
      recipient_channel: channel,
      line_provenance: lineProvenance,
    });

    if (guardianRes.decision !== 'PASS') {
      await srv.entities.OutboxMessage.update(String(outboxRow.id), {
        status: 'failed',
        last_error: `Guardian blocked dispatch: ${guardianRes.reason_codes.join(', ')}`,
        updated_at: now,
      });
      await emitTraceSpan(base44, {
        orgId,
        siteId: siteId || null,
        traceId,
        runId: `outbox:${outboxId}`,
        actorRole,
        agentName: 'guardian',
        toolName: 'dispatch_outbox_gate',
        decision: 'BLOCK',
        reasonCode: guardianRes.reason_codes[0] ?? 'GUARDIAN_BLOCK',
        metadata: { outbox_id: outboxId, dispute_id: disputeId },
      });
      return 'blocked';
    }

    if (channel === 'voice_sim') {
      const voiceRec = simulateVoiceCallEvent({
        org_id: orgId,
        dispute_id: disputeId,
        action: 'initiate',
        outboundPolicy: (orgRow?.outbound_policy as OutboundPolicy | undefined) ?? undefined,
        requireVoiceEnabledForLive: false,
      });
      await srv.entities.VoiceCallEvent.create(
        omitNullish({
          vw_id: voiceRec.id,
          org_id: orgId,
          dispute_id: disputeId,
          call_sid: voiceRec.call_sid,
          state: voiceRec.state,
          human_joined: voiceRec.human_joined,
          recording_blocked: true,
          constitutes_financial_approval: false,
          created_at: now,
        })
      );
    } else {
      const recipient = recipientEmail ?? 'disputes@sandbox.veriwaste.local';
      const subject = `[VeriWaste Dispute Claim] ${disputeDto.package_payload.vendor_name} · ${disputeDto.package_payload.account_number} ($${(disputeDto.claimed_minor / 100).toFixed(2)})`;
      const bodyText = [
        `Dispute ID: ${disputeId}`,
        `Package Digest: ${disputeDto.package_digest}`,
        `Site: ${disputeDto.package_payload.site_name}`,
        `Period: ${disputeDto.package_payload.billing_period_start} to ${disputeDto.package_payload.billing_period_end}`,
        `Claimed Amount: $${(disputeDto.claimed_minor / 100).toFixed(2)} ${disputeDto.package_payload.currency}`,
        '',
        disputeDto.package_payload.draft_summary,
      ].join('\n');

      await srv.entities.MailboxMessage.create(
        omitNullish({
          vw_id: newUuid(),
          org_id: orgId,
          dispute_id: disputeId,
          outbox_id: outboxId,
          recipient,
          subject,
          body_text: bodyText,
          attachments: disputeDto.package_payload.attachment_object_ids,
          channel_mode: channel,
          external_ref: `sandbox:${outboxId}`,
          delivery_status: 'sent',
          created_at: now,
        })
      );
    }

    await srv.entities.ConsumedEvent.create({
      vw_id: newUuid(),
      org_id: orgId,
      consumer_name: 'outbox_dispatcher',
      event_id: outboxId,
      event_key: eventKey,
      event_type: 'outbox_dispatched',
      processed_at: now,
      consumed_at: now,
    });

    await srv.entities.OutboxMessage.update(String(outboxRow.id), {
      status: 'sent',
      sent_at: now,
      updated_at: now,
    });

    if (disputeDto.status === 'queued' || disputeDto.status === 'approved') {
      await conditionalUpdateVersioned(
        srv.entities.DisputeAction,
        String(disputeRow.id),
        disputeDto.expected_version,
        {
          status: 'sent',
          sent_at: now,
          updated_date: now,
        }
      );
    }

    return 'sent';
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    await srv.entities.OutboxMessage.update(String(outboxRow.id), {
      status: 'failed',
      last_error: errMsg,
      updated_at: nowIso(),
    });
    return 'failed';
  }
}

async function runReconcileDeliveryUnknown(
  base44: Base44ClientLike
): Promise<{ reconciled: number }> {
  const srv = base44.asServiceRole;
  const now = nowIso();
  let reconciled = 0;

  const unknownDisputes = await filterAllByQuery(srv.entities.DisputeAction, {
    status: 'delivery_unknown',
  });
  for (const d of unknownDisputes) {
    const disputeId = toDtoId(d);
    const msgs = await filterAllByQuery(srv.entities.MailboxMessage, {
      dispute_id: disputeId,
    });
    if (msgs.some((m) => m.delivery_status === 'sent' || m.delivery_status === 'delivered')) {
      const ver = toNum(d.expected_version, 1);
      await conditionalUpdateVersioned(
        srv.entities.DisputeAction,
        String(d.id),
        ver,
        {
          status: 'sent',
          sent_at: msgs[0]?.created_at ?? now,
          updated_date: now,
        }
      );
      reconciled += 1;
    }
  }
  return { reconciled };
}

async function runDiscrepancyWatchdogEvaluation(
  base44: Base44ClientLike,
  params: {
    auditId?: string;
    siteId?: string;
    orgId?: string;
    sweepAll?: boolean;
    traceId?: string;
    actorRole: string;
    nowDate: Date;
  }
): Promise<Record<string, unknown>> {
  const srv = base44.asServiceRole;
  let targetOrgId = params.orgId;
  let targetSiteId = params.siteId;

  if (params.auditId) {
    const auditRow = await findOneByVwId(srv.entities.InvoiceAudit, params.auditId);
    if (!auditRow) {
      return {
        audit_id: params.auditId,
        evaluated_rules: 0,
        triggered_alerts: 0,
        skipped_reason: 'audit_not_found',
      };
    }
    targetOrgId = String(auditRow.org_id ?? '');
    targetSiteId = String(auditRow.site_id ?? '');
  }

  const ruleQuery: Record<string, unknown> = {
    metric: 'invoice_discrepancy',
    status: 'active',
    ...(targetOrgId ? { org_id: targetOrgId } : {}),
    ...(targetSiteId ? { site_id: targetSiteId } : {}),
  };

  const candidateRules = await filterAllByQuery(
    srv.entities.WatchdogRule,
    ruleQuery,
    'created_at',
    200
  );

  if (candidateRules.length === 0) {
    return {
      ...(params.auditId ? { audit_id: params.auditId } : {}),
      ...(targetOrgId ? { org_id: targetOrgId } : {}),
      ...(targetSiteId ? { site_id: targetSiteId } : {}),
      evaluated_rules: 0,
      triggered_alerts: 0,
      results: [],
    };
  }

  // Group rules by org_id so audits, findings, sites, and profiles are loaded once per org
  const orgIds = Array.from(new Set(candidateRules.map((r) => String(r.org_id ?? '')).filter(Boolean)));
  const evalResults: Array<Record<string, unknown>> = [];
  let triggeredAlertsCount = 0;

  for (const orgId of orgIds) {
    const [orgSites, orgAudits, orgFindings, orgProfiles] = await Promise.all([
      filterAllByQuery(srv.entities.Site, { org_id: orgId }, undefined, 200),
      filterAllByQuery(srv.entities.InvoiceAudit, { org_id: orgId }, '-created_at', 500),
      filterAllByQuery(srv.entities.Finding, { org_id: orgId }, '-created_at', 1000),
      filterAllByQuery(srv.entities.UserAccessProfile, { org_id: orgId }, undefined, 500),
    ]);

    const siteMap = new Map<string, Record<string, unknown>>();
    for (const s of orgSites) {
      siteMap.set(toDtoId(s), s);
    }

    const orgRules = candidateRules.filter((r) => String(r.org_id ?? '') === orgId);
    for (const initialRule of orgRules) {
      const ruleId = toDtoId(initialRule);
      const siteId = String(initialRule.site_id ?? '');
      const siteRow = siteMap.get(siteId);
      const siteTimezone = String(siteRow?.timezone ?? 'America/Los_Angeles');
      const currentCivilDate = todayLocalDate(siteTimezone, params.nowDate);

      const ownerUserId = String(initialRule.owner_user_id ?? '');
      const ownerEmail = String(initialRule.owner_email ?? '').trim().toLowerCase();
      const ownerProfile = orgProfiles.find((p) => {
        const pUserId = String(p.vw_user_id ?? '');
        const pEmail = String(p.email ?? '').trim().toLowerCase();
        return (
          (ownerUserId && pUserId === ownerUserId) ||
          (ownerEmail && pEmail === ownerEmail)
        );
      });

      const ownerRole = ownerProfile?.veriwaste_role;
      const ownerSiteIds = Array.isArray(ownerProfile?.site_ids)
        ? ownerProfile.site_ids.map(String)
        : [];
      const ownerAuthorized = Boolean(
        ownerProfile &&
          ownerProfile.active !== false &&
          String(ownerProfile.org_id ?? '') === orgId &&
          isVeriWasteRole(ownerRole) &&
          canViewFinancials(ownerRole) &&
          hasSiteAccess(ownerRole, ownerSiteIds, siteId)
      );

      if (!ownerAuthorized) {
        await emitTraceSpan(base44, {
          orgId,
          siteId,
          traceId: params.traceId ?? newUuid(),
          runId: ruleId,
          actorRole: params.actorRole,
          agentName: 'WatchdogEngine',
          toolName: 'evaluate_discrepancy_watchdog',
          decision: 'BLOCK',
          reasonCode: 'WATCHDOG_OWNER_ACCESS_REVOKED',
          metadata: {
            rule_id: ruleId,
            civil_date: currentCivilDate,
            ...(params.auditId ? { audit_id: params.auditId } : {}),
          },
        });
        evalResults.push({
          rule_id: ruleId,
          site_id: siteId,
          skipped: true,
          reason: 'owner_access_revoked',
        });
        continue;
      }

      const evalOut = evaluateInvoiceDiscrepancyWatchdog({
        site_id: siteId,
        civil_date: currentCivilDate,
        threshold_minor: Math.max(0, Math.round(toNum(initialRule.threshold_minor, 0))),
        audits: orgAudits.map((a) => ({
          id: toDtoId(a),
          site_id: String(a.site_id ?? ''),
          invoice_number:
            typeof a.invoice_number === 'string' && a.invoice_number ? a.invoice_number : null,
          status: String(a.status ?? 'queued'),
          total_delta_minor: toNullableNum(a.total_delta_minor),
        })),
        findings: orgFindings.map((f) => ({
          audit_id: String(f.audit_id ?? ''),
          status: String(f.status ?? 'possible'),
          possible_minor: toNum(f.possible_minor, 0),
          validated_minor: toNum(f.validated_minor, 0),
        })),
      });

      const evalTs = nowIso();
      const dedupeKey = `${ruleId}:${currentCivilDate}`;
      let canonicalAlertId: string | null =
        typeof initialRule.last_alert_id === 'string' && initialRule.last_alert_id
          ? initialRule.last_alert_id
          : null;

      if (evalOut.exceeded && evalOut.observed_minor !== null) {
        triggeredAlertsCount += 1;

        let existingAlerts = await filterAllByQuery(
          srv.entities.WatchdogAlert,
          { org_id: orgId, dedupe_key: dedupeKey },
          'created_at',
          50
        );

        if (existingAlerts.length === 0) {
          const candidateAlertId = newUuid();
          await srv.entities.WatchdogAlert.create({
            vw_id: candidateAlertId,
            org_id: orgId,
            site_id: siteId,
            rule_id: ruleId,
            owner_user_id: ownerUserId,
            owner_email: ownerEmail,
            dedupe_key: dedupeKey,
            metric: 'invoice_discrepancy',
            civil_date: currentCivilDate,
            observed_kg: 0,
            threshold_kg: 0,
            observed_minor: evalOut.observed_minor,
            threshold_minor: evalOut.threshold_minor,
            ticket_ids: [],
            ticket_numbers: [],
            audit_ids: [...evalOut.audit_ids],
            invoice_numbers: [...evalOut.invoice_numbers],
            discrepancy_count: evalOut.discrepancy_count,
            status: 'open',
            triggered_at: evalTs,
            last_evaluated_at: evalTs,
            expected_version: 1,
            created_at: evalTs,
            updated_at: evalTs,
          });
          existingAlerts = await filterAllByQuery(
            srv.entities.WatchdogAlert,
            { org_id: orgId, dedupe_key: dedupeKey },
            'created_at',
            50
          );
        }

        if (existingAlerts.length > 0) {
          const sortedAlerts = [...existingAlerts].sort((a, b) => {
            const ca = String(a.created_at ?? '');
            const cb = String(b.created_at ?? '');
            if (ca !== cb) return ca.localeCompare(cb);
            return toDtoId(a).localeCompare(toDtoId(b));
          });
          const winner = sortedAlerts[0]!;
          const alertRowIdToUse = toDtoId(winner);
          canonicalAlertId = alertRowIdToUse;

          if (sortedAlerts.length > 1 && typeof srv.entities.WatchdogAlert.delete === 'function') {
            for (const extra of sortedAlerts.slice(1)) {
              await srv.entities.WatchdogAlert.delete(String(extra.id)).catch(() => {});
            }
          }

          for (let attempt = 0; attempt < 3; attempt += 1) {
            const freshAlert =
              attempt === 0
                ? winner
                : await findOneByVwId(srv.entities.WatchdogAlert, alertRowIdToUse, orgId);
            if (!freshAlert) break;
            const ver = toNum(freshAlert.expected_version, 1);
            try {
              await conditionalUpdateVersioned(
                srv.entities.WatchdogAlert,
                String(freshAlert.id),
                ver,
                {
                  observed_minor: evalOut.observed_minor,
                  threshold_minor: evalOut.threshold_minor,
                  audit_ids: [...evalOut.audit_ids],
                  invoice_numbers: [...evalOut.invoice_numbers],
                  discrepancy_count: evalOut.discrepancy_count,
                  last_evaluated_at: evalTs,
                }
              );
              break;
            } catch (err) {
              if (
                err instanceof VeriWasteError &&
                err.code === 'VW_VERSION_CONFLICT' &&
                attempt < 2
              ) {
                continue;
              }
              throw err;
            }
          }
        }
      }

      for (let attempt = 0; attempt < 3; attempt += 1) {
        const freshRule =
          attempt === 0
            ? initialRule
            : await findOneByVwId(srv.entities.WatchdogRule, ruleId, orgId);
        if (!freshRule) break;
        const ver = toNum(freshRule.expected_version, 1);
        try {
          await conditionalUpdateVersioned(
            srv.entities.WatchdogRule,
            String(freshRule.id),
            ver,
            {
              last_evaluated_at: evalTs,
              last_evaluated_date: currentCivilDate,
              last_observed_minor: evalOut.observed_minor,
              has_observed_data: evalOut.has_observed_data,
              last_evaluation_state: evalOut.evaluation_state,
              last_audit_ids: [...evalOut.audit_ids],
              last_invoice_numbers: [...evalOut.invoice_numbers],
              last_discrepancy_count: evalOut.discrepancy_count,
              ...(canonicalAlertId ? { last_alert_id: canonicalAlertId } : {}),
            },
            evalOut.observed_minor === null ? { last_observed_minor: '' } : undefined
          );
          break;
        } catch (err) {
          if (
            err instanceof VeriWasteError &&
            err.code === 'VW_VERSION_CONFLICT' &&
            attempt < 2
          ) {
            continue;
          }
          throw err;
        }
      }

      await emitTraceSpan(base44, {
        orgId,
        siteId,
        traceId: params.traceId ?? newUuid(),
        runId: ruleId,
        actorRole: params.actorRole,
        agentName: 'WatchdogEngine',
        toolName: 'evaluate_discrepancy_watchdog',
        decision: evalOut.exceeded ? 'REVIEW' : 'PASS',
        reasonCode: evalOut.exceeded
          ? 'WATCHDOG_DISCREPANCY_TRIGGERED'
          : 'WATCHDOG_EVALUATED_OK',
        metadata: {
          rule_id: ruleId,
          civil_date: currentCivilDate,
          observed_minor: evalOut.observed_minor,
          threshold_minor: evalOut.threshold_minor,
          discrepancy_count: evalOut.discrepancy_count,
          exceeded: evalOut.exceeded,
          alert_id: canonicalAlertId,
        },
      });

      evalResults.push({
        rule_id: ruleId,
        site_id: siteId,
        civil_date: currentCivilDate,
        observed_minor: evalOut.observed_minor,
        threshold_minor: evalOut.threshold_minor,
        discrepancy_count: evalOut.discrepancy_count,
        exceeded: evalOut.exceeded,
        alert_id: canonicalAlertId,
        audit_ids: [...evalOut.audit_ids],
      });
    }
  }

  return {
    ...(params.auditId ? { audit_id: params.auditId } : {}),
    ...(targetOrgId ? { org_id: targetOrgId } : {}),
    ...(targetSiteId ? { site_id: targetSiteId } : {}),
    evaluated_rules: evalResults.length,
    triggered_alerts: triggeredAlertsCount,
    results: evalResults,
  };
}

export async function handleWorkerDispatchRequest(
  req: Request,
  base44: Base44ClientLike,
  options: WorkerDispatchAuthOptions = {}
): Promise<Response> {
  let traceId: string | undefined;
  try {
    const parsedReq = await parseRequestPayload(req);
    traceId = parsedReq.traceId;
    const rawBody = parsedReq.body;
    const nested =
      (rawBody.payload && typeof rawBody.payload === 'object' && !Array.isArray(rawBody.payload)
        ? (rawBody.payload as Record<string, unknown>)
        : null) ??
      (rawBody.arguments && typeof rawBody.arguments === 'object' && !Array.isArray(rawBody.arguments)
        ? (rawBody.arguments as Record<string, unknown>)
        : null) ??
      (rawBody.data && typeof rawBody.data === 'object' && !Array.isArray(rawBody.data)
        ? (rawBody.data as Record<string, unknown>)
        : null) ??
      (rawBody.input && typeof rawBody.input === 'object' && !Array.isArray(rawBody.input)
        ? (rawBody.input as Record<string, unknown>)
        : null);
    const body = !parsedReq.action && nested ? { ...rawBody, ...nested } : rawBody;
    const action =
      parsedReq.action ||
      (typeof body.action === 'string' ? body.action.trim() : '');
    const auth = await authorizeWorkerInvocation(req, base44, body, options);
    const srv = base44.asServiceRole;

    if (action === 'process_job') {
      const jobIdParam = typeof body.job_id === 'string' && body.job_id ? body.job_id : null;
      const now = nowIso();
      let candidateJobs: Array<Record<string, unknown> & { id: string }> = [];

      if (jobIdParam) {
        const byVw = await findOneByVwId(srv.entities.ProcessingJob, jobIdParam);
        if (byVw) {
          candidateJobs = [byVw];
        } else {
          try {
            const byId = await srv.entities.ProcessingJob.get(jobIdParam);
            if (byId) candidateJobs = [byId];
          } catch {
            // not found
          }
        }
        if (candidateJobs.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `ProcessingJob "${jobIdParam}" not found`);
        }
      } else {
        const queued = await filterAllByQuery(
          srv.entities.ProcessingJob,
          { status: 'queued' },
          'created_at',
          10
        );
        candidateJobs = queued.filter(
          (j) => !j.next_run_at || String(j.next_run_at) <= now
        );
      }

      const processedJobIds: string[] = [];
      for (const jobRow of candidateJobs) {
        const ok = await claimAndExecuteJob(base44, jobRow);
        if (ok) processedJobIds.push(toDtoId(jobRow));
      }

      return toJson({
        processed_count: processedJobIds.length,
        processed_job_ids: processedJobIds,
        actor_role: auth.actorRole,
      });
    }

    if (action === 'dispatch_outbox') {
      const outboxIdParam =
        typeof body.outbox_id === 'string' && body.outbox_id ? body.outbox_id : null;
      const now = nowIso();
      let candidateOutbox: Array<Record<string, unknown> & { id: string }> = [];

      if (outboxIdParam) {
        const byVw = await findOneByVwId(srv.entities.OutboxMessage, outboxIdParam);
        if (byVw) {
          candidateOutbox = [byVw];
        } else {
          try {
            const byId = await srv.entities.OutboxMessage.get(outboxIdParam);
            if (byId) candidateOutbox = [byId];
          } catch {
            // not found
          }
        }
        if (candidateOutbox.length === 0) {
          throw new VeriWasteError('VW_NOT_FOUND', `OutboxMessage "${outboxIdParam}" not found`);
        }
      } else {
        const pending = await filterAllByQuery(
          srv.entities.OutboxMessage,
          { status: 'pending' },
          'created_at',
          20
        );
        candidateOutbox = pending.filter((m) => {
          const nextAt = m.next_attempt_at ?? m.next_run_at;
          return !nextAt || String(nextAt) <= now;
        });
      }

      const results: Array<{ outbox_id: string; status: string }> = [];
      for (const ob of candidateOutbox) {
        const outcome = await dispatchSingleOutboxMessage(
          base44,
          ob,
          traceId,
          auth.actorRole
        );
        results.push({ outbox_id: toDtoId(ob), status: outcome });
      }

      return toJson({
        dispatched_count: results.filter((r) => r.status === 'sent').length,
        results,
      });
    }

    if (action === 'cron_tick') {
      const requestedJob =
        typeof body.job_name === 'string' && body.job_name ? body.job_name : 'all';
      const civilDate = todayLocalDate();
      const jobsToRun =
        requestedJob === 'all'
          ? [
              'daily_tariff_sync',
              'morning_deadline_check',
              'nightly_credit_reconcile',
              'reconcile_delivery_unknown',
              'daily_watchdog_sweep',
            ]
          : [requestedJob];

      const summary: Record<string, unknown> = {};
      const now = nowIso();

      for (const jobName of jobsToRun) {
        const existingRun = await filterAllByQuery(srv.entities.CronRun, {
          job_name: jobName,
          local_date: civilDate,
        });
        if (existingRun.length > 0 && existingRun[0]!.status === 'completed') {
          summary[jobName] = { skipped: true, reason: 'already_completed_today' };
          continue;
        }

        const cronRunId = newUuid();
        let jobResult: Record<string, unknown> = {};

        if (jobName === 'daily_tariff_sync') {
          const sources = await filterAllByQuery(srv.entities.TariffSource, {});
          const snapshots = await filterAllByQuery(srv.entities.MunicipalTariffSnapshot, {});
          const latestDto = snapshots[0] ? mapTariffSnapshotDto(snapshots[0]) : null;
          let createdCount = 0;
          for (const src of sources) {
            const rawUrl = src.allowed_url ?? src.url;
            if (typeof rawUrl !== 'string' || !rawUrl.trim()) continue;
            const res = await fetchPublicTariffViaMcp({
              source_id: toDtoId(src),
              jurisdiction: String(src.jurisdiction ?? latestDto?.jurisdiction ?? 'san_francisco_ca'),
              customer_class:
                (src.customer_class as 'commercial' | undefined) ??
                latestDto?.customer_class ??
                'commercial',
              url: rawUrl,
              parser_version: String(
                src.parser_id ??
                  src.parser_version ??
                  latestDto?.parser_version ??
                  'recology-sf-v1'
              ),
              effective_from: String(latestDto?.effective_from ?? '2026-10-01'),
              runProfile: 'synthetic_local',
              replayMode: true,
              archivedSnapshot: latestDto,
              existingApprovedSnapshot: latestDto?.status === 'approved' ? latestDto : null,
            });
            if (res.status === 'candidate_created' && res.candidate_snapshot) {
              const cand = res.candidate_snapshot;
              await srv.entities.MunicipalTariffSnapshot.create(
                omitNullish({
                  vw_id: newUuid(),
                  source_id: cand.source_id,
                  jurisdiction: cand.jurisdiction,
                  source_url: cand.source_url,
                  customer_class: cand.customer_class,
                  fetched_at: cand.fetched_at,
                  effective_from: cand.effective_from,
                  effective_to: cand.effective_to ?? undefined,
                  raw_object_sha256: cand.raw_object_sha256,
                  parser_version: cand.parser_version,
                  parsed_rules: cand.parsed_rules,
                  raw_content_ref: cand.raw_content_ref,
                  is_live: cand.is_live,
                  is_replay: cand.is_replay,
                  status: 'candidate',
                  created_at: nowIso(),
                })
              );
              createdCount += 1;
            }
          }
          jobResult = { checked_sources: sources.length, candidates_created: createdCount };
        } else if (jobName === 'morning_deadline_check') {
          const openFindings = await filterAllByQuery(srv.entities.Finding, {
            status: 'validated',
          });
          let checked = 0;
          let updatedDeadlines = 0;
          for (const f of openFindings) {
            if (typeof f.eligibility_deadline !== 'string') continue;
            checked += 1;
            const clock = evaluateCreditEligibilityClock({
              service_date: typeof f.service_date === 'string' ? f.service_date : civilDate,
              as_of_date: civilDate,
              received_date: String(f.service_date ?? civilDate),
              notification_date: null,
              acknowledgment_date: null,
              credit_window_days: 30,
            });
            const newStatus = clock.deadline_status;
            if (f.deadline_status !== newStatus) {
              await srv.entities.Finding.update(String(f.id), {
                deadline_status: newStatus,
              });
              updatedDeadlines += 1;
            }
          }
          const reviews = await filterAllByQuery(srv.entities.ContractReview, {});
          let evergreenNotices = 0;
          for (const rev of reviews) {
            if (typeof rev.renewal_effective_date === 'string') {
              const ev = evaluateEvergreen60DayNotice({
                renewal_effective_local_date: rev.renewal_effective_date,
                notice_days: 60,
                sent_local_date: null,
                received_local_date: null,
                required_channel: 'local_mailbox',
                actual_channel: 'local_mailbox',
              });
              if (ev.notice_deadline_local_date <= civilDate) {
                evergreenNotices += 1;
              }
            }
          }
          jobResult = {
            findings_checked: checked,
            updated_deadlines: updatedDeadlines,
            evergreen_notices_due: evergreenNotices,
          };
        } else if (jobName === 'nightly_credit_reconcile') {
          const disputes = await filterAllByQuery(srv.entities.DisputeAction, {});
          let reconciledChecks = 0;
          for (const d of disputes) {
            const allocs = await filterAllByQuery(srv.entities.DisputeCreditAllocation, {
              dispute_id: toDtoId(d),
            });
            const sumAlloc = allocs.reduce((acc, a) => acc + toNum(a.allocated_minor, 0), 0);
            if (sumAlloc > 0 && sumAlloc !== toNum(d.credited_minor, 0)) {
              const ver = toNum(d.expected_version, 1);
              await conditionalUpdateVersioned(srv.entities.DisputeAction, String(d.id), ver, {
                credited_minor: Math.min(sumAlloc, toNum(d.claimed_minor, sumAlloc)),
              });
              reconciledChecks += 1;
            }
          }
          jobResult = { repaired_disputes: reconciledChecks };
        } else if (jobName === 'reconcile_delivery_unknown') {
          jobResult = await runReconcileDeliveryUnknown(base44);
        } else if (jobName === 'daily_watchdog_sweep') {
          jobResult = await runDiscrepancyWatchdogEvaluation(base44, {
            sweepAll: true,
            traceId,
            actorRole: auth.actorRole,
            nowDate: options.now ? options.now() : new Date(),
          });
        } else {
          jobResult = { skipped: true, reason: `unknown_job:${jobName}` };
        }

        await srv.entities.CronRun.create({
          vw_id: cronRunId,
          job_name: jobName,
          local_date: civilDate,
          timezone: 'America/Los_Angeles',
          status: 'completed',
          started_at: now,
          finished_at: nowIso(),
        });
        summary[jobName] = jobResult;
      }

      return toJson({ civil_date: civilDate, summary });
    }

    if (action === 'recover_stale') {
      const now = nowIso();
      let recoveredJobs = 0;
      let recoveredOutbox = 0;

      const runningJobs = await filterAllByQuery(srv.entities.ProcessingJob, {
        status: 'running',
      });
      for (const j of runningJobs) {
        if (typeof j.lease_expires_at === 'string' && j.lease_expires_at < now) {
          const attempts = toNum(j.attempt_count ?? j.attempts, 0);
          const maxAttempts = toNum(j.max_attempts, 5);
          await srv.entities.ProcessingJob.update(String(j.id), {
            status: attempts >= maxAttempts ? 'dead_letter' : 'queued',
            lease_token: undefined,
            lease_expires_at: undefined,
            next_run_at: now,
            updated_at: now,
          });
          recoveredJobs += 1;
        }
      }

      const staleOutbox = await filterAllByQuery(srv.entities.OutboxMessage, {
        status: 'dispatching',
      });
      for (const ob of staleOutbox) {
        const expAt = typeof ob.lease_expires_at === 'string' ? ob.lease_expires_at : '';
        if (!expAt || expAt < now) {
          const attempts = toNum(ob.attempt_count ?? ob.attempts, 0);
          await srv.entities.OutboxMessage.update(String(ob.id), {
            status: attempts >= 5 ? 'failed' : 'pending',
            next_attempt_at: now,
            updated_at: now,
          });
          recoveredOutbox += 1;
        }
      }

      const deliveryUnknownRes = await runReconcileDeliveryUnknown(base44);

      return toJson({
        recovered_jobs: recoveredJobs,
        recovered_outbox: recoveredOutbox,
        delivery_unknown_reconciled: deliveryUnknownRes.reconciled,
      });
    }

    if (action === 'evaluate_weight_watchdog') {
      const ticketIdParam =
        typeof body.ticket_id === 'string' && body.ticket_id.trim() ? body.ticket_id.trim() : '';
      if (!ticketIdParam) {
        throw new VeriWasteError('VW_VALIDATION_ERROR', 'ticket_id is required');
      }

      const ticketRow = await findOneByVwId(srv.entities.WeightTicket, ticketIdParam);
      if (!ticketRow) {
        return toJson({
          ticket_id: ticketIdParam,
          evaluated_rules: 0,
          triggered_alerts: 0,
          skipped_reason: 'ticket_not_found',
        });
      }

      const orgId = String(ticketRow.org_id ?? '');
      const siteId = String(ticketRow.site_id ?? '');
      const ticketDate = toCivilDate(ticketRow.transfer_date);
      const siteRow = await findOneByVwId(srv.entities.Site, siteId, orgId);
      const siteTimezone = String(siteRow?.timezone ?? 'America/Los_Angeles');
      const nowDate = options.now ? options.now() : new Date();
      const currentCivilDate = todayLocalDate(siteTimezone, nowDate);

      if (ticketDate !== currentCivilDate) {
        return toJson({
          ticket_id: toDtoId(ticketRow),
          org_id: orgId,
          site_id: siteId,
          ticket_date: ticketDate,
          civil_date: currentCivilDate,
          evaluated_rules: 0,
          triggered_alerts: 0,
          skipped_reason: 'ticket_not_on_current_civil_date',
        });
      }

      const [rawActiveRules, rawSiteDayTickets, orgProfiles] = await Promise.all([
        filterAllByQuery(
          srv.entities.WatchdogRule,
          { org_id: orgId, site_id: siteId, status: 'active' },
          'created_at',
          200
        ),
        filterAllByQuery(
          srv.entities.WeightTicket,
          { org_id: orgId, site_id: siteId, transfer_date: currentCivilDate },
          'created_at',
          1000
        ),
        filterAllByQuery(srv.entities.UserAccessProfile, { org_id: orgId }, undefined, 500),
      ]);
      const activeRules = rawActiveRules.filter(
        (r) => !r.metric || r.metric === 'daily_measured_weight_kg'
      );

      if (activeRules.length === 0) {
        return toJson({
          ticket_id: toDtoId(ticketRow),
          org_id: orgId,
          site_id: siteId,
          civil_date: currentCivilDate,
          evaluated_rules: 0,
          triggered_alerts: 0,
          results: [],
        });
      }

      const siteDayTickets = rawSiteDayTickets.map(mapWeightTicketDto);
      const evalResults: Array<Record<string, unknown>> = [];
      let triggeredAlertsCount = 0;

      for (const initialRule of activeRules) {
        const ruleId = toDtoId(initialRule);
        const ownerUserId = String(initialRule.owner_user_id ?? '');
        const ownerEmail = String(initialRule.owner_email ?? '').trim().toLowerCase();

        // Fail-closed background permission re-validation for the rule owner
        const ownerProfile = orgProfiles.find((p) => {
          const pUserId = String(p.vw_user_id ?? '');
          const pEmail = String(p.email ?? '').trim().toLowerCase();
          return (
            (ownerUserId && pUserId === ownerUserId) ||
            (ownerEmail && pEmail === ownerEmail)
          );
        });

        const ownerRole = ownerProfile?.veriwaste_role;
        const ownerSiteIds = Array.isArray(ownerProfile?.site_ids)
          ? ownerProfile.site_ids.map(String)
          : [];
        const ownerAuthorized = Boolean(
          ownerProfile &&
            ownerProfile.active !== false &&
            String(ownerProfile.org_id ?? '') === orgId &&
            isVeriWasteRole(ownerRole) &&
            hasSiteAccess(ownerRole, ownerSiteIds, siteId)
        );

        if (!ownerAuthorized) {
          await emitTraceSpan(base44, {
            orgId,
            siteId,
            traceId: traceId ?? newUuid(),
            runId: ruleId,
            actorRole: auth.actorRole,
            agentName: 'WatchdogEngine',
            toolName: 'evaluate_weight_watchdog',
            decision: 'BLOCK',
            reasonCode: 'WATCHDOG_OWNER_ACCESS_REVOKED',
            metadata: {
              rule_id: ruleId,
              civil_date: currentCivilDate,
              ticket_id: toDtoId(ticketRow),
            },
          });
          evalResults.push({
            rule_id: ruleId,
            skipped: true,
            reason: 'owner_access_revoked',
          });
          continue;
        }

        const evalOut = evaluateDailyMeasuredWeightWatchdog({
          site_id: siteId,
          civil_date: currentCivilDate,
          threshold_kg: toNum(initialRule.threshold_kg, 0),
          tickets: siteDayTickets,
        });

        const evalTs = nowIso();
        const dedupeKey = `${ruleId}:${currentCivilDate}`;
        let canonicalAlertId: string | null =
          typeof initialRule.last_alert_id === 'string' && initialRule.last_alert_id
            ? initialRule.last_alert_id
            : null;

        if (evalOut.exceeded && evalOut.observed_kg !== null) {
          triggeredAlertsCount += 1;

          // Step 1: Upsert deduplicated alert safely (recovering from prior partial failure or concurrent writers)
          let alertRowIdToUse: string | null = null;
          let existingAlerts = await filterAllByQuery(
            srv.entities.WatchdogAlert,
            { org_id: orgId, dedupe_key: dedupeKey },
            'created_at',
            50
          );

          if (existingAlerts.length === 0) {
            const candidateAlertId = newUuid();
            await srv.entities.WatchdogAlert.create({
              vw_id: candidateAlertId,
              org_id: orgId,
              site_id: siteId,
              rule_id: ruleId,
              owner_user_id: ownerUserId,
              owner_email: ownerEmail,
              dedupe_key: dedupeKey,
              metric: 'daily_measured_weight_kg',
              civil_date: currentCivilDate,
              observed_kg: evalOut.observed_kg,
              threshold_kg: evalOut.threshold_kg,
              ticket_ids: [...evalOut.ticket_ids],
              ticket_numbers: [...evalOut.ticket_numbers],
              status: 'open',
              triggered_at: evalTs,
              last_evaluated_at: evalTs,
              expected_version: 1,
              created_at: evalTs,
              updated_at: evalTs,
            });
            existingAlerts = await filterAllByQuery(
              srv.entities.WatchdogAlert,
              { org_id: orgId, dedupe_key: dedupeKey },
              'created_at',
              50
            );
          }

          if (existingAlerts.length > 0) {
            const sortedAlerts = [...existingAlerts].sort((a, b) => {
              const ca = String(a.created_at ?? '');
              const cb = String(b.created_at ?? '');
              if (ca !== cb) return ca.localeCompare(cb);
              return toDtoId(a).localeCompare(toDtoId(b));
            });
            const winner = sortedAlerts[0]!;
            alertRowIdToUse = toDtoId(winner);
            canonicalAlertId = alertRowIdToUse;

            // Remove any duplicate alert created under simultaneous race
            if (sortedAlerts.length > 1 && typeof srv.entities.WatchdogAlert.delete === 'function') {
              for (const extra of sortedAlerts.slice(1)) {
                await srv.entities.WatchdogAlert.delete(String(extra.id)).catch(() => {});
              }
            }

            // Update canonical alert with latest versioned concurrency retry
            for (let attempt = 0; attempt < 3; attempt += 1) {
              const freshAlert =
                attempt === 0 ? winner : await findOneByVwId(srv.entities.WatchdogAlert, alertRowIdToUse, orgId);
              if (!freshAlert) break;
              const ver = toNum(freshAlert.expected_version, 1);
              try {
                await conditionalUpdateVersioned(
                  srv.entities.WatchdogAlert,
                  String(freshAlert.id),
                  ver,
                  {
                    observed_kg: evalOut.observed_kg,
                    threshold_kg: evalOut.threshold_kg,
                    ticket_ids: [...evalOut.ticket_ids],
                    ticket_numbers: [...evalOut.ticket_numbers],
                    last_evaluated_at: evalTs,
                  }
                );
                break;
              } catch (err) {
                if (
                  err instanceof VeriWasteError &&
                  err.code === 'VW_VERSION_CONFLICT' &&
                  attempt < 2
                ) {
                  continue;
                }
                throw err;
              }
            }
          }
        }

        // Step 2: Update WatchdogRule with latest evaluation snapshot via versioned concurrency
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const freshRule =
            attempt === 0 ? initialRule : await findOneByVwId(srv.entities.WatchdogRule, ruleId, orgId);
          if (!freshRule) break;
          const ver = toNum(freshRule.expected_version, 1);
          try {
            await conditionalUpdateVersioned(
              srv.entities.WatchdogRule,
              String(freshRule.id),
              ver,
              {
                last_evaluated_at: evalTs,
                last_evaluated_date: currentCivilDate,
                last_observed_kg: evalOut.observed_kg,
                has_observed_data: evalOut.has_observed_data,
                last_evaluation_state: evalOut.evaluation_state,
                last_ticket_ids: [...evalOut.ticket_ids],
                ...(canonicalAlertId ? { last_alert_id: canonicalAlertId } : {}),
              },
              evalOut.observed_kg === null ? { last_observed_kg: '' } : undefined
            );
            break;
          } catch (err) {
            if (
              err instanceof VeriWasteError &&
              err.code === 'VW_VERSION_CONFLICT' &&
              attempt < 2
            ) {
              continue;
            }
            throw err;
          }
        }

        await emitTraceSpan(base44, {
          orgId,
          siteId,
          traceId: traceId ?? newUuid(),
          runId: ruleId,
          actorRole: auth.actorRole,
          agentName: 'WatchdogEngine',
          toolName: 'evaluate_weight_watchdog',
          decision: evalOut.exceeded ? 'REVIEW' : 'PASS',
          reasonCode: evalOut.exceeded
            ? 'WATCHDOG_THRESHOLD_EXCEEDED'
            : 'WATCHDOG_EVALUATED_OK',
          metadata: {
            rule_id: ruleId,
            civil_date: currentCivilDate,
            observed_kg: evalOut.observed_kg,
            threshold_kg: evalOut.threshold_kg,
            has_observed_data: evalOut.has_observed_data,
            ticket_count: evalOut.ticket_count,
            exceeded: evalOut.exceeded,
            alert_id: canonicalAlertId,
          },
        });

        evalResults.push({
          rule_id: ruleId,
          civil_date: currentCivilDate,
          observed_kg: evalOut.observed_kg,
          threshold_kg: evalOut.threshold_kg,
          has_observed_data: evalOut.has_observed_data,
          evaluation_state: evalOut.evaluation_state,
          exceeded: evalOut.exceeded,
          alert_id: canonicalAlertId,
          ticket_ids: [...evalOut.ticket_ids],
        });
      }

      return toJson({
        ticket_id: toDtoId(ticketRow),
        org_id: orgId,
        site_id: siteId,
        civil_date: currentCivilDate,
        evaluated_rules: evalResults.length,
        triggered_alerts: triggeredAlertsCount,
        results: evalResults,
      });
    }

    if (action === 'evaluate_discrepancy_watchdog') {
      const auditIdParam =
        typeof body.audit_id === 'string' && body.audit_id.trim() ? body.audit_id.trim() : undefined;
      const siteIdParam =
        typeof body.site_id === 'string' && body.site_id.trim() ? body.site_id.trim() : undefined;
      const orgIdParam =
        typeof body.org_id === 'string' && body.org_id.trim() ? body.org_id.trim() : undefined;
      const sweepAll = body.sweep_all === true || (!auditIdParam && !siteIdParam);

      const res = await runDiscrepancyWatchdogEvaluation(base44, {
        auditId: auditIdParam,
        siteId: siteIdParam,
        orgId: orgIdParam,
        sweepAll,
        traceId,
        actorRole: auth.actorRole,
        nowDate: options.now ? options.now() : new Date(),
      });
      return toJson(res);
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`, {
      received_keys: Object.keys(rawBody),
    });
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}

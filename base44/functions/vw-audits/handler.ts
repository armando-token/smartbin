import {
  canViewFinancials,
  CreateAuditRequestSchema,
  projectAuditForRole,
  RevalidateHistoricalAuditsRequestSchema,
  UuidSchema,
  type AuditDetailResponse,
  type AuditListItem,
  type FinancialSummaryBuckets,
} from '../../shared/contracts/index.ts';
import { claimAndExecuteJob } from './auditPipeline.ts';
import {
  assertValidStoredObject,
  emitTraceSpan,
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  jsonErrorResponse,
  mapAuditDto,
  mapAuditRevalidationDto,
  mapDisputeDto,
  mapEvidenceLinkDto,
  mapFindingDto,
  mapInvoiceLineDto,
  mapRevisionDto,
  newUuid,
  nowIso,
  omitNullish,
  parseRequestPayload,
  resolveAuthenticatedSession,
  toDtoId,
  toNullableCivilDate,
  toNum,
  VeriWasteError,
  zodParse,
  type Base44ClientLike,
} from './runtime.ts';

export async function handleAuditsRequest(
  req: Request,
  client: Base44ClientLike
): Promise<Response> {
  let traceId: string | undefined;
  try {
    const session = await resolveAuthenticatedSession(client);
    const parsed = await parseRequestPayload(req);
    traceId = parsed.traceId;
    const action = parsed.action || 'list_audits';

    if (action === 'create_audit') {
      if (!canViewFinancials(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" is not permitted to create invoice audits`
        );
      }

      const body = zodParse(CreateAuditRequestSchema, parsed.body);
      if (!hasSiteAccess(session.role, session.site_ids, body.site_id)) {
        throw new VeriWasteError('VW_FORBIDDEN', 'Site access denied');
      }

      const site = await findOneByVwId(client.asServiceRole.entities.Site, body.site_id, session.org_id);
      if (!site) {
        throw new VeriWasteError('VW_NOT_FOUND', `Site "${body.site_id}" not found`);
      }

      const obj = await assertValidStoredObject(
        client,
        session.org_id,
        body.object_id,
        null,
        'Object'
      );
      if (String(obj.purpose) !== 'invoice_pdf') {
        throw new VeriWasteError(
          'VW_VALIDATION_ERROR',
          `Object "${body.object_id}" has purpose "${String(obj.purpose)}"; audits require purpose="invoice_pdf"`,
          { reason_code: 'INVALID_OBJECT_PURPOSE_FOR_AUDIT', purpose: obj.purpose }
        );
      }

      const objSha = String(obj.sha256);
      // E07: Same SHA-256 on same org + site deduplicates to existing audit/revision
      const existingRevs = await client.asServiceRole.entities.InvoiceRevision.filter({
        org_id: session.org_id,
        object_sha256: objSha,
      });
      if (existingRevs.length > 0) {
        const siteAudits = await client.asServiceRole.entities.InvoiceAudit.filter({
          org_id: session.org_id,
          site_id: body.site_id,
        });
        const siteAuditIds = new Set(siteAudits.map((a) => toDtoId(a)));
        const matchedRev = existingRevs
          .filter((r) => siteAuditIds.has(String(r.audit_id)))
          .sort((a, b) => toNum(b.revision_number, 1) - toNum(a.revision_number, 1))[0];
        if (matchedRev) {
          return Response.json(
            {
              audit_id: String(matchedRev.audit_id),
              revision_number: toNum(matchedRev.revision_number, 1),
              deduplicated: true as const,
            },
            { status: 200 }
          );
        }
      }

      // Pin active contract_rule_ids and tariff_snapshot_ids at enqueue time
      const siteVendorAcct = String(site.vendor_account_number ?? '').toLowerCase();
      const orgRules = await client.asServiceRole.entities.ContractRule.filter({
        org_id: session.org_id,
        status: 'approved',
      });
      const pinnedRules = orgRules
        .filter((r) => {
          const rSite = r.site_id ? String(r.site_id) : null;
          if (rSite === body.site_id) return true;
          if (rSite !== null) return false;
          const rAcct = r.vendor_account_number ? String(r.vendor_account_number).toLowerCase() : null;
          return !rAcct || rAcct === siteVendorAcct;
        })
        .sort(
          (a, b) =>
            toNum(a.precedence_tier, a.site_id ? 10 : 20) -
              toNum(b.precedence_tier, b.site_id ? 10 : 20) ||
            toNum(b.priority, 100) - toNum(a.priority, 100) ||
            String(a.effective_from).localeCompare(String(b.effective_from))
        );
      const contractRuleIds = pinnedRules.map((r) => toDtoId(r));

      const allTariffs = await client.asServiceRole.entities.MunicipalTariffSnapshot.filter({
        status: 'approved',
      });
      const tariffSnapshotIds = allTariffs
        .filter((t) => !t.org_id || String(t.org_id) === session.org_id)
        .sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)))
        .map((t) => toDtoId(t));

      const runId = newUuid();
      const auditId = newUuid();
      const revisionId = newUuid();
      const jobId = newUuid();
      const ts = nowIso();

      await client.asServiceRole.entities.InvoiceAudit.create(
        omitNullish({
          vw_id: auditId,
          org_id: session.org_id,
          site_id: body.site_id,
          latest_revision: 1,
          status: 'queued',
          revalidation_status: 'current',
          active_run_id: runId,
          calculation_manifest: {
            queued_at: ts,
            trace_id: parsed.traceId,
            pinned_contract_rule_ids: contractRuleIds,
            pinned_tariff_snapshot_ids: tariffSnapshotIds,
          },
          created_at: ts,
          updated_at: ts,
        })
      );

      await client.asServiceRole.entities.InvoiceRevision.create(
        omitNullish({
          vw_id: revisionId,
          org_id: session.org_id,
          audit_id: auditId,
          revision_number: 1,
          object_id: body.object_id,
          object_sha256: objSha,
          created_at: ts,
        })
      );

      const jobRow = await client.asServiceRole.entities.ProcessingJob.create(
        omitNullish({
          vw_id: jobId,
          org_id: session.org_id,
          site_id: body.site_id,
          actor_user_id: session.user_id,
          actor_role: session.role,
          site_ids: session.site_ids,
          job_type: 'audit_invoice',
          aggregate_id: auditId,
          status: 'queued',
          stage: 'queued',
          payload: {
            audit_id: auditId,
            revision_id: revisionId,
            object_id: body.object_id,
            object_sha256: objSha,
            site_id: body.site_id,
            contract_revision: body.contract_revision ?? null,
            trace_id: parsed.traceId,
            run_id: runId,
            contract_rule_ids: contractRuleIds,
            tariff_snapshot_ids: tariffSnapshotIds,
          },
          attempt_count: 0,
          max_attempts: 5,
          idempotency_key: `audit:${auditId}:rev:1`,
          created_at: ts,
          updated_at: ts,
        })
      );

      await emitTraceSpan(client, {
        orgId: session.org_id,
        siteId: body.site_id,
        traceId: parsed.traceId,
        jobId,
        runId,
        actorRole: session.role,
        agentName: 'Coordinator',
        toolName: 'audits.enqueue',
        decision: 'COMPLETE',
        reasonCode: 'AUDIT_QUEUED',
        metadata: {
          audit_id: auditId,
          site_id: body.site_id,
          revision_number: 1,
          contract_rule_count: contractRuleIds.length,
          tariff_snapshot_count: tariffSnapshotIds.length,
        },
      });

      if (parsed.body.run_inline !== false) {
        try {
          await claimAndExecuteJob(client, jobRow);
        } catch {
          // Job state & retry recorded in ProcessingJob; audit reflects current state
        }
      }

      // Re-resolve audit_id in case E07 revision+1 linked to an existing parent audit
      const revCheck = await findOneByVwId(
        client.asServiceRole.entities.InvoiceRevision,
        revisionId,
        session.org_id
      );
      const finalAuditId = revCheck ? String(revCheck.audit_id) : auditId;
      const finalAuditRow = await findOneByVwId(
        client.asServiceRole.entities.InvoiceAudit,
        finalAuditId,
        session.org_id
      );

      return Response.json(
        {
          audit_id: finalAuditId,
          revision_number: finalAuditRow ? toNum(finalAuditRow.latest_revision, 1) : 1,
          job_id: jobId,
          trace_id: parsed.traceId,
          deduplicated: false as const,
        },
        { status: 202 }
      );
    }

    if (action === 'list_audits') {
      if (!canViewFinancials(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot list financial invoice audits`
        );
      }

      const [auditRows, findingRows, disputeRows, lineRows] = await Promise.all([
        client.asServiceRole.entities.InvoiceAudit.filter({ org_id: session.org_id }, '-created_at', 500),
        client.asServiceRole.entities.Finding.filter({ org_id: session.org_id }, undefined, 2000),
        client.asServiceRole.entities.DisputeAction.filter({ org_id: session.org_id }, undefined, 1000),
        client.asServiceRole.entities.InvoiceLine.filter({ org_id: session.org_id }, undefined, 2000),
      ]);

      const findingsByAudit = new Map<string, Record<string, unknown>[]>();
      for (const f of findingRows) {
        const aId = String(f.audit_id);
        const list = findingsByAudit.get(aId) ?? [];
        list.push(f);
        findingsByAudit.set(aId, list);
      }

      const disputesByAudit = new Map<string, Record<string, unknown>[]>();
      for (const d of disputeRows) {
        const aId = String(d.audit_id);
        const list = disputesByAudit.get(aId) ?? [];
        list.push(d);
        disputesByAudit.set(aId, list);
      }

      const linesByAudit = new Map<string, Record<string, unknown>[]>();
      for (const l of lineRows) {
        const aId = String(l.audit_id);
        const list = linesByAudit.get(aId) ?? [];
        list.push(l);
        linesByAudit.set(aId, list);
      }

      const audits: AuditListItem[] = auditRows
        .map((row) => mapAuditDto(row))
        .filter((a) => hasSiteAccess(session.role, session.site_ids, a.site_id))
        .map((audit) => {
          const fs = findingsByAudit.get(audit.id) ?? [];
          const ds = disputesByAudit.get(audit.id) ?? [];
          const ls = linesByAudit.get(audit.id) ?? [];

          const possible_minor = fs
            .filter((f) => String(f.status) !== 'abstained')
            .reduce((acc, f) => acc + toNum(f.possible_minor, 0), 0);
          const validated_minor = fs
            .filter((f) => ['validated', 'disputed', 'credited'].includes(String(f.status)))
            .reduce((acc, f) => acc + toNum(f.validated_minor, 0), 0);
          const reclaimed_minor = ds
            .filter((d) =>
              [
                'approved',
                'queued',
                'sent',
                'acknowledged',
                'delivery_unknown',
                'credited_partial',
                'credited_full',
              ].includes(String(d.status))
            )
            .reduce((acc, d) => acc + toNum(d.claimed_minor, 0), 0);
          const credited_minor = ds.reduce((acc, d) => acc + toNum(d.credited_minor, 0), 0);

          const has_risk_lt_7d = ls.some((l) =>
            ['risk_lt_7d', 'uncertain_deadline'].includes(String(l.deadline_status))
          );
          const missing_evidence_count = ls.filter((l) =>
            ['MISSING_EVIDENCE', 'AMBIGUOUS', 'CONTRADICTORY', 'BLOCKED_OUT_OF_SCOPE'].includes(
              String(l.evidence_status)
            )
          ).length;

          const buckets: FinancialSummaryBuckets = {
            possible_minor,
            validated_minor,
            reclaimed_minor,
            credited_minor,
            prospective_annual_minor: 0,
          };

          return {
            ...audit,
            buckets,
            has_risk_lt_7d,
            missing_evidence_count,
          };
        });

      return Response.json({ audits });
    }

    if (action === 'get_audit_detail') {
      const auditId = zodParse(UuidSchema, parsed.body.audit_id ?? parsed.body.id);

      if (!canViewFinancials(session.role)) {
        const linkRows = await client.asServiceRole.entities.EvidenceLink.filter({
          org_id: session.org_id,
          audit_id: auditId,
        });
        const links = linkRows
          .map((r) => mapEvidenceLinkDto(r))
          .filter((lk) => hasSiteAccess(session.role, session.site_ids, lk.site_id));

        if (links.length === 0) {
          throw new VeriWasteError(
            'VW_FORBIDDEN',
            `Role "${session.role}" cannot access financial audit "${auditId}"`
          );
        }

        return Response.json({
          audit_id: auditId,
          site_id: links[0]!.site_id,
          status: 'in_review' as const,
          billing_period_start: null,
          billing_period_end: null,
          evidence_links: links,
          financials_redacted: true as const,
        });
      }

      const auditRow = await findOneByVwId(
        client.asServiceRole.entities.InvoiceAudit,
        auditId,
        session.org_id
      );
      if (!auditRow) {
        throw new VeriWasteError('VW_NOT_FOUND', `Audit "${auditId}" not found`);
      }
      const audit = mapAuditDto(auditRow);

      const [revRows, lineRows, findRows, linkRows, dispRows] = await Promise.all([
        client.asServiceRole.entities.InvoiceRevision.filter({
          org_id: session.org_id,
          audit_id: auditId,
        }),
        client.asServiceRole.entities.InvoiceLine.filter({
          org_id: session.org_id,
          audit_id: auditId,
        }),
        client.asServiceRole.entities.Finding.filter({
          org_id: session.org_id,
          audit_id: auditId,
        }),
        client.asServiceRole.entities.EvidenceLink.filter({
          org_id: session.org_id,
          audit_id: auditId,
        }),
        client.asServiceRole.entities.DisputeAction.filter({
          org_id: session.org_id,
          audit_id: auditId,
        }),
      ]);

      const revisions = revRows
        .map((r) => mapRevisionDto(r))
        .sort((a, b) => a.revision_number - b.revision_number);
      const lines = lineRows
        .map((r) => mapInvoiceLineDto(r))
        .sort((a, b) => a.line_number - b.line_number);
      const findings = findRows.map((r) => mapFindingDto(r));
      const evidence_links = linkRows.map((r) => mapEvidenceLinkDto(r));
      const disputes = dispRows.map((r) => mapDisputeDto(r));

      const possible_minor = findings
        .filter((f) => f.status !== 'abstained')
        .reduce((acc, f) => acc + f.possible_minor, 0);
      const validated_minor = findings
        .filter((f) => ['validated', 'disputed', 'credited'].includes(f.status))
        .reduce((acc, f) => acc + f.validated_minor, 0);
      const reclaimed_minor = disputes
        .filter((d) =>
          [
            'approved',
            'queued',
            'sent',
            'acknowledged',
            'delivery_unknown',
            'credited_partial',
            'credited_full',
          ].includes(d.status)
        )
        .reduce((acc, d) => acc + d.claimed_minor, 0);
      const credited_minor = disputes.reduce((acc, d) => acc + d.credited_minor, 0);

      const allowed_actions: string[] = [];
      if (audit.status !== 'blocked') {
        if (findings.some((f) => f.status === 'validated')) {
          allowed_actions.push('create_dispute');
        }
        if (disputes.some((d) => d.status === 'ready')) {
          allowed_actions.push('approve_dispute');
        }
        if (
          disputes.some((d) =>
            ['sent', 'acknowledged', 'delivery_unknown', 'credited_partial'].includes(d.status)
          )
        ) {
          allowed_actions.push('record_credit');
        }
      }
      if (evidence_links.some((l) => l.match_status === 'AMBIGUOUS')) {
        allowed_actions.push('resolve_evidence_link');
      }

      const detail: AuditDetailResponse = {
        audit,
        buckets: {
          possible_minor,
          validated_minor,
          reclaimed_minor,
          credited_minor,
          prospective_annual_minor: 0,
        },
        revisions,
        lines,
        findings,
        evidence_links,
        disputes,
        allowed_actions,
      };

      return Response.json(projectAuditForRole(detail, session.role));
    }

    if (action === 'revalidate_historical') {
      if (!canViewFinancials(session.role)) {
        throw new VeriWasteError(
          'VW_FORBIDDEN',
          `Role "${session.role}" cannot trigger historical audit revalidation`
        );
      }

      const body = zodParse(RevalidateHistoricalAuditsRequestSchema, parsed.body);
      const auditFilterSet =
        body.audit_ids && body.audit_ids.length > 0 ? new Set(body.audit_ids) : null;

      const [allAudits, allSites, orgRules, allTariffs] = await Promise.all([
        client.asServiceRole.entities.InvoiceAudit.filter({ org_id: session.org_id }),
        client.asServiceRole.entities.Site.filter({ org_id: session.org_id }),
        client.asServiceRole.entities.ContractRule.filter({
          org_id: session.org_id,
          status: 'approved',
        }),
        client.asServiceRole.entities.MunicipalTariffSnapshot.filter({ status: 'approved' }),
      ]);

      const siteById = new Map(allSites.map((s) => [toDtoId(s), s]));
      const targetAudits = allAudits.filter((a) => {
        const aId = toDtoId(a);
        const st = String(a.status);
        if (st === 'queued' || st === 'extracting') return false;
        if (auditFilterSet && !auditFilterSet.has(aId)) return false;
        if (body.site_id && String(a.site_id) !== body.site_id) return false;
        return true;
      });

      const tariffSnapshotIds = allTariffs
        .filter((t) => !t.org_id || String(t.org_id) === session.org_id)
        .sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)))
        .map((t) => toDtoId(t));

      const revalidations = [];
      const enqueuedJobIds: string[] = [];
      const revalidatedAuditIds: string[] = [];
      const skippedAuditIds: string[] = [];
      let preservedSentCount = 0;

      for (const aRow of targetAudits) {
        const aId = toDtoId(aRow);
        const aSiteId = String(aRow.site_id);
        const revs = await client.asServiceRole.entities.InvoiceRevision.filter(
          { org_id: session.org_id, audit_id: aId },
          '-revision_number',
          1
        );
        const priorRev = revs[0];
        if (!priorRev) {
          skippedAuditIds.push(aId);
          continue;
        }
        const priorRevId = toDtoId(priorRev);

        const lines = await client.asServiceRole.entities.InvoiceLine.filter({
          org_id: session.org_id,
          revision_id: priorRevId,
        });
        const lacksSourceProvenance =
          lines.length === 0 ||
          lines.some((l) => !Boolean(l.abstained) && !l.rule_source_type && !l.contract_rule_id);

        const dispRows = await client.asServiceRole.entities.DisputeAction.filter({
          org_id: session.org_id,
          audit_id: aId,
        });
        const preservedDisputes = dispRows.filter((d) =>
          ['sent', 'acknowledged', 'delivery_unknown', 'credited_partial', 'credited_full'].includes(
            String(d.status)
          )
        );
        const preservedDisputeIds = preservedDisputes.map((d) => toDtoId(d));
        const revalidationId = newUuid();

        if (preservedDisputeIds.length > 0) {
          preservedSentCount += 1;
          skippedAuditIds.push(aId);
          const status = lacksSourceProvenance
            ? 'preserved_sent_immutable_lacks_source'
            : 'revalidated_unchanged';
          const reasonCodes = lacksSourceProvenance
            ? ['MISSING_RULE_SOURCE_TYPE', 'SENT_DISPUTE_IMMUTABLE']
            : ['SENT_DISPUTE_IMMUTABLE'];

          await client.asServiceRole.entities.InvoiceAudit.update(aRow.id, {
            revalidation_status: lacksSourceProvenance ? 'lacks_source_provenance' : 'revalidated',
            updated_at: nowIso(),
          });

          const insReval = await client.asServiceRole.entities.AuditRevalidation.create(
            omitNullish({
              vw_id: revalidationId,
              org_id: session.org_id,
              audit_id: aId,
              prior_revision_id: priorRevId,
              revalidation_status: status,
              lacks_source_provenance: lacksSourceProvenance,
              reason_codes: reasonCodes,
              preserved_dispute_ids: preservedDisputeIds,
              created_at: nowIso(),
              completed_at: nowIso(),
            })
          );
          revalidations.push(mapAuditRevalidationDto(insReval));
          continue;
        }

        await client.asServiceRole.entities.InvoiceAudit.update(aRow.id, {
          revalidation_status: lacksSourceProvenance
            ? 'lacks_source_provenance'
            : 'pending_revalidation',
          updated_at: nowIso(),
        });

        const siteRow = siteById.get(aSiteId);
        const siteAcct = String(siteRow?.vendor_account_number ?? '').toLowerCase();
        const contractRuleIds = orgRules
          .filter((r) => {
            const rSite = r.site_id ? String(r.site_id) : null;
            if (rSite === aSiteId) return true;
            if (rSite !== null) return false;
            const rAcct = r.vendor_account_number ? String(r.vendor_account_number).toLowerCase() : null;
            return !rAcct || rAcct === siteAcct;
          })
          .map((r) => toDtoId(r));

        const insReval = await client.asServiceRole.entities.AuditRevalidation.create(
          omitNullish({
            vw_id: revalidationId,
            org_id: session.org_id,
            audit_id: aId,
            prior_revision_id: priorRevId,
            revalidation_status: 'pending_revalidation',
            lacks_source_provenance: lacksSourceProvenance,
            reason_codes: lacksSourceProvenance
              ? ['MISSING_RULE_SOURCE_TYPE', 'REVALIDATION_QUEUED']
              : ['HISTORICAL_REVALIDATION_QUEUED'],
            preserved_dispute_ids: [],
            created_at: nowIso(),
          })
        );

        const jobId = newUuid();
        const jobRow = await client.asServiceRole.entities.ProcessingJob.create(
          omitNullish({
            vw_id: jobId,
            org_id: session.org_id,
            site_id: aSiteId,
            actor_user_id: session.user_id,
            actor_role: session.role,
            site_ids: session.site_ids,
            job_type: 'revalidate_audit',
            aggregate_id: aId,
            status: 'queued',
            stage: 'queued',
            payload: {
              audit_id: aId,
              prior_revision_id: priorRevId,
              revalidation_id: revalidationId,
              site_id: aSiteId,
              contract_rule_ids: contractRuleIds,
              tariff_snapshot_ids: tariffSnapshotIds,
              trace_id: parsed.traceId,
            },
            attempt_count: 0,
            max_attempts: 5,
            idempotency_key: `revalidate:${revalidationId}`,
            created_at: nowIso(),
            updated_at: nowIso(),
          })
        );
        enqueuedJobIds.push(jobId);

        if (parsed.body.run_inline !== false) {
          try {
            await claimAndExecuteJob(client, jobRow);
          } catch {
            // logged on job
          }
        }

        const latestReval = await findOneByVwId(
          client.asServiceRole.entities.AuditRevalidation,
          revalidationId,
          session.org_id
        );
        revalidations.push(mapAuditRevalidationDto(latestReval ?? insReval));
        revalidatedAuditIds.push(aId);
      }

      return Response.json({
        revalidated_audit_ids: revalidatedAuditIds,
        skipped_audit_ids: skippedAuditIds,
        revalidations,
        enqueued_job_ids: enqueuedJobIds,
        preserved_sent_count: preservedSentCount,
      });
    }

    return jsonErrorResponse('VW_VALIDATION_ERROR', `Unsupported action "${action}"`, traceId);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}

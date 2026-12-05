import {
  findOneByVwId,
  handleFunctionError,
  hasSiteAccess,
  jsonErrorResponse,
  mapSiteDto,
  parseRequestPayload,
  resolveAuthenticatedSession,
  toNullableIsoTs,
  VeriWasteError,
  type Base44ClientLike,
} from './runtime.ts';
import {
  canCaptureEvidence,
  canViewFinancials,
  type DemoPresenterStatus,
  type HealthLiveResponse,
  type HealthReadyResponse,
} from '../../shared/contracts/index.ts';

const START_MS = Date.now();

export async function handleAuthHealthRequest(
  req: Request,
  client: Base44ClientLike | null
): Promise<Response> {
  let traceId: string | undefined;
  try {
    if (req.method !== 'POST' && req.method !== 'GET') {
      return jsonErrorResponse('VW_VALIDATION_ERROR', 'Only GET and POST are supported');
    }

    const parsed = await parseRequestPayload(req);
    traceId = parsed.traceId;
    const action = parsed.action || 'health_live';

    if (action === 'health_live') {
      const body: HealthLiveResponse = {
        status: 'ok',
        pid: 1,
        uptime_s: Math.max(0, Math.floor((Date.now() - START_MS) / 1000)),
      };
      return Response.json(body);
    }

    if (action === 'health_ready') {
      let dbOk = false;
      let objectStoreOk = false;
      let workerHeartbeatOk = false;
      let tariffLastFetchedAt: string | null = null;

      if (client) {
        try {
          const [orgs, snapshots, cronRuns] = await Promise.all([
            client.asServiceRole.entities.Organization.list(undefined, 1),
            client.asServiceRole.entities.MunicipalTariffSnapshot.filter(
              { status: 'approved' },
              '-fetched_at',
              1
            ),
            client.asServiceRole.entities.CronRun.list('-started_at', 1),
          ]);
          dbOk = Array.isArray(orgs);
          objectStoreOk = Boolean(client.asServiceRole.integrations?.Core?.UploadPrivateFile);
          workerHeartbeatOk = dbOk && Array.isArray(cronRuns) && cronRuns.length > 0;
          if (snapshots[0]?.fetched_at) {
            tariffLastFetchedAt = toNullableIsoTs(snapshots[0].fetched_at);
          }
        } catch {
          dbOk = false;
          objectStoreOk = false;
          workerHeartbeatOk = false;
        }
      }

      const coreReady = dbOk && objectStoreOk && workerHeartbeatOk;
      const body: HealthReadyResponse = {
        status: coreReady ? 'ready' : 'not_ready',
        db_ok: dbOk,
        object_store_ok: objectStoreOk,
        worker_heartbeat_ok: workerHeartbeatOk,
        tariff_last_fetched_at: tariffLastFetchedAt,
        apify_status: 'disabled',
        model_status: 'replay_only',
        run_profile: 'synthetic_local',
        canonical_run_profile: 'synthetic_local',
      };
      return Response.json(body, { status: coreReady ? 200 : 503 });
    }

    const session = await resolveAuthenticatedSession(client);

    if (action === 'me') {
      return Response.json(session.session_dto);
    }

    if (action === 'demo_presenter_status') {
      const orgRow = await findOneByVwId(
        client!.asServiceRole.entities.Organization,
        session.org_id
      );
      const verifiedDemoOrgPairs = new Set([
        '00000000-0000-4000-8000-000000000101:org_soma',
        '11111111-1111-4111-8111-111111111111:synthetic-soma',
      ]);
      const orgSlugFromRow = orgRow?.slug ? String(orgRow.slug).trim() : '';
      const orgVerified = Boolean(
        orgRow &&
          orgRow.is_synthetic === true &&
          verifiedDemoOrgPairs.has(`${session.org_id}:${orgSlugFromRow}`)
      );

      const allowedPresenterEmails = new Set([
        'silvaguizado_arman01@student.smc.edu',
        'armando.silva.guizado@gmail.com',
        'soma.admin@veriwaste.local',
      ]);
      try {
        const extra = (globalThis as { Deno?: { env?: { get(k: string): string | undefined } } }).Deno?.env?.get(
          'VW_DEMO_PRESENTER_EMAILS'
        );
        if (extra) {
          for (const email of extra.split(',')) {
            const clean = email.trim().toLowerCase();
            if (clean) allowedPresenterEmails.add(clean);
          }
        }
      } catch {
        // Ignore env read denial in sandboxed unit tests
      }

      const normalizedEmail = session.email.trim().toLowerCase();
      const hasDemoCapabilities =
        session.role === 'admin_smartwaste' &&
        canCaptureEvidence(session.role) &&
        canViewFinancials(session.role);
      const presenterVerified = Boolean(
        hasDemoCapabilities && allowedPresenterEmails.has(normalizedEmail)
      );
      const enabled = orgVerified && presenterVerified;

      const statusBody: DemoPresenterStatus = {
        enabled,
        allowed_personas: enabled ? ['worker', 'supervisor'] : [],
        default_persona: enabled ? 'worker' : null,
        org_verified: orgVerified,
        presenter_verified: presenterVerified,
      };
      return Response.json(statusBody);
    }

    if (action === 'list_sites') {
      const rawSites = await client!.asServiceRole.entities.Site.filter(
        { org_id: session.org_id },
        'name',
        500
      );
      const sites = rawSites
        .map((r) => mapSiteDto(r))
        .filter((s) => hasSiteAccess(session.role, session.site_ids, s.id))
        .sort((a, b) => a.name.localeCompare(b.name));

      return Response.json({ sites });
    }

    throw new VeriWasteError('VW_VALIDATION_ERROR', `Unsupported action "${action}"`);
  } catch (err) {
    return handleFunctionError(err, traceId);
  }
}

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalObjectStore, M1ModelRouter } from '@veriwaste/adapters';
import {
  processAnalyzeCaptureArtifactJob,
  processAuditJob,
  processClaimedJob,
  processRevalidateAuditJob,
  validateDisputePackageWithGuardian,
} from './agents/pipeline.js';
import { loadWorkerConfig } from './config.js';
import { runTimezoneAwareCronTick } from './cron.js';
import { createWorkerPool } from './db.js';
import { writeWorkerHeartbeat } from './heartbeat.js';
import { claimNextJob, markJobFailedOrRetry } from './lease.js';
import {
  claimNextOutbox,
  dispatchClaimedOutbox,
  reconcileDeliveryUnknown,
} from './outbox.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const config = loadWorkerConfig();
  const pool = createWorkerPool(config.databaseUrl);
  const objectStore = new LocalObjectStore(config.objectRoot);
  const modelRouter = new M1ModelRouter({
    localModelUrl: config.localModelUrl,
    runProfile: config.rawRunProfile,
    replayMode: config.replayMode,
    bedrockEnabled: config.bedrockEnabled,
    cloudModelId: config.bedrockModelId,
    inferenceConcurrency: config.inferenceConcurrency,
  });

  let stopping = false;
  let activeJobs = 0;

  // Immediate initial heartbeat so /health/ready reaches 200 within <1s on startup
  await writeWorkerHeartbeat(pool, config.workerId, activeJobs, 'healthy');

  const heartbeatTimer = setInterval(() => {
    void writeWorkerHeartbeat(
      pool,
      config.workerId,
      activeJobs,
      stopping ? 'draining' : 'healthy'
    ).catch((err) => {
      console.error('[worker] Heartbeat error:', err);
    });
  }, config.heartbeatIntervalMs);
  heartbeatTimer.unref();

  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[worker] Received ${signal}, draining...`);
    clearInterval(heartbeatTimer);
    try {
      await writeWorkerHeartbeat(pool, config.workerId, activeJobs, 'stopped');
    } catch {
      // ignore
    }
    const deadline = Date.now() + 5000;
    while (activeJobs > 0 && Date.now() < deadline) {
      await sleep(100);
    }
    await pool.end();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  console.log(
    `[worker] Started worker_id=${config.workerId} profile=${config.runProfile} replay=${config.replayMode} dispatch=${config.dispatchEnabled}`
  );

  let lastReconcileMs = 0;
  let lastCronMs = 0;

  while (!stopping) {
    let didWork = false;

    try {
      // 1. Claim and execute next queued/expired job
      const job = await claimNextJob(pool, config.workerId, config.leaseSeconds);
      if (job) {
        didWork = true;
        activeJobs += 1;
        try {
          await processClaimedJob({
            pool,
            config,
            objectStore,
            modelRouter,
            job,
          });
        } catch (err) {
          console.error(`[worker] Job ${job.id} failed:`, err);
          await markJobFailedOrRetry(
            pool,
            job,
            err instanceof Error ? err.message : String(err)
          );
        } finally {
          activeJobs -= 1;
        }
      }

      // 2. Claim and dispatch next outbox event (ONLY if DISPATCH_ENABLED === 'true')
      if (config.dispatchEnabled && !stopping) {
        const outboxRow = await claimNextOutbox(pool, config.workerId, config.leaseSeconds);
        if (outboxRow) {
          didWork = true;
          try {
            await dispatchClaimedOutbox({
              pool,
              config,
              row: outboxRow,
            });
          } catch (err) {
            console.error(`[worker] Outbox ${outboxRow.id} error:`, err);
          }
        }
      }

      // 3. Reconcile any delivery_unknown rows periodically (every 15s)
      const nowMs = Date.now();
      if (config.dispatchEnabled && nowMs - lastReconcileMs >= 15_000) {
        lastReconcileMs = nowMs;
        await reconcileDeliveryUnknown(pool, config);
      }

      // 4. Timezone-aware cron tick (every 60s, deduplicated in cron_runs by local_date)
      if (nowMs - lastCronMs >= 60_000) {
        lastCronMs = nowMs;
        await runTimezoneAwareCronTick(pool, config);
      }
    } catch (err) {
      if (!stopping) {
        console.error('[worker] Poll loop error:', err);
      }
    }

    if (!didWork && !stopping) {
      await sleep(config.pollIntervalMs);
    }
  }
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]!) === resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((err) => {
    console.error('[worker] Fatal startup error:', err);
    process.exit(1);
  });
}

export {
  loadWorkerConfig,
  createWorkerPool,
  writeWorkerHeartbeat,
  claimNextJob,
  processAuditJob,
  processRevalidateAuditJob,
  processAnalyzeCaptureArtifactJob,
  processClaimedJob,
  validateDisputePackageWithGuardian,
  claimNextOutbox,
  dispatchClaimedOutbox,
  reconcileDeliveryUnknown,
  runTimezoneAwareCronTick,
};

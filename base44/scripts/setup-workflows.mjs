#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');

function readJsonc(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const stripped = raw
    .split('\n')
    .map((line) => (line.trim().startsWith('//') ? '' : line))
    .join('\n');
  return JSON.parse(stripped);
}

function runBase44Cli(args) {
  return execFileSync('npx', ['--no', 'base44', ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function apiFetchJson(method, apiPath, bodyObj = null) {
  const tmpOut = path.join(os.tmpdir(), `vw_api_out_${crypto.randomUUID()}.json`);
  const tmpIn = bodyObj
    ? path.join(os.tmpdir(), `vw_api_in_${crypto.randomUUID()}.json`)
    : null;
  try {
    const args = ['api', 'fetch', method, apiPath, '--output', tmpOut];
    if (tmpIn) {
      fs.writeFileSync(tmpIn, JSON.stringify(bodyObj), 'utf8');
      args.push('--body', `@${tmpIn}`);
    }
    runBase44Cli(args);
    const outRaw = fs.readFileSync(tmpOut, 'utf8');
    return JSON.parse(outRaw);
  } finally {
    if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    if (tmpIn && fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
  }
}

function buildWorkflowSpecs(workflowSecret) {
  return [
    {
      name: 'vw-processing-job-trigger',
      description:
        'Executes queued ProcessingJob records deterministically via vw-worker-dispatch.',
      trigger: {
        config: {
          trigger_type: 'entity',
          entity_name: 'ProcessingJob',
          events: ['create', 'update'],
        },
        condition: '${ .trigger.data.status == "queued" }',
      },
      definition: {
        document: {
          dsl: '1.0.0',
          namespace: 'base44',
          name: 'vw-processing-job-trigger',
          version: '1.0.0',
        },
        do: [
          {
            run_worker: {
              call: 'invoke_backend_function',
              with: {
                function_name: 'vw-worker-dispatch',
                args: {
                  action: 'process_job',
                  job_id: '${ .trigger.data.vw_id // .trigger.entity_id }',
                  workflow_secret: workflowSecret,
                },
              },
              then: 'end',
            },
          },
        ],
      },
    },
    {
      name: 'vw-outbox-dispatch-trigger',
      description:
        'Dispatches pending OutboxMessage records via sandbox local_mailbox/manual_export/voice_sim.',
      trigger: {
        config: {
          trigger_type: 'entity',
          entity_name: 'OutboxMessage',
          events: ['create', 'update'],
        },
        condition: '${ .trigger.data.status == "pending" }',
      },
      definition: {
        document: {
          dsl: '1.0.0',
          namespace: 'base44',
          name: 'vw-outbox-dispatch-trigger',
          version: '1.0.0',
        },
        do: [
          {
            run_worker: {
              call: 'invoke_backend_function',
              with: {
                function_name: 'vw-worker-dispatch',
                args: {
                  action: 'dispatch_outbox',
                  outbox_id: '${ .trigger.data.vw_id // .trigger.entity_id }',
                  workflow_secret: workflowSecret,
                },
              },
              then: 'end',
            },
          },
        ],
      },
    },
    {
      name: 'vw-daily-cron-schedule',
      description:
        'Daily VeriWaste scheduled maintenance: tariff sync, deadline clocks, credit parity.',
      trigger: {
        config: {
          trigger_type: 'scheduled',
          cron_expression: '0 14 * * *',
          timezone: 'America/Los_Angeles',
        },
      },
      definition: {
        document: {
          dsl: '1.0.0',
          namespace: 'base44',
          name: 'vw-daily-cron-schedule',
          version: '1.0.0',
        },
        do: [
          {
            run_worker: {
              call: 'invoke_backend_function',
              with: {
                function_name: 'vw-worker-dispatch',
                args: {
                  action: 'cron_tick',
                  job_name: 'all',
                  workflow_secret: workflowSecret,
                },
              },
              then: 'end',
            },
          },
        ],
      },
    },
    {
      name: 'vw-recovery-sweep-schedule',
      description:
        'Every 15m recovery sweep for expired ProcessingJob/OutboxMessage leases.',
      trigger: {
        config: {
          trigger_type: 'scheduled',
          cron_expression: '*/15 * * * *',
          timezone: 'UTC',
        },
      },
      definition: {
        document: {
          dsl: '1.0.0',
          namespace: 'base44',
          name: 'vw-recovery-sweep-schedule',
          version: '1.0.0',
        },
        do: [
          {
            run_worker: {
              call: 'invoke_backend_function',
              with: {
                function_name: 'vw-worker-dispatch',
                args: {
                  action: 'recover_stale',
                  workflow_secret: workflowSecret,
                },
              },
              then: 'end',
            },
          },
        ],
      },
    },
  ];
}

async function main() {
  const appConfig = readJsonc(path.join(repoRoot, 'base44/.app.jsonc'));
  const appId = appConfig.id;
  if (!appId) {
    throw new Error('Missing app id in base44/.app.jsonc');
  }

  const workflowSecret =
    process.env.VW_WORKFLOW_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

  console.log(`Configuring VW_WORKFLOW_SECRET on app ${appId}...`);
  runBase44Cli(['secrets', 'set', `VW_WORKFLOW_SECRET=${workflowSecret}`]);
  console.log('VW_WORKFLOW_SECRET configured.');

  const existingListRaw = apiFetchJson('GET', `/api/apps/${appId}/workflows`);
  const existingWorkflows = Array.isArray(existingListRaw)
    ? existingListRaw
    : Array.isArray(existingListRaw?.workflows)
      ? existingListRaw.workflows
      : Array.isArray(existingListRaw?.items)
        ? existingListRaw.items
        : [];

  const specs = buildWorkflowSpecs(workflowSecret);

  for (const spec of specs) {
    console.log(`Validating workflow definition "${spec.name}"...`);
    const validation = apiFetchJson(
      'POST',
      `/api/apps/${appId}/workflows/validate-definition`,
      {
        definition: spec.definition,
        trigger: spec.trigger,
      }
    );

    if (!validation?.valid) {
      throw new Error(
        `Workflow "${spec.name}" failed validation: ${JSON.stringify(validation)}`
      );
    }

    const existing = existingWorkflows.find(
      (w) => w.name === spec.name && w.status !== 'archived'
    );

    if (existing) {
      const detail = apiFetchJson('GET', `/api/apps/${appId}/workflows/${existing.id}`);
      const baseVersionId = detail.content_revision ?? detail.current_version_id ?? null;
      const updated = apiFetchJson('PUT', `/api/apps/${appId}/workflows/${existing.id}`, {
        definition: spec.definition,
        trigger: spec.trigger,
        change_summary: 'Sync VeriWaste M2 workflow definition & secret',
        ...(baseVersionId ? { base_version_id: baseVersionId } : {}),
      });
      console.log(
        `Updated workflow "${spec.name}" (id=${updated.id}, status=${updated.status}).`
      );
    } else {
      const created = apiFetchJson('POST', `/api/apps/${appId}/workflows`, {
        name: spec.name,
        description: spec.description,
        definition: spec.definition,
        trigger: spec.trigger,
        change_summary: 'Initial VeriWaste M2 active workflow',
      });
      console.log(
        `Created workflow "${spec.name}" (id=${created.id}, status=${created.status}).`
      );
    }
  }

  console.log('All 4 Base44 workflows verified and active.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

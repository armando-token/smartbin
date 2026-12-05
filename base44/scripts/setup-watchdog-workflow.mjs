#!/usr/bin/env node
/**
 * base44/scripts/setup-watchdog-workflow.mjs
 *
 * Scoped workflow registrar for the WeightTicket daily threshold watchdog.
 * IMPORTANT: Never touches the 4 existing active workflows and NEVER rotates
 * `VW_WORKFLOW_SECRET` — reuses the existing secret configured on the app.
 *
 * Usage:
 *   node base44/scripts/setup-watchdog-workflow.mjs [--app-id <id>]
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASE44_DIR = resolve(__dirname, '..');
const API_BASE = 'https://app.base44.com/api';
const EXPECTED_APP_ID = '6b1481aa4d8b5efc5e182162';
const WEIGHT_WORKFLOW_NAME = 'vw-watchdog-weight-trigger';
const DISCREPANCY_WORKFLOW_NAME = 'vw-watchdog-discrepancy-trigger';
const WATCHDOG_WORKFLOW_NAMES = new Set([WEIGHT_WORKFLOW_NAME, DISCREPANCY_WORKFLOW_NAME]);

function getFlagValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return null;
}

function readAppId() {
  const fromFlag = getFlagValue('--app-id');
  if (fromFlag) return fromFlag.trim();

  const appJsoncPath = resolve(BASE44_DIR, '.app.jsonc');
  if (!existsSync(appJsoncPath)) {
    throw new Error('Could not find base44/.app.jsonc.');
  }
  const stripped = readFileSync(appJsoncPath, 'utf8').replace(/^\s*\/\/.*$/gm, '');
  const parsed = JSON.parse(stripped);
  if (!parsed?.id) {
    throw new Error('base44/.app.jsonc does not contain an app id');
  }
  return String(parsed.id);
}

function readAccessToken() {
  const authPath = join(homedir(), '.base44', 'auth', 'auth.json');
  if (!existsSync(authPath)) {
    throw new Error(`Base44 CLI auth file not found at ${authPath}. Run "npx base44 login" first.`);
  }
  const auth = JSON.parse(readFileSync(authPath, 'utf8'));
  if (!auth?.accessToken) {
    throw new Error('Base44 CLI auth.json does not contain accessToken');
  }
  return String(auth.accessToken);
}

async function apiRequest(token, path, method = 'GET', body = null) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`Base44 API ${method} ${path} failed (${res.status}): ${text}`);
  }
  return json;
}

function extractSecretFromWorkflowDetail(detail) {
  const actions = detail?.definition?.do;
  if (!Array.isArray(actions)) return null;
  for (const step of actions) {
    if (!step || typeof step !== 'object') continue;
    for (const val of Object.values(step)) {
      const secret = val?.with?.args?.workflow_secret;
      if (typeof secret === 'string' && secret.trim()) {
        return secret.trim();
      }
    }
  }
  return null;
}

async function resolveExistingWorkflowSecret(token, appId, existingWorkflows) {
  const fromEnv = process.env.VW_WORKFLOW_SECRET?.trim();
  if (fromEnv) {
    console.log('Reusing VW_WORKFLOW_SECRET from environment.');
    return fromEnv;
  }

  for (const wf of existingWorkflows) {
    if (!wf?.id || wf?.file_key === DISCREPANCY_WORKFLOW_NAME) continue;
    const detail = await apiRequest(token, `/apps/${appId}/workflows/${wf.id}`, 'GET');
    const found = extractSecretFromWorkflowDetail(detail);
    if (found) {
      console.log(`Reusing existing workflow_secret from deployed workflow "${wf.file_key}" (len=${found.length}).`);
      return found;
    }
  }

  throw new Error(
    'Unable to resolve existing VW_WORKFLOW_SECRET from env or deployed workflows. Refusing to rotate secret.'
  );
}

async function main() {
  const appId = readAppId();
  if (appId !== EXPECTED_APP_ID && !process.argv.includes('--app-id')) {
    throw new Error(`Safety stop: expected appId=${EXPECTED_APP_ID}, found ${appId}`);
  }

  const token = readAccessToken();
  const listRes = await apiRequest(token, `/apps/${appId}/workflows`, 'GET');
  const existing = Array.isArray(listRes)
    ? listRes
    : Array.isArray(listRes?.workflows)
      ? listRes.workflows
      : [];

  const workflowSecret = await resolveExistingWorkflowSecret(token, appId, existing);

  const specs = [
    {
      name: WEIGHT_WORKFLOW_NAME,
      file_key: WEIGHT_WORKFLOW_NAME,
      description:
        'Autonomously evaluates daily measured weight watchdogs when a measured WeightTicket is created or updated.',
      status: 'active',
      trigger: {
        config: {
          trigger_type: 'entity',
          entity_name: 'WeightTicket',
          events: ['create', 'update'],
        },
        condition:
          '${ .trigger.data.allocation_method == "measured" and (.trigger.data.ticket_status == "pending_destination" or .trigger.data.ticket_status == "verified") }',
      },
      definition: {
        document: {
          dsl: '1.0.0',
          namespace: 'base44',
          name: WEIGHT_WORKFLOW_NAME,
          version: '1.0.0',
        },
        do: [
          {
            evaluate_watchdog: {
              call: 'invoke_backend_function',
              with: {
                function_name: 'vw-worker-dispatch',
                args: {
                  action: 'evaluate_weight_watchdog',
                  ticket_id: '${ .trigger.data.vw_id // .trigger.entity_id }',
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
      name: DISCREPANCY_WORKFLOW_NAME,
      file_key: DISCREPANCY_WORKFLOW_NAME,
      description:
        'Autonomously evaluates invoice discrepancy watchdogs when an InvoiceAudit enters ready, in_review, disputed, or blocked state.',
      status: 'active',
      trigger: {
        config: {
          trigger_type: 'entity',
          entity_name: 'InvoiceAudit',
          events: ['create', 'update'],
        },
        condition:
          '${ .trigger.data.status == "ready" or .trigger.data.status == "in_review" or .trigger.data.status == "disputed" or .trigger.data.status == "blocked" }',
      },
      definition: {
        document: {
          dsl: '1.0.0',
          namespace: 'base44',
          name: DISCREPANCY_WORKFLOW_NAME,
          version: '1.0.0',
        },
        do: [
          {
            evaluate_discrepancy_watchdog: {
              call: 'invoke_backend_function',
              with: {
                function_name: 'vw-worker-dispatch',
                args: {
                  action: 'evaluate_discrepancy_watchdog',
                  audit_id: '${ .trigger.data.vw_id // .trigger.entity_id }',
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

  const untouchedCount = existing.filter((w) => !WATCHDOG_WORKFLOW_NAMES.has(w.file_key)).length;
  for (const spec of specs) {
    console.log(`Validating scoped workflow "${spec.name}" against app ${appId}...`);
    await apiRequest(token, `/apps/${appId}/workflows/validate-definition`, 'POST', {
      definition: spec.definition,
      trigger: spec.trigger,
    });

    const match = existing.find((w) => w.file_key === spec.file_key || w.name === spec.name);
    if (match?.id) {
      await apiRequest(token, `/apps/${appId}/workflows/${match.id}`, 'PUT', {
        name: spec.name,
        description: spec.description,
        status: spec.status,
        trigger: spec.trigger,
        definition: spec.definition,
      });
      console.log(`Updated existing workflow "${spec.name}" (id=${match.id}). Other ${untouchedCount} workflows untouched.`);
    } else {
      const created = await apiRequest(token, `/apps/${appId}/workflows`, 'POST', spec);
      console.log(`Created active workflow "${spec.name}" (id=${created?.id ?? 'ok'}). Other ${untouchedCount} workflows untouched.`);
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

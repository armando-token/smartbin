import { createClientFromRequest } from 'npm:@base44/sdk@0.8.64';
import { secrets } from 'base44:runtime';
import { handleWorkerDispatchRequest } from './handler.ts';
import type { Base44ClientLike } from './runtime.ts';

function readConfiguredWorkflowSecret(): string | null {
  try {
    const val = secrets.get('VW_WORKFLOW_SECRET');
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  } catch {
    // Fallback to Deno.env
  }
  try {
    const envVal = Deno.env.get('VW_WORKFLOW_SECRET');
    if (typeof envVal === 'string' && envVal.trim()) {
      return envVal.trim();
    }
  } catch {
    // Env access blocked
  }
  return null;
}

export default async function (req: Request): Promise<Response> {
  let base44: Base44ClientLike;
  try {
    base44 = createClientFromRequest(req) as unknown as Base44ClientLike;
  } catch {
    return Response.json(
      { error: { code: 'VW_UNAUTHENTICATED', message: 'Authentication required.' } },
      { status: 401 }
    );
  }
  const configuredWorkflowSecret = readConfiguredWorkflowSecret();
  return handleWorkerDispatchRequest(req, base44, { configuredWorkflowSecret });
}

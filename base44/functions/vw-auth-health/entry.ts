import { createClientFromRequest } from 'npm:@base44/sdk@0.8.64';
import { handleAuthHealthRequest } from './handler.ts';
import type { Base44ClientLike } from './runtime.ts';

export default async function (req: Request): Promise<Response> {
  let base44: Base44ClientLike | null = null;
  try {
    base44 = createClientFromRequest(req) as unknown as Base44ClientLike;
  } catch {
    base44 = null;
  }
  return handleAuthHealthRequest(req, base44);
}

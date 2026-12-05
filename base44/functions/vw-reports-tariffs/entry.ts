import { createClientFromRequest } from 'npm:@base44/sdk@0.8.64';
import { handleReportsTariffsRequest } from './handler.ts';
import type { Base44ClientLike } from './runtime.ts';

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
  return handleReportsTariffsRequest(req, base44);
}

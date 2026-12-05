import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { requireAuthSession } from '../auth.js';
import { withTenantTx } from '../db.js';
import { mapSiteRow } from '../mappers.js';

export function registerSiteRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/v1/sites', async (request, reply) => {
    const session = requireAuthSession(request);

    const sites = await withTenantTx(
      pool,
      {
        orgId: session.org_id,
        userId: session.user_id,
        role: session.role,
        siteIds: session.site_ids,
      },
      async (client) => {
        const res = await client.query(
          `SELECT * FROM sites ORDER BY name ASC`
        );
        return res.rows.map((r) => mapSiteRow(r));
      }
    );

    return reply.status(200).send({ sites });
  });
}

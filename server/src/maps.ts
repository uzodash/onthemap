import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';

const MAX_MAPS = 1000;

const id = { type: 'string', minLength: 1, maxLength: 64 };
const time = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const object = (properties: Record<string, unknown>, optional: string[] = []) => ({
  type: 'object', additionalProperties: false, properties,
  required: Object.keys(properties).filter((k) => !optional.includes(k)),
});

const recipe = object({
  id,
  name: { type: 'string', maxLength: 200 },
  baseId: id,
  layers: {
    type: 'array', maxItems: 50,
    items: object({ sourceId: id, opacity: { type: 'number', minimum: 0, maximum: 1 }, visible: { type: 'boolean' } }),
  },
  view: object({
    center: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
    zoom: { type: 'number' }, bearing: { type: 'number' }, pitch: { type: 'number' },
  }),
  parentId: id,
  createdAt: time,
  updatedAt: time,
}, ['parentId']);

const syncBody = object({
  maps: { type: 'array', maxItems: MAX_MAPS, items: recipe },
  deleted: { type: 'array', maxItems: MAX_MAPS, items: object({ id, deletedAt: time }) },
});

interface SyncBody {
  maps: { id: string; updatedAt: number }[];
  deleted: { id: string; deletedAt: number }[];
}

interface Row {
  id: string;
  recipe: object | null;
  updated_at: string;
  share_token: string | null;
}

type SignedIn = (request: FastifyRequest) => Promise<{ id: string; admin: boolean }>;

export function mapRoutes(app: FastifyInstance, pool: Pool, signedIn: SignedIn) {
  /** Takes a device's maps and returns everything the account has. The newest version of each map wins. */
  app.post<{ Body: SyncBody }>('/api/sync', { schema: { body: syncBody } }, async (request, reply) => {
    const { id: user, admin } = await signedIn(request);
    // A device with a clock in the future must not win against every later change.
    const latest = Date.now();
    const changes = new Map<string, { recipe: string | null; at: number }>();
    const add = (mapId: string, at: number, value: object | null) => {
      const time = Math.min(at, latest);
      if (time < (changes.get(mapId)?.at ?? 0)) return;
      changes.set(mapId, { recipe: value && JSON.stringify({ ...value, updatedAt: time }), at: time });
    };
    for (const map of request.body.maps) add(map.id, map.updatedAt, map);
    for (const { id, deletedAt } of request.body.deleted) add(id, deletedAt, null);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // One sync per account at a time. Two devices could otherwise deadlock on the same maps.
      await client.query('SELECT 1 FROM "user" WHERE id = $1 FOR UPDATE', [user]);
      if (changes.size > 0) {
        await client.query(
          `INSERT INTO maps (user_id, id, recipe, updated_at)
           SELECT $1, * FROM unnest($2::text[], $3::jsonb[], $4::bigint[])
           ON CONFLICT (user_id, id) DO UPDATE SET
             recipe = excluded.recipe,
             updated_at = excluded.updated_at,
             share_token = CASE WHEN excluded.recipe IS NULL THEN NULL ELSE maps.share_token END
           WHERE excluded.updated_at > maps.updated_at`,
          [user, [...changes.keys()], [...changes.values()].map((c) => c.recipe), [...changes.values()].map((c) => c.at)],
        );
      }
      const { rows } = await client.query<Row>('SELECT id, recipe, updated_at, share_token FROM maps WHERE user_id = $1', [user]);
      if (rows.filter((r) => r.recipe).length > MAX_MAPS) {
        await client.query('ROLLBACK');
        return reply.code(413).send({ message: `An account can hold ${MAX_MAPS} maps` });
      }
      await client.query('COMMIT');
      return {
        admin,
        maps: rows.filter((r) => r.recipe).map((r) => r.recipe),
        deleted: rows.filter((r) => !r.recipe).map((r) => ({ id: r.id, deletedAt: Number(r.updated_at) })),
        shares: Object.fromEntries(rows.filter((r) => r.share_token).map((r) => [r.id, r.share_token])),
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  app.post<{ Params: { id: string } }>('/api/maps/:id/share', async (request, reply) => {
    const { rows } = await pool.query<{ share_token: string }>(
      `UPDATE maps SET share_token = COALESCE(share_token, $3)
       WHERE user_id = $1 AND id = $2 AND recipe IS NOT NULL RETURNING share_token`,
      [(await signedIn(request)).id, request.params.id, randomBytes(16).toString('base64url')],
    );
    return rows[0] ? { token: rows[0].share_token } : reply.code(404).send({ message: 'Map not found' });
  });

  app.delete<{ Params: { id: string } }>('/api/maps/:id/share', async (request, reply) => {
    await pool.query('UPDATE maps SET share_token = NULL WHERE user_id = $1 AND id = $2', [
      (await signedIn(request)).id, request.params.id,
    ]);
    return reply.code(204).send();
  });

  /** Anyone with the link can read the map, but not who made it. */
  app.get<{ Params: { token: string } }>('/api/shared/:token', async (request, reply) => {
    const { rows } = await pool.query<{ recipe: object }>('SELECT recipe FROM maps WHERE share_token = $1', [request.params.token]);
    reply.header('cache-control', 'no-store');
    return rows[0] ? { map: rows[0].recipe } : reply.code(404).send({ message: 'This map is no longer shared' });
  });
}

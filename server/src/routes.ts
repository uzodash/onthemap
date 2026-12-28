import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';

const MAX_ROUTES = 500;
/** The same limit as in src/sync.ts of the app. */
const MAX_ROUTE_BYTES = 10 * 1024 * 1024;
const MAX_ACCOUNT_BYTES = 100 * 1024 * 1024;

const number = { type: 'number' };
const text = { type: 'string', maxLength: 1000 };
const point = (maxItems: number) => ({ type: 'array', items: number, minItems: 2, maxItems });

const body = {
  type: 'object', additionalProperties: false, required: ['name', 'lines', 'waypoints', 'distance', 'addedAt'],
  properties: {
    name: text,
    lines: { type: 'array', items: { type: 'array', items: point(3), minItems: 2 } },
    waypoints: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['name', 'at'], properties: { name: text, at: point(2) } },
    },
    times: { type: 'array', items: { type: 'array', items: number } },
    distance: number, ascent: number, addedAt: number,
  },
};
const params = { type: 'object', properties: { id: { type: 'string', minLength: 1, maxLength: 64 } } };

type SignedIn = (request: FastifyRequest) => Promise<{ id: string }>;
interface ById { Params: { id: string } }

/**
 * Imported GPX routes. They can be large and never change, so devices compare lists and then
 * transfer only what is missing. Deleted routes leave a marker, so no device brings them back.
 */
export function routeRoutes(app: FastifyInstance, pool: Pool, signedIn: SignedIn) {
  app.get('/api/routes', async (request) => {
    const { rows } = await pool.query<{ id: string; deleted: boolean }>(
      'SELECT id, data IS NULL AS deleted FROM routes WHERE user_id = $1', [(await signedIn(request)).id],
    );
    return rows;
  });

  app.get<ById>('/api/routes/:id', { schema: { params } }, async (request, reply) => {
    const { rows } = await pool.query<{ data: string }>(
      'SELECT data FROM routes WHERE user_id = $1 AND id = $2 AND data IS NOT NULL', [(await signedIn(request)).id, request.params.id],
    );
    if (!rows[0]) return reply.code(404).send({ message: 'Route not found' });
    return reply.header('cache-control', 'no-store').type('application/json').send(rows[0].data);
  });

  app.put<ById>('/api/routes/:id', {
    schema: { params, body }, bodyLimit: MAX_ROUTE_BYTES,
    // Before reading a large body from someone who isn't signed in.
    onRequest: async (request) => void (await signedIn(request)),
  }, async (request, reply) => {
    const { id: user } = await signedIn(request);
    const data = JSON.stringify(request.body);
    const size = Buffer.byteLength(data);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // One at a time per account, so two devices can't pass the limit together.
      await client.query('SELECT 1 FROM "user" WHERE id = $1 FOR UPDATE', [user]);
      const { rows: [used] } = await client.query<{ count: number; bytes: number }>(
        `SELECT count(*)::int AS count, coalesce(sum(size), 0)::float8 AS bytes
         FROM routes WHERE user_id = $1 AND id <> $2 AND data IS NOT NULL`,
        [user, request.params.id],
      );
      if (used.count >= MAX_ROUTES || used.bytes + size > MAX_ACCOUNT_BYTES) {
        await client.query('ROLLBACK');
        return reply.code(413).send({ message: 'Your account has no room for more routes' });
      }
      await client.query(
        'INSERT INTO routes (user_id, id, data, size) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [user, request.params.id, data, size],
      );
      await client.query('COMMIT');
      return reply.code(204).send();
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  app.delete<ById>('/api/routes/:id', { schema: { params } }, async (request, reply) => {
    await pool.query('UPDATE routes SET data = NULL, size = 0 WHERE user_id = $1 AND id = $2', [
      (await signedIn(request)).id, request.params.id,
    ]);
    return reply.code(204).send();
  });
}

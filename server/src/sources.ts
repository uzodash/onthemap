import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { setSignups } from './settings.ts';

const text = (maxLength: number, minLength = 0) => ({ type: 'string', minLength, maxLength });
// The site is served over HTTPS, so browsers would block anything else.
const https = { ...text(1000), pattern: '^https://[^\\s"<>]+$' };

const source = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'name', 'description', 'swatch', 'credit', 'creditUrl'],
  properties: {
    type: { enum: ['raster', 'style'] },
    name: text(60, 1),
    description: text(120),
    swatch: { type: 'string', pattern: '^#[0-9a-f]{6}$' },
    /** Plain text and a link rather than HTML, so a source can't inject code into the page. */
    credit: text(200, 1),
    creditUrl: { anyOf: [https, { const: '' }] },
    tiles: {
      type: 'array', minItems: 1, maxItems: 8,
      items: { ...https, allOf: [{ pattern: '\\{z\\}' }, { pattern: '\\{x\\}' }, { pattern: '\\{y\\}' }] },
    },
    maxzoom: { type: 'integer', minimum: 1, maximum: 22 },
    styleUrl: https,
  },
  if: { properties: { type: { const: 'raster' } } },
  then: { required: ['tiles', 'maxzoom'] },
  else: { required: ['styleUrl'] },
};

const body = {
  type: 'object',
  additionalProperties: false,
  required: ['role', 'enabled', 'source'],
  properties: {
    role: { enum: ['base', 'overlay'] },
    enabled: { type: 'boolean' },
    source: { anyOf: [source, { type: 'null' }] },
  },
};
const params = { type: 'object', properties: { id: { type: 'string', pattern: '^[a-z0-9-]{1,64}$' } } };

interface SourceRow {
  id: string;
  role: 'base' | 'overlay';
  enabled: boolean;
  source: { type: 'raster' | 'style' } | null;
}

type RequireAdmin = (request: FastifyRequest) => Promise<unknown>;

export function sourceRoutes(app: FastifyInstance, pool: Pool, requireAdmin: RequireAdmin) {
  const list = async () =>
    (await pool.query<SourceRow>('SELECT id, role, enabled, source FROM sources ORDER BY created_at, id')).rows;

  /** What every app needs to know. Details of switched-off sources stay private. */
  app.get('/api/catalog', async () => {
    const rows = await list();
    return {
      sources: rows.filter((r) => r.enabled).map(({ id, role, source }) => ({ id, role, source })),
      disabled: rows.filter((r) => !r.enabled).map((r) => r.id),
    };
  });

  app.get('/api/admin/sources', { preHandler: requireAdmin }, async () => ({ sources: await list() }));

  app.put<{ Params: { id: string }; Body: SourceRow }>(
    '/api/admin/sources/:id',
    { preHandler: requireAdmin, schema: { params, body } },
    async (request, reply) => {
      const { role, enabled, source } = request.body;
      const refuse = (message: string) => reply.code(400).send({ message });
      if (enabled && !source) return refuse('A source that is on needs its details');
      if (role === 'overlay' && source?.type === 'style') return refuse('A layer must use image tiles');
      await pool.query(
        `INSERT INTO sources (id, role, enabled, source) VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET role = excluded.role, enabled = excluded.enabled, source = excluded.source`,
        [request.params.id, role, enabled, source && JSON.stringify(source)],
      );
      return reply.code(204).send();
    },
  );

  /** Removes an added source, or returns a built-in one to how it came with the app. */
  app.delete<{ Params: { id: string } }>(
    '/api/admin/sources/:id', { preHandler: requireAdmin, schema: { params } },
    async (request, reply) => {
      await pool.query('DELETE FROM sources WHERE id = $1', [request.params.id]);
      return reply.code(204).send();
    },
  );

  app.put<{ Body: { signups: boolean } }>(
    '/api/admin/settings',
    {
      preHandler: requireAdmin,
      schema: { body: { type: 'object', additionalProperties: false, required: ['signups'], properties: { signups: { type: 'boolean' } } } },
    },
    async (request, reply) => {
      await setSignups(pool, request.body.signups);
      return reply.code(204).send();
    },
  );
}

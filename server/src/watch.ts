import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { MAX_TILES } from './areas.ts';
import { TERRAIN_MAXZOOM, countTiles, type Box, type Pack } from './pack-lib.ts';

/** Around the route, in degrees of latitude: about 2 km. */
const MARGIN = 0.02;
const MAX_PER_DAY = 20;
/** Sending a route again uses the map made for it before, unless that is about to be removed. */
const REUSE_DAYS = 5;
/** A small screen doesn't show more, and a recorded track has a point every few steps. */
const POINT_GAP_METRES = 5;

type Point = [number, number, number?];
interface StoredRoute {
  name: string;
  lines: Point[][];
  waypoints: { name: string; at: [number, number] }[];
}

const metres = ([lon, lat]: Point, [lon2, lat2]: Point) =>
  Math.hypot((lon2 - lon) * Math.cos((lat * Math.PI) / 180), lat2 - lat) * 111_195;

/** Leaves out heights and points that lie close together, but never the ends of a line. */
export const thin = (lines: Point[][]) => lines.map((line) => {
  const kept = [line[0]];
  for (const point of line.slice(1, -1)) if (metres(kept.at(-1)!, point) >= POINT_GAP_METRES) kept.push(point);
  return [...kept, line.at(-1)!].map(([lon, lat]) => [lon, lat]);
});

/** The map a route needs, or undefined if it has no points. */
export function boxAround({ lines, waypoints }: Pick<StoredRoute, 'lines' | 'waypoints'>): Box | undefined {
  let [west, south, east, north] = [180, 90, -180, -90];
  for (const [lon, lat] of [...lines.flat(), ...waypoints.map((w) => w.at)]) {
    west = Math.min(west, lon); east = Math.max(east, lon);
    south = Math.min(south, lat); north = Math.max(north, lat);
  }
  if (west > east) return undefined;
  const side = MARGIN / Math.max(0.1, Math.cos((Math.max(Math.abs(south), Math.abs(north)) * Math.PI) / 180));
  const fit = (n: number, limit: number) => Math.round(Math.max(-limit, Math.min(limit, n)) * 1e5) / 1e5;
  return [fit(west - side, 180), fit(south - MARGIN, 85), fit(east + side, 180), fit(north + MARGIN, 85)];
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

interface Sent {
  id: string;
  routeId: string;
  name: string | null;
  areaStatus: string | null;
  pack: Pack | null;
  delivered: boolean;
}

const state = ({ id, routeId, name, areaStatus, pack, delivered }: Sent) => ({
  id, routeId, name: name ?? '',
  // The route may have been deleted, or its map removed after a week.
  status: name === null || areaStatus === null ? 'expired' : areaStatus,
  delivered,
  pack: areaStatus === 'ready' ? pack : null,
});

type SignedIn = (request: FastifyRequest) => Promise<{ id: string }>;

/**
 * Sends a route with the map around it to a watch. The watch signs in with a short code, and its
 * token can only read what was sent to it.
 */
export function watchRoutes(app: FastifyInstance, pool: Pool, signedIn: SignedIn, buildAreas: () => void) {
  const few = { rateLimit: { max: 10, timeWindow: '1 minute' } };

  const sentBy = async (user: string) => {
    const { rows } = await pool.query<Sent>(
      `SELECT s.id, s.route_id AS "routeId", r.data::json->>'name' AS name, a.status AS "areaStatus", a.pack, s.delivered
       FROM watch_sends s LEFT JOIN routes r ON r.user_id = s.user_id AND r.id = s.route_id LEFT JOIN areas a ON a.id = s.area_id
       WHERE s.user_id = $1`, [user],
    );
    return rows[0] && state(rows[0]);
  };

  /** The account of the watch that asks, or undefined while its code has not been entered. */
  const watchUser = async (request: FastifyRequest) => {
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
    const { rows } = token ? await pool.query<{ user_id: string | null }>(
      `UPDATE watches SET seen_at = now() WHERE token_hash = $1 AND (user_id IS NOT NULL OR expires_at > now()) RETURNING user_id`,
      [hash(token)],
    ) : { rows: [] };
    if (!rows[0]) throw fail(401, 'This watch is not connected');
    return rows[0].user_id ?? undefined;
  };

  app.post('/api/watch/pair', { config: few }, async () => {
    await pool.query('DELETE FROM watches WHERE user_id IS NULL AND expires_at < now()');
    const token = randomBytes(32).toString('base64url');
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = String(randomInt(1e6)).padStart(6, '0');
      const { rowCount } = await pool.query(
        `INSERT INTO watches (id, token_hash, code, expires_at) VALUES ($1, $2, $3, now() + interval '10 minutes') ON CONFLICT DO NOTHING`,
        [randomBytes(12).toString('hex'), hash(token), code],
      );
      if (rowCount) return { code, token };
    }
    throw fail(503, 'Try again in a few minutes');
  });

  app.get('/api/watch', async (request, reply) => {
    const user = await watchUser(request);
    reply.header('cache-control', 'no-store');
    return user ? { paired: true, sent: (await sentBy(user)) ?? null } : { paired: false };
  });

  app.get('/api/watch/route', async (request, reply) => {
    const user = await watchUser(request);
    const { rows } = await pool.query<{ data: string }>(
      `SELECT r.data FROM watch_sends s JOIN routes r ON r.user_id = s.user_id AND r.id = s.route_id
       WHERE s.user_id = $1 AND r.data IS NOT NULL`, [user ?? null],
    );
    if (!rows[0]) throw fail(404, 'Route not found');
    const { name, lines, waypoints }: StoredRoute = JSON.parse(rows[0].data);
    reply.header('cache-control', 'no-store');
    return { name, lines: thin(lines), waypoints };
  });

  app.post<{ Body: { id: string } }>('/api/watch/delivered', {
    schema: { body: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } },
  }, async (request, reply) => {
    // By id, because another route may have been sent during the download.
    await pool.query('UPDATE watch_sends SET delivered = true WHERE user_id = $1 AND id = $2', [(await watchUser(request)) ?? null, request.body.id]);
    return reply.code(204).send();
  });

  app.get('/api/watches', async (request) => {
    const { id: user } = await signedIn(request);
    const { rows: watches } = await pool.query('SELECT id, seen_at AS "seenAt" FROM watches WHERE user_id = $1 ORDER BY created_at', [user]);
    return { watches, sent: (await sentBy(user)) ?? null };
  });

  app.post<{ Body: { code: string } }>('/api/watches', {
    config: few,
    schema: { body: { type: 'object', additionalProperties: false, required: ['code'], properties: { code: { type: 'string', pattern: '^\\d{6}$' } } } },
  }, async (request, reply) => {
    const { id: user } = await signedIn(request);
    const { rowCount } = await pool.query(
      'UPDATE watches SET user_id = $1, code = NULL WHERE code = $2 AND user_id IS NULL AND expires_at > now()', [user, request.body.code],
    );
    if (!rowCount) throw fail(404, 'No watch is showing this code. Codes work for 10 minutes.');
    return reply.code(204).send();
  });

  app.delete<{ Params: { id: string } }>('/api/watches/:id', async (request, reply) => {
    await pool.query('DELETE FROM watches WHERE user_id = $1 AND id = $2', [(await signedIn(request)).id, request.params.id]);
    return reply.code(204).send();
  });

  app.post<{ Body: { routeId: string } }>('/api/watches/send', {
    schema: { body: { type: 'object', additionalProperties: false, required: ['routeId'], properties: { routeId: { type: 'string', maxLength: 64 } } } },
  }, async (request, reply) => {
    const { id: user } = await signedIn(request);
    const { routeId } = request.body;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT 1 FROM "user" WHERE id = $1 FOR UPDATE', [user]);
      if (!(await client.query('SELECT 1 FROM watches WHERE user_id = $1 LIMIT 1', [user])).rowCount) {
        throw fail(409, 'Connect your watch on the account page first');
      }
      const { rows: [route] } = await client.query<{ data: string }>(
        'SELECT data FROM routes WHERE user_id = $1 AND id = $2 AND data IS NOT NULL', [user, routeId],
      );
      if (!route) throw fail(404, 'This route is not on the server yet');
      const { rows: [before] } = await client.query<{ id: string }>(
        `SELECT id FROM areas WHERE user_id = $1 AND route_id = $2 AND status <> 'failed'
           AND created_at > now() - make_interval(days => $3) ORDER BY created_at DESC LIMIT 1`, [user, routeId, REUSE_DAYS],
      );
      let area = before?.id;
      if (!area) {
        const data: StoredRoute = JSON.parse(route.data);
        const box = boxAround(data);
        if (!box) throw fail(400, 'This route has no points');
        if (countTiles(box, TERRAIN_MAXZOOM) > MAX_TILES) throw fail(400, 'This route is too long for one map on the watch. Split it into days.');
        const { rows: [{ count }] } = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM areas WHERE user_id = $1 AND route_id IS NOT NULL AND created_at > now() - interval '1 day'`, [user],
        );
        if (count >= MAX_PER_DAY) throw fail(400, `You can send ${MAX_PER_DAY} different routes a day. Try again tomorrow.`);
        area = `area-${randomBytes(16).toString('hex')}`;
        await client.query('INSERT INTO areas (id, user_id, name, bbox, route_id) VALUES ($1, $2, $3, $4, $5)', [
          area, user, data.name.slice(0, 80) || 'Route', JSON.stringify(box), routeId,
        ]);
      }
      await client.query(
        `INSERT INTO watch_sends (user_id, id, route_id, area_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE SET id = excluded.id, route_id = excluded.route_id, area_id = excluded.area_id, delivered = false`,
        [user, randomBytes(12).toString('hex'), routeId, area],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    buildAreas();
    return reply.code(201).send(await sentBy(user));
  });
}

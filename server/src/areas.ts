import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { TERRAIN_MAXZOOM, countTiles, type Area, type Box, type Pack } from './pack-lib.ts';

/** About 250 MB, or 10,000 square kilometres in southern Europe. */
export const MAX_TILES = 1000;
const MAX_PER_DAY = 5;
/** Phones keep their copy. This is only how long the server offers the download. */
const KEEP_DAYS = 7;
/** Once all areas together take more than this, the oldest make room. */
const MAX_BYTES = 10e9;
const BUILDING = '.building';

/** Builds into a folder. Must stop when the signal says so. */
export type BuildArea = (area: Area, folder: string, signal: AbortSignal) => Promise<void>;

/** In a process of its own, so heavy work never holds up the server. */
export const buildInProcess: BuildArea = async (area, folder, signal) => {
  await promisify(execFile)(process.execPath, [join(import.meta.dirname, 'build-pack.ts'), folder, JSON.stringify(area)], {
    signal, timeout: 15 * 60_000,
  });
};

interface Row {
  id: string;
  name: string;
  bbox: Box;
  status: 'waiting' | 'building' | 'ready' | 'failed';
  pack: Pack | null;
}

type SignedIn = (request: FastifyRequest) => Promise<{ id: string }>;

/** Areas people chose themselves, and those for routes on a watch. Returns what starts the work. Built one at a time out of consideration for the free sources. */
export async function areaRoutes(app: FastifyInstance, pool: Pool, dir: string, build: BuildArea, signedIn: SignedIn) {
  const stop = new AbortController();
  let wanted = false;
  let working: Promise<void> | undefined;

  async function cleanUp() {
    await pool.query(`DELETE FROM areas WHERE status IN ('ready', 'failed') AND created_at < now() - make_interval(days => $1)`, [KEEP_DAYS]);
    const { rows } = await pool.query<Row>(`SELECT id, pack FROM areas WHERE status = 'ready' ORDER BY created_at DESC`);
    const keep = new Set<string>();
    let total = 0;
    for (const { id, pack } of rows) {
      total += pack!.files.reduce((sum, f) => sum + f.size, 0);
      if (keep.size > 0 && total > MAX_BYTES) await pool.query('DELETE FROM areas WHERE id = $1', [id]);
      else keep.add(id);
    }
    // Also catches areas whose owner deleted their account.
    for (const name of await readdir(dir)) {
      if (!keep.has(name)) await rm(join(dir, name), { recursive: true, force: true });
    }
  }

  async function buildNext(): Promise<boolean> {
    const { rows: [area] } = await pool.query<Row>(
      `UPDATE areas SET status = 'building' WHERE id =
         (SELECT id FROM areas WHERE status = 'waiting' ORDER BY created_at LIMIT 1) RETURNING id, name, bbox`,
    );
    if (!area) return false;
    try {
      const folder = join(dir, BUILDING);
      await rm(folder, { recursive: true, force: true });
      await build({ id: area.id, name: area.name, bbox: area.bbox }, folder, stop.signal);
      const pack = await readFile(join(folder, 'pack.json'), 'utf8');
      await rename(folder, join(dir, area.id));
      await pool.query(`UPDATE areas SET status = 'ready', pack = $2 WHERE id = $1`, [area.id, pack]);
    } catch (error) {
      // Stays "building", so the next start picks it up again.
      if (stop.signal.aborted) return false;
      app.log.error(error, 'could not build an offline area');
      await pool.query(`UPDATE areas SET status = 'failed' WHERE id = $1`, [area.id]);
    }
    return true;
  }

  function work() {
    wanted = true;
    working ??= (async () => {
      while (wanted && !stop.signal.aborted) {
        wanted = false;
        while (!stop.signal.aborted && await buildNext());
        if (!stop.signal.aborted) await cleanUp();
      }
    })().catch((error) => app.log.error(error, 'offline areas stopped')).finally(() => {
      working = undefined;
    });
  }

  await mkdir(dir, { recursive: true });
  await pool.query(`UPDATE areas SET status = 'waiting' WHERE status = 'building'`);
  const hourly = setInterval(work, 60 * 60_000);
  app.addHook('preClose', async () => {
    clearInterval(hourly);
    stop.abort();
    await working;
  });
  work();

  app.get('/api/areas', async (request) => {
    const { rows } = await pool.query<Row>(
      `SELECT id, name, status, pack FROM areas WHERE user_id = $1 AND route_id IS NULL
         AND (status <> 'failed' OR created_at > now() - interval '1 day') ORDER BY created_at DESC`,
      [(await signedIn(request)).id],
    );
    return rows;
  });

  app.post<{ Body: { name: string; bbox: Box } }>('/api/areas', {
    schema: {
      body: {
        type: 'object', additionalProperties: false, required: ['name', 'bbox'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 80, pattern: '\\S' },
          bbox: { type: 'array', minItems: 4, maxItems: 4, items: { type: 'number' } },
        },
      },
    },
  }, async (request, reply) => {
    const { id: user } = await signedIn(request);
    const bbox = request.body.bbox.map((n) => Math.round(n * 1e5) / 1e5) as Box;
    const [west, south, east, north] = bbox;
    if (!(west >= -180 && west < east && east <= 180 && south >= -85 && south < north && north <= 85)) {
      return reply.code(400).send({ message: 'This is not an area on the map' });
    }
    if (countTiles(bbox, TERRAIN_MAXZOOM) > MAX_TILES) {
      return reply.code(400).send({ message: 'This area is too big. Choose a smaller one.' });
    }
    const id = `area-${randomBytes(16).toString('hex')}`;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // One request per account at a time, so the limit can't be raced.
      await client.query('SELECT 1 FROM "user" WHERE id = $1 FOR UPDATE', [user]);
      const { rows: [{ count }] } = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM areas WHERE user_id = $1 AND route_id IS NULL AND created_at > now() - interval '1 day'`, [user],
      );
      if (count >= MAX_PER_DAY) {
        await client.query('ROLLBACK');
        return reply.code(400).send({ message: `You can prepare ${MAX_PER_DAY} areas a day. Try again tomorrow.` });
      }
      await client.query('INSERT INTO areas (id, user_id, name, bbox) VALUES ($1, $2, $3, $4)', [
        id, user, request.body.name.trim(), JSON.stringify(bbox),
      ]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    work();
    return reply.code(201).send({ id });
  });
  return work;
}

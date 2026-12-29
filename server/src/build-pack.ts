// Builds an offline pack from free public sources.
// Needs the pmtiles CLI (https://github.com/protomaps/go-pmtiles): on PATH, or set PMTILES.
import { execFile } from 'node:child_process';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import GeoJSONVT from 'geojson-vt';
import vtpbf from 'vt-pbf';
import { TERRAIN_MAXZOOM, routesToGeoJson, tilesInBox, type Area, type Pack, type Tile } from './pack-lib.ts';

const TRAILS_MAXZOOM = 14;
const run = promisify(execFile);
const pmtiles = (...args: string[]) => run(process.env.PMTILES ?? 'pmtiles', args);

/** Downloads a whole response, retrying also when the connection drops partway through. */
async function get(url: string, options?: RequestInit): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(90_000), ...options });
      if (!res.ok) throw new Error(`${url} returned ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
}

const getJson = async (url: string, options?: RequestInit) => JSON.parse(new TextDecoder().decode(await get(url, options)));

/** Writes into `out`, which must be a folder only used for this. Returns what it made. */
export async function buildPack({ id, name, bbox }: Area, out: string): Promise<Pack> {
  const [west, south, east, north] = bbox;
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });

  /** Tiles go through MBTiles because the pmtiles CLI can only convert from that. */
  async function writeTiles(file: string, metadata: Record<string, unknown>, fill: (add: (tile: Tile, data: Uint8Array) => void) => Promise<void> | void) {
    const temp = join(out, `${file}.mbtiles`);
    const db = new DatabaseSync(temp);
    try {
      db.exec(`BEGIN;
        CREATE TABLE metadata (name text, value text);
        CREATE TABLE tiles (zoom_level integer, tile_column integer, tile_row integer, tile_data blob);
        CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row);`);
      const meta = db.prepare('INSERT INTO metadata VALUES (?, ?)');
      for (const [key, value] of Object.entries({ name: file, bounds: bbox.join(','), ...metadata })) meta.run(key, String(value));
      const insert = db.prepare('INSERT INTO tiles VALUES (?, ?, ?, ?)');
      // MBTiles counts rows from the south.
      await fill(({ z, x, y }, data) => void insert.run(z, x, 2 ** z - 1 - y, data));
      db.exec('COMMIT');
    } finally {
      db.close();
    }
    await pmtiles('convert', temp, join(out, `${file}.pmtiles`));
    await rm(temp);
  }

  async function buildBase() {
    const builds: { key: string }[] = await getJson('https://build-metadata.protomaps.dev/builds.json');
    const latest = builds.map((b) => b.key).sort().at(-1);
    await pmtiles('extract', `https://build.protomaps.com/${latest}`, join(out, 'base.pmtiles'), `--bbox=${bbox.join(',')}`);
  }

  const buildTerrain = () =>
    writeTiles('terrain', { format: 'png', minzoom: 0, maxzoom: TERRAIN_MAXZOOM }, async (add) => {
      const wanted = tilesInBox(bbox, 0, TERRAIN_MAXZOOM);
      let failed = false;
      const worker = async () => {
        for (let t = wanted.pop(); t && !failed; t = wanted.pop()) {
          add(t, await get(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${t.z}/${t.x}/${t.y}.png`));
        }
      };
      const results = await Promise.allSettled(Array.from({ length: 8 }, () => worker().catch((error) => {
        failed = true;
        throw error;
      })));
      const failure = results.find((r) => r.status === 'rejected');
      if (failure) throw failure.reason;
    });

  async function buildTrails() {
    const box = `${south},${west},${north},${east}`;
    const query = `[out:json][timeout:80];relation["type"="route"]["route"~"^(hiking|foot)$"](${box});out geom(${box});`;
    const osm = await getJson('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      // Node drops large compressed responses from this server, so ask for plain text.
      headers: { 'User-Agent': 'onthemap-pack-builder', 'Accept-Encoding': 'identity' },
      body: new URLSearchParams({ data: query }),
    });
    // Overpass reports timeouts inside a successful response.
    if (osm.remark) throw new Error(`Overpass: ${osm.remark}`);
    const trails = routesToGeoJson(osm);

    const index = new GeoJSONVT(trails, { maxZoom: TRAILS_MAXZOOM, indexMaxZoom: 5, tolerance: 2 });
    await writeTiles('trails', {
      format: 'pbf', minzoom: 0, maxzoom: TRAILS_MAXZOOM,
      json: JSON.stringify({ vector_layers: [{ id: 'trails', fields: { name: 'String', network: 'String', colour: 'String', colour2: 'String' } }] }),
    }, (add) => {
      let count = 0;
      for (const t of tilesInBox(bbox, 0, TRAILS_MAXZOOM)) {
        const tile = index.getTile(t.z, t.x, t.y);
        if (tile?.features.length) {
          add(t, vtpbf.fromGeojsonVt({ trails: tile }, { version: 2 }));
          count++;
        }
      }
      // A file without any tiles is not valid.
      if (count === 0) add({ z: 0, x: 0, y: 0 }, vtpbf.fromGeojsonVt({ trails: { features: [] } }, { version: 2 }));
    });
    return trails.features.length;
  }

  const [, , trails] = await Promise.all([buildBase(), buildTerrain(), buildTrails()]);
  const files = await Promise.all(['base', 'terrain', 'trails'].map(async (part) => {
    const file = `${part}.pmtiles`;
    return { name: file, size: (await stat(join(out, file))).size };
  }));
  const pack = { id, name, bbox, version: new Date().toISOString(), files };
  await writeFile(join(out, 'pack.json'), JSON.stringify(pack, null, 2));
  console.log(`${name}: ${trails} trail sections`);
  return pack;
}

// As its own process: node build-pack.ts <folder> <area as JSON>
if (import.meta.main) await buildPack(JSON.parse(process.argv[3]), process.argv[2]);

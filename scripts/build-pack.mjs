// Builds an offline pack from free sources: node scripts/build-pack.mjs [region]
// Regions are described in packs/<region>.json. Output goes to public/packs/<region>/.
// Needs the pmtiles CLI (https://github.com/protomaps/go-pmtiles): on PATH, or set PMTILES.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import GeoJSONVT from 'geojson-vt';
import vtpbf from 'vt-pbf';
import { indexPacks } from './index-packs.mjs';
import { routesToGeoJson, tilesInBox } from './pack-lib.mjs';

const PMTILES = process.env.PMTILES ?? 'pmtiles';
const TERRAIN_MAXZOOM = 13;
const TRAILS_MAXZOOM = 14;

const region = process.argv[2] ?? 'zermatt';
const { id, name, bbox } = JSON.parse(readFileSync(`packs/${region}.json`, 'utf8'));
const [west, south, east, north] = bbox;
const out = join('public/packs', id);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

/** Downloads a whole response, retrying also when the connection drops partway through. */
async function get(url, options) {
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

const getJson = async (url, options) => JSON.parse(new TextDecoder().decode(await get(url, options)));

/** Tiles go through MBTiles because the pmtiles CLI can only convert from that. */
function writeTiles(file, tiles, metadata) {
  const temp = join(out, `${file}.mbtiles`);
  const db = new DatabaseSync(temp);
  db.exec(`BEGIN;
    CREATE TABLE metadata (name text, value text);
    CREATE TABLE tiles (zoom_level integer, tile_column integer, tile_row integer, tile_data blob);
    CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row);`);
  const meta = db.prepare('INSERT INTO metadata VALUES (?, ?)');
  for (const [key, value] of Object.entries({ name: file, bounds: bbox.join(','), ...metadata })) meta.run(key, String(value));
  const insert = db.prepare('INSERT INTO tiles VALUES (?, ?, ?, ?)');
  for (const { z, x, y, data } of tiles) insert.run(z, x, 2 ** z - 1 - y, data); // MBTiles counts rows from the south
  db.exec('COMMIT');
  db.close();
  execFileSync(PMTILES, ['convert', temp, join(out, `${file}.pmtiles`)], { stdio: ['ignore', 'ignore', 'inherit'] });
  rmSync(temp);
}

async function buildBase() {
  const builds = await getJson('https://build-metadata.protomaps.dev/builds.json');
  const latest = builds.map((b) => b.key).sort().at(-1);
  execFileSync(PMTILES, [
    'extract', `https://build.protomaps.com/${latest}`, join(out, 'base.pmtiles'), `--bbox=${bbox.join(',')}`,
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
}

async function buildTerrain() {
  const wanted = tilesInBox(bbox, 0, TERRAIN_MAXZOOM);
  const tiles = [];
  const worker = async () => {
    for (let t = wanted.pop(); t; t = wanted.pop()) {
      const data = await get(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${t.z}/${t.x}/${t.y}.png`);
      tiles.push({ ...t, data });
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  writeTiles('terrain', tiles, { format: 'png', minzoom: 0, maxzoom: TERRAIN_MAXZOOM });
}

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
  if (trails.features.length === 0) throw new Error('No hiking routes found in this region');

  const index = new GeoJSONVT(trails, { maxZoom: TRAILS_MAXZOOM, indexMaxZoom: 5, tolerance: 2 });
  const tiles = [];
  for (const t of tilesInBox(bbox, 0, TRAILS_MAXZOOM)) {
    const tile = index.getTile(t.z, t.x, t.y);
    if (tile?.features.length) tiles.push({ ...t, data: vtpbf.fromGeojsonVt({ trails: tile }, { version: 2 }) });
  }
  writeTiles('trails', tiles, {
    format: 'pbf', minzoom: 0, maxzoom: TRAILS_MAXZOOM,
    json: JSON.stringify({ vector_layers: [{ id: 'trails', fields: { name: 'String', network: 'String' } }] }),
  });
  return trails.features.length;
}

const [, , trailCount] = await Promise.all([buildBase(), buildTerrain(), buildTrails()]);
const files = ['base', 'terrain', 'trails'].map((f) => ({ name: `${f}.pmtiles`, size: statSync(join(out, `${f}.pmtiles`)).size }));
writeFileSync(join(out, 'pack.json'), JSON.stringify({ id, name, bbox, version: new Date().toISOString(), files }, null, 2));
indexPacks();
console.log(`${name}: ${trailCount} trail sections`);
for (const f of files) console.log(`  ${f.name}  ${(f.size / 1e6).toFixed(1)} MB`);

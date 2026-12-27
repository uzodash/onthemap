import { addProtocol } from 'maplibre-gl';
import mlcontour from 'maplibre-contour';
import { TERRAIN_MAXZOOM } from './catalog';
import { readPackTile, type PackPart } from './packs';

const parse = (url: string) => {
  const match = /^\w+:\/\/(?:(\w+)\/)?(\d+)\/(\d+)\/(\d+)$/.exec(url);
  if (!match) throw new Error(`Bad tile address ${url}`);
  return { part: match[1] as PackPart, z: Number(match[2]), x: Number(match[3]), y: Number(match[4]) };
};

/** Elevation comes from a downloaded pack when there is one, otherwise from the internet. */
async function loadTerrain(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const { z, x, y } = parse(url);
  const local = await readPackTile('terrain', z, x, y);
  if (local) return local;
  const res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`, { signal });
  if (!res.ok) throw new Error(`Elevation returned ${res.status}`);
  return res.arrayBuffer();
}

/**
 * Contour tiles need their neighbours, which are missing along the edge of a downloaded area.
 * Status 404 tells the library to carry on without them instead of failing the whole tile.
 */
async function loadContourTerrain(url: string, signal: AbortSignal) {
  try {
    return { data: new Blob([await loadTerrain(url, signal)], { type: 'image/png' }) };
  } catch (error) {
    if (signal.aborted) throw error;
    throw Object.assign(new Error(`No elevation for ${url}`), { status: 404 });
  }
}

const contours = new mlcontour.DemSource({
  url: 'terrain://{z}/{x}/{y}', encoding: 'terrarium', maxzoom: TERRAIN_MAXZOOM, worker: false,
});
// The library downloads tiles itself; this makes it use the same source as the relief layers.
contours.manager = new mlcontour.LocalDemManager({
  demUrlPattern: 'terrain://{z}/{x}/{y}',
  cacheSize: 60,
  encoding: 'terrarium',
  maxzoom: TERRAIN_MAXZOOM,
  sparse: true,
  // Never fall back to coarser elevation: contours drawn from it would be badly wrong.
  minzoom: TERRAIN_MAXZOOM,
  timeoutMs: 15_000,
  getTile: (url, abort) => loadContourTerrain(url, abort.signal),
});

let registered = false;

export function registerProtocols() {
  if (registered) return;
  registered = true;
  addProtocol('terrain', async ({ url }, abort) => ({ data: await loadTerrain(url, abort.signal) }));
  addProtocol('pack', async ({ url }) => {
    const { part, z, x, y } = parse(url);
    // An empty vector tile is valid: outside the downloaded area there is nothing to draw.
    return { data: (await readPackTile(part, z, x, y)) ?? new ArrayBuffer(0) };
  });
  contours.setupMaplibre({ addProtocol } as Parameters<typeof contours.setupMaplibre>[0]);
}

export const contourTiles = () =>
  contours.contourProtocolUrl({
    // [minor, major] spacing in metres by zoom
    thresholds: { 11: [200, 1000], 12: [100, 500], 13: [50, 250], 14: [20, 100] },
    contourLayer: 'contours',
    elevationKey: 'ele',
    levelKey: 'level',
  });

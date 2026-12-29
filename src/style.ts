import { layers as baseLayers, namedFlavor } from '@protomaps/basemaps';
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { PACK_ATTRIBUTION, TERRAIN, findBase, findOverlay, type BaseMap, type Overlay } from './catalog';
import { coverageEdge, type Box } from './coverage';
import { listPacks } from './packs';
import { contourTiles } from './protocols';
import type { Route } from './routes';
import type { MapLayer } from './types';

const terrainSource = () =>
  ({ type: 'raster-dem', encoding: 'terrarium', tileSize: 256, ...TERRAIN }) as const;

/** Fonts and icons ship with the app so labels work offline. */
const asset = (path: string) => new URL('map-assets/', document.baseURI).href + path;

const emptyStyle = (): StyleSpecification => ({
  version: 8,
  glyphs: asset('fonts/{fontstack}/{range}.pbf'),
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#dfe5e1' } }],
});

const styleCache = new Map<string, Promise<StyleSpecification>>();

function fetchStyle(url: string): Promise<StyleSpecification> {
  let pending = styleCache.get(url);
  if (!pending) {
    pending = fetch(url).then((res) => {
      if (!res.ok) throw new Error(`Base map returned ${res.status}`);
      return res.json() as Promise<StyleSpecification>;
    });
    // A failed request must not be remembered, or the base map could never recover.
    pending.catch(() => styleCache.delete(url));
    styleCache.set(url, pending);
  }
  return pending;
}

export async function loadBaseStyle(base: BaseMap | undefined): Promise<StyleSpecification> {
  const style = emptyStyle();
  if (!base) return style;
  switch (base.kind) {
    case 'style': {
      const remote = await fetchStyle(base.styleUrl);
      if (!base.attribution) return remote;
      // Added by an admin: show their credit next to whatever the style brings itself.
      return { ...remote, sources: { ...remote.sources, credit: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: base.attribution } },
        layers: [...remote.layers, { id: 'credit', type: 'line', source: 'credit' }] };
    }
    case 'raster':
      style.sources.base = {
        type: 'raster',
        tileSize: 256,
        tiles: base.tiles,
        maxzoom: base.maxzoom,
        attribution: base.attribution,
      };
      style.layers.push({ id: 'base', type: 'raster', source: 'base' });
      return style;
    case 'pack':
      style.sprite = asset('sprites/light');
      style.sources.base = {
        type: 'vector', tiles: ['pack://base/{z}/{x}/{y}'], maxzoom: 15, attribution: PACK_ATTRIBUTION,
      };
      style.layers = baseLayers('base', namedFlavor('light'), { lang: 'en' }) as LayerSpecification[];
      return style;
    case 'relief':
      style.sources['base-color'] = terrainSource();
      // MapLibre recommends separate sources when one DEM feeds several layer types.
      style.sources['base-shade'] = terrainSource();
      style.layers.push(
        {
          id: 'base-color',
          type: 'color-relief',
          source: 'base-color',
          paint: {
            'color-relief-color': [
              'interpolate', ['linear'], ['elevation'],
              -4000, '#5b8fb0', -1, '#b5d3e0', 0, '#a9c79a', 400, '#cfdca6', 1000, '#ead9a0',
              1800, '#d3ab76', 2600, '#b08a70', 3400, '#d8d2cd', 4500, '#ffffff',
            ],
          },
        },
        {
          id: 'base-shade',
          type: 'hillshade',
          source: 'base-shade',
          paint: { 'hillshade-exaggeration': 0.5 },
        },
      );
      return style;
  }
}

/** OpenFreeMap serves this font too, so labels work on every base map. */
const FONT = ['Noto Sans Regular'];

/** The colours of trail markers, dark enough to read on the map. Areas downloaded earlier have none. */
const markerColour = (property: string) =>
  ['match', ['get', property],
    'red', '#d3141c', 'blue', '#1464d2', 'green', '#12843a', 'yellow', '#f2b800', 'brown', '#7d4a1e',
    'orange', '#ee7711', 'purple', '#8a2f9e', 'black', '#222222', '#64727a'] as unknown as string;

/** Puts the user's layers on a base style, below its labels so names stay readable. */
export function addOverlays(
  base: StyleSpecification,
  layers: MapLayer[],
  find: (id: string) => Overlay | undefined = findOverlay,
): StyleSpecification {
  const sources = { ...base.sources };
  const added: LayerSpecification[] = [];
  const labels: LayerSpecification[] = [];

  // Recipes list the top layer first; styles draw the first layer at the bottom.
  for (const { sourceId, opacity, visible } of [...layers].reverse()) {
    const overlay = find(sourceId);
    if (!overlay) continue;
    const id = `overlay-${sourceId}`;
    const layout = { visibility: visible ? 'visible' : 'none' } as const;
    if (overlay.kind === 'hillshade') {
      sources[id] = terrainSource();
      added.push({ id, type: 'hillshade', source: id, layout, paint: { 'hillshade-exaggeration': opacity } });
    } else if (overlay.kind === 'contours') {
      sources[id] = {
        type: 'vector', tiles: [contourTiles()], minzoom: 11, maxzoom: 15, attribution: TERRAIN.attribution,
      };
      added.push({
        id, type: 'line', source: id, 'source-layer': 'contours', layout,
        paint: {
          'line-color': '#8a5a2b',
          'line-opacity': opacity,
          'line-width': ['match', ['get', 'level'], 1, 1.2, 0.5],
        },
      });
      labels.push({
        id: `${id}-label`, type: 'symbol', source: id, 'source-layer': 'contours',
        filter: ['>', ['get', 'level'], 0],
        layout: {
          ...layout, 'symbol-placement': 'line', 'text-field': ['concat', ['get', 'ele'], ' m'],
          'text-font': FONT, 'text-size': 10,
        },
        paint: { 'text-color': '#6d441d', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2, 'text-opacity': opacity },
      });
    } else if (overlay.kind === 'pack-trails') {
      sources[id] = {
        type: 'vector', tiles: ['pack://trails/{z}/{x}/{y}'], maxzoom: 14, attribution: PACK_ATTRIBUTION,
      };
      const line = { source: id, 'source-layer': 'trails', type: 'line' } as const;
      const round = { ...layout, 'line-join': 'round', 'line-cap': 'round' } as const;
      added.push(
        {
          ...line, id: `${id}-casing`, layout: round,
          paint: {
            'line-color': '#ffffff', 'line-opacity': opacity * 0.8,
            'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.5, 13, 4, 16, 7],
          },
        },
        {
          ...line, id, layout: round,
          paint: {
            'line-color': markerColour('colour'),
            'line-opacity': opacity,
            'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.7, 13, 2.2, 16, 4],
          },
        },
        {
          // Dashes in the second colour, where routes with different markers share a path.
          ...line, id: `${id}-shared`, layout: { ...layout, 'line-join': 'round' }, filter: ['has', 'colour2'],
          paint: {
            'line-color': markerColour('colour2'),
            'line-opacity': opacity,
            'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.7, 13, 2.2, 16, 4],
            'line-dasharray': [4, 4],
          },
        },
      );
      labels.push({
        id: `${id}-label`, type: 'symbol', source: id, 'source-layer': 'trails', minzoom: 13,
        filter: ['has', 'name'],
        layout: {
          ...layout, 'symbol-placement': 'line', 'text-field': ['get', 'name'],
          'text-font': FONT, 'text-size': 11, 'symbol-spacing': 400,
        },
        paint: { 'text-color': '#3b2a24', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5, 'text-opacity': opacity },
      });
    } else {
      sources[id] = {
        type: 'raster',
        tileSize: 256,
        tiles: overlay.tiles,
        maxzoom: overlay.maxzoom,
        attribution: overlay.attribution,
      };
      added.push({
        id,
        type: 'raster',
        source: id,
        layout,
        paint: { 'raster-opacity': opacity, 'raster-fade-duration': 0 },
      });
    }
  }

  const firstLabel = base.layers.findIndex((l) => l.type === 'symbol');
  const at = firstLabel === -1 ? base.layers.length : firstLabel;
  // A base map without labels may have no fonts, which the labels of our layers need.
  const glyphs = base.glyphs ?? asset('fonts/{fontstack}/{range}.pbf');
  return { ...base, glyphs, sources, layers: [...base.layers.slice(0, at), ...added, ...labels, ...base.layers.slice(at)] };
}

/** Shows where downloaded areas end, so a trail cut off there doesn't look like it stops. */
export function addCoverageEdge(style: StyleSpecification, boxes: Box[]): StyleSpecification {
  if (boxes.length === 0) return style;
  const { outside, border } = coverageEdge(boxes);
  const shade: LayerSpecification = {
    id: 'coverage-outside', type: 'fill', source: 'coverage-outside',
    // Antialiasing would draw faint seams between the pieces.
    paint: { 'fill-color': '#4a5751', 'fill-opacity': 0.4, 'fill-antialias': false },
  };
  const firstLabel = style.layers.findIndex((l) => l.type === 'symbol');
  const at = firstLabel === -1 ? style.layers.length : firstLabel;
  return {
    ...style,
    glyphs: style.glyphs ?? asset('fonts/{fontstack}/{range}.pbf'),
    sources: {
      ...style.sources,
      'coverage-outside': {
        type: 'geojson',
        data: { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: outside } },
      },
      'coverage-border': {
        type: 'geojson',
        data: { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: border } },
      },
    },
    layers: [
      ...style.layers.slice(0, at), shade, ...style.layers.slice(at),
      {
        id: 'coverage-border', type: 'line', source: 'coverage-border',
        paint: { 'line-color': '#1b2a24', 'line-width': 2, 'line-dasharray': [3, 2] },
      },
      {
        id: 'coverage-label', type: 'symbol', source: 'coverage-border', minzoom: 9,
        layout: {
          'symbol-placement': 'line', 'symbol-spacing': 300, 'text-field': 'Edge of downloaded area',
          'text-font': FONT, 'text-size': 12, 'text-offset': [0, -0.9],
        },
        paint: { 'text-color': '#1b2a24', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      },
    ],
  };
}

/** Draws imported routes above everything but the names of the base map. */
export function addRoutes(style: StyleSpecification, routes: Route[]): StyleSpecification {
  const shown = routes.filter((r) => r.visible);
  if (shown.length === 0) return style;
  const sources = { ...style.sources };
  const lines: LayerSpecification[] = [];
  const marks: LayerSpecification[] = [];
  const width = (scale: number) =>
    ['interpolate', ['linear'], ['zoom'], 8, 2 * scale, 13, 4 * scale, 16, 6 * scale] as unknown as number;

  for (const { id: routeId, name, lines: coordinates, waypoints } of shown) {
    const id = `route-${routeId}`;
    const point = (at: number[], properties: Record<string, string>) =>
      ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: at } }) as const;
    sources[id] = {
      type: 'geojson',
      data: { type: 'Feature', properties: { name }, geometry: { type: 'MultiLineString', coordinates } },
    };
    sources[`${id}-points`] = {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: [
          ...waypoints.map((w) => point(w.at, { kind: 'waypoint', name: w.name })),
          // The end goes first, so the start stays visible on a round trip.
          ...(coordinates.length > 0
            ? [point(coordinates.at(-1)!.at(-1)!, { kind: 'end', name }), point(coordinates[0][0], { kind: 'start', name })]
            : []),
        ],
      },
    };
    const layout = { 'line-join': 'round', 'line-cap': 'round' } as const;
    lines.push(
      { id: `${id}-casing`, type: 'line', source: id, layout, paint: { 'line-color': '#ffffff', 'line-width': width(1.8) } },
      { id, type: 'line', source: id, layout, paint: { 'line-color': '#6a1fc2', 'line-width': width(1) } },
    );
    marks.push(
      {
        id: `${id}-direction`, type: 'symbol', source: id, minzoom: 11,
        layout: {
          'symbol-placement': 'line', 'symbol-spacing': 90, 'text-field': '\u203a', 'text-font': FONT, 'text-size': 24,
          // This character sits below the middle of its line.
          'text-offset': [0, -0.12],
          // Upright text would turn around and point the wrong way.
          'text-keep-upright': false, 'text-allow-overlap': true, 'text-ignore-placement': true, 'text-padding': 0,
        },
        paint: { 'text-color': '#6a1fc2', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
      },
      {
        id: `${id}-points`, type: 'circle', source: `${id}-points`,
        paint: {
          'circle-radius': ['match', ['get', 'kind'], 'waypoint', 5, 7],
          'circle-color': ['match', ['get', 'kind'], 'start', '#1f8a4c', 'end', '#1b2a24', '#6a1fc2'],
          'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2,
        },
      },
      {
        id: `${id}-names`, type: 'symbol', source: `${id}-points`, minzoom: 11,
        filter: ['==', ['get', 'kind'], 'waypoint'],
        layout: {
          'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, 0.7],
        },
        paint: { 'text-color': '#4a1290', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      },
    );
  }
  const firstLabel = style.layers.findIndex((l) => l.type === 'symbol');
  const at = firstLabel === -1 ? style.layers.length : firstLabel;
  return {
    ...style,
    glyphs: style.glyphs ?? asset('fonts/{fontstack}/{range}.pbf'),
    sources,
    layers: [...style.layers.slice(0, at), ...lines, ...style.layers.slice(at), ...marks],
  };
}

/** Whether any part of the map exists only inside downloaded areas. */
export const usesPacks = (baseId: string, layers: MapLayer[]) =>
  findBase(baseId)?.kind === 'pack' ||
  layers.some((l) => l.visible && findOverlay(l.sourceId)?.kind === 'pack-trails');

async function finish(base: StyleSpecification, baseId: string, layers: MapLayer[]) {
  const style = addOverlays(base, layers);
  return usesPacks(baseId, layers) ? addCoverageEdge(style, (await listPacks()).map((p) => p.bbox)) : style;
}

export const composeStyle = async (baseId: string, layers: MapLayer[]) =>
  finish(await loadBaseStyle(findBase(baseId)), baseId, layers);

/** For when the base map can't be loaded: the layers may still work. */
export const composeWithoutBase = (baseId: string, layers: MapLayer[]) => finish(emptyStyle(), baseId, layers);

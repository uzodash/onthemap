import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';
import { TERRAIN, findBase, findOverlay, type BaseMap } from './catalog';
import type { MapLayer } from './types';

const terrainSource = () =>
  ({ type: 'raster-dem', encoding: 'terrarium', tileSize: 256, ...TERRAIN }) as const;

const emptyStyle = (): StyleSpecification => ({
  version: 8,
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
    case 'style':
      return fetchStyle(base.styleUrl);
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

/** Puts the user's layers on a base style, below its labels so names stay readable. */
export function addOverlays(base: StyleSpecification, layers: MapLayer[]): StyleSpecification {
  const sources = { ...base.sources };
  const added: LayerSpecification[] = [];

  // Recipes list the top layer first; styles draw the first layer at the bottom.
  for (const { sourceId, opacity, visible } of [...layers].reverse()) {
    const overlay = findOverlay(sourceId);
    if (!overlay) continue;
    const id = `overlay-${sourceId}`;
    const layout = { visibility: visible ? 'visible' : 'none' } as const;
    if (overlay.kind === 'hillshade') {
      sources[id] = terrainSource();
      added.push({ id, type: 'hillshade', source: id, layout, paint: { 'hillshade-exaggeration': opacity } });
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
  return { ...base, sources, layers: [...base.layers.slice(0, at), ...added, ...base.layers.slice(at)] };
}

export async function composeStyle(baseId: string, layers: MapLayer[]): Promise<StyleSpecification> {
  return addOverlays(await loadBaseStyle(findBase(baseId)), layers);
}

export const blankWithOverlays = (layers: MapLayer[]) => addOverlays(emptyStyle(), layers);

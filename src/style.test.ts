import type { StyleSpecification } from 'maplibre-gl';
import { expect, it, vi } from 'vitest';
import { BASE_MAPS, OVERLAYS, PRESETS, findBase, findOverlay } from './catalog';
import { addCoverageEdge, addOverlays, addRoutes, composeStyle } from './style';

vi.stubGlobal('document', { baseURI: 'https://localhost/' });

const on = (sourceId: string, opacity = 1) => ({ sourceId, opacity, visible: true });

it('draws the first recipe layer on top', async () => {
  const style = await composeStyle('satellite', [on('hiking'), on('hillshade')]);
  expect(style.layers.map((l) => l.id)).toEqual(['background', 'base', 'overlay-hillshade', 'overlay-hiking']);
});

it('keeps base map labels above the overlays without changing the base', () => {
  const base: StyleSpecification = {
    version: 8,
    sources: {},
    layers: [{ id: 'land', type: 'background' }, { id: 'names', type: 'symbol', source: 'x' }],
  };
  expect(addOverlays(base, [on('hiking')]).layers.map((l) => l.id)).toEqual(['land', 'overlay-hiking', 'names']);
  expect(base.layers).toHaveLength(2);
  expect(base.sources).toEqual({});
});

it('still opens a map whose sources were removed', async () => {
  const style = await composeStyle('gone', [on('also-gone')]);
  expect(style.layers.map((l) => l.id)).toEqual(['background']);
});

it('has unique ids and presets that only use known sources', () => {
  const ids = [...BASE_MAPS, ...OVERLAYS].map((s) => s.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const p of PRESETS) {
    expect(findBase(p.baseId)).toBeDefined();
    for (const l of p.layers) expect(findOverlay(l.sourceId)).toBeDefined();
  }
});

it('builds the offline trail map without any internet address', async () => {
  const preset = PRESETS.find((p) => p.id === 'offline-trails')!;
  const style = await composeStyle(preset.baseId, preset.layers);
  const { glyphs, sprite, sources } = style;
  const tiles = Object.values(sources).flatMap((s) => ('tiles' in s ? s.tiles ?? [] : []));
  expect(tiles).toHaveLength(4);
  expect(tiles.every((t) => /^(pack|terrain|dem-[\w-]*contour):\/\//.test(t)), tiles.join(' ')).toBe(true);
  expect(glyphs).toBe('https://localhost/map-assets/fonts/{fontstack}/{range}.pbf');
  expect(sprite).toBe('https://localhost/map-assets/sprites/light');
});

it('shades outside downloaded areas above the trails but below place names', () => {
  const base: StyleSpecification = {
    version: 8,
    sources: {},
    layers: [{ id: 'land', type: 'background' }, { id: 'names', type: 'symbol', source: 'x' }],
  };
  const ids = (s: StyleSpecification) => s.layers.map((l) => l.id);
  expect(ids(addCoverageEdge(addOverlays(base, [on('hiking')]), [[7, 45, 8, 46]]))).toEqual([
    'land', 'overlay-hiking', 'coverage-outside', 'names', 'coverage-border', 'coverage-label',
  ]);
  expect(addCoverageEdge(base, [])).toBe(base);
});

it('draws only visible routes, above the layers and below the names', () => {
  const route = (id: string, visible: boolean) =>
    ({ id, name: id, visible, addedAt: 1, distance: 1, waypoints: [], lines: [[[1, 1], [2, 2]]] as [number, number][][] });
  const base: StyleSpecification = {
    version: 8, sources: {},
    layers: [{ id: 'land', type: 'background' }, { id: 'names', type: 'symbol', source: 'x' }],
  };
  const style = addRoutes(base, [route('a', true), route('b', false)]);
  expect(style.layers.map((l) => l.id)).toEqual([
    'land', 'route-a-casing', 'route-a', 'names', 'route-a-direction', 'route-a-points', 'route-a-names',
  ]);
  expect(Object.keys(style.sources)).toEqual(['route-a', 'route-a-points']);
  expect(addRoutes(base, [route('b', false)])).toBe(base);
});

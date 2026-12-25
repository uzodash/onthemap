import type { StyleSpecification } from 'maplibre-gl';
import { expect, it } from 'vitest';
import { BASE_MAPS, OVERLAYS, PRESETS, findBase, findOverlay } from './catalog';
import { addOverlays, composeStyle } from './style';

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

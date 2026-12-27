import { expect, it } from 'vitest';
// @ts-expect-error plain JavaScript build script without types
import { routesToGeoJson, tilesInBox } from '../scripts/pack-lib.mjs';

const at = (lon: number, lat: number) => ({ lon, lat });
const route = (network: string, name: string, geometry: unknown[], ref = 1) =>
  ({ type: 'relation', tags: { network, name }, members: [{ type: 'way', ref, geometry }] });

it('draws a shared path once, named after all its routes, styled as the main one', () => {
  const path = [at(7, 46), at(8, 46)];
  const { features } = routesToGeoJson({ elements: [route('lwn', 'Local', path), route('iwn', 'Long', path)] });
  expect(features).toHaveLength(1);
  expect(features[0].properties).toEqual({ network: 'iwn', name: 'Long / Local' });
});

it('splits a path where it leaves the region instead of drawing a line across the gap', () => {
  const { features } = routesToGeoJson({
    elements: [route('lwn', 'A', [at(1, 1), at(2, 1), null, null, at(5, 1), at(6, 1), null, at(9, 1)])],
  });
  expect(features[0].geometry.coordinates).toEqual([[[1, 1], [2, 1]], [[5, 1], [6, 1]]]);
});

it('covers a region with tiles', () => {
  expect(tilesInBox([-1, -1, 1, 1], 0, 1)).toHaveLength(5);
  expect(tilesInBox([7.75, 46.02, 7.75, 46.02], 13, 13)).toEqual([{ z: 13, x: 4272, y: 2913 }]);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countTiles, routesToGeoJson, tilesInBox, type Box } from './pack-lib.ts';

const at = (lon: number, lat: number) => ({ lon, lat });
const route = (network: string, name: string, geometry: ({ lon: number; lat: number } | null)[], ref = 1) =>
  ({ type: 'relation', tags: { network, name }, members: [{ type: 'way', ref, geometry }] });

test('draws a shared path once, named after all its routes, styled as the main one', () => {
  const path = [at(7, 46), at(8, 46)];
  const { features } = routesToGeoJson({ elements: [route('lwn', 'Local', path), route('iwn', 'Long', path)] });
  assert.equal(features.length, 1);
  assert.deepEqual(features[0].properties, { network: 'iwn', name: 'Long / Local' });
});

test('splits a path where it leaves the region instead of drawing a line across the gap', () => {
  const { features } = routesToGeoJson({
    elements: [route('lwn', 'A', [at(1, 1), at(2, 1), null, null, at(5, 1), at(6, 1), null, at(9, 1)])],
  });
  assert.deepEqual(features[0].geometry.coordinates, [[[1, 1], [2, 1]], [[5, 1], [6, 1]]]);
});

test('covers a region with tiles', () => {
  assert.equal(tilesInBox([-1, -1, 1, 1], 0, 1).length, 5);
  assert.deepEqual(tilesInBox([7.75, 46.02, 7.75, 46.02], 13, 13), [{ z: 13, x: 4272, y: 2913 }]);
  const box: Box = [23, 41.4, 24, 42.35];
  assert.equal(countTiles(box, 13), tilesInBox(box, 13, 13).length);
});

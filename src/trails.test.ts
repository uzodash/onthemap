import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { expect, it } from 'vitest';
import vtpbf from 'vt-pbf';
import { mergeTrails } from './trails';

const tile = (...names: string[]) => new Uint8Array(vtpbf.fromGeojsonVt({
  trails: { features: names.map((name, i) => ({ type: 2, geometry: [[[i, 1], [i + 5, 9]]], tags: { name, network: 'lwn' } })) },
}, { version: 2 })).buffer;

it('shows the trails of two neighbouring areas together', () => {
  const { trails } = new VectorTile(new PbfReader(new Uint8Array(mergeTrails([tile('Рила'), tile(), tile('Пирин', 'E4')])))).layers;
  const all = Array.from({ length: trails.length }, (_, i) => trails.feature(i));
  expect(all.map((f) => f.properties.name)).toEqual(['Рила', 'Пирин', 'E4']);
  expect(all[2].loadGeometry()[0].map(({ x, y }) => [x, y])).toEqual([[1, 1], [6, 9]]);
});

it('copes with tiles that have no trails', () => {
  expect(mergeTrails([new ArrayBuffer(0), new ArrayBuffer(0)]).byteLength).toBe(0);
});

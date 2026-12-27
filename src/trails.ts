import { VectorTile, type VectorTileLayer } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import vtpbf from 'vt-pbf';

/** Puts the trails of several versions of the same tile into one. */
export function mergeTrails(tiles: ArrayBuffer[]): ArrayBuffer {
  const layers = tiles
    .map((data): VectorTileLayer | undefined => new VectorTile(new PbfReader(new Uint8Array(data))).layers.trails)
    .filter((layer) => layer !== undefined);
  if (layers.length === 0) return new ArrayBuffer(0);
  const features = layers.flatMap((layer) => Array.from({ length: layer.length }, (_, i) => layer.feature(i)));
  const { name, version, extent } = layers[0];
  const merged = vtpbf({ layers: { trails: { name, version, extent, length: features.length, feature: (i: number) => features[i] } } });
  return new Uint8Array(merged).buffer;
}

import type { MapView } from './types';

/** west, south, east, north */
export type Box = [number, number, number, number];

/** Elevation tiles at zoom 13, which make up most of an offline area. The server counts the same way. */
export function countTiles([west, south, east, north]: Box): number {
  const x = (lon: number) => Math.floor(((lon + 180) / 360) * 2 ** 13);
  const y = (lat: number) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** 13);
  return (x(east) - x(west) + 1) * (y(south) - y(north) + 1);
}

/** Fits areas of 7, 26 and 170 MB. */
export const estimateMegabytes = (box: Box) => 5 + countTiles(box) * 0.23;

type Position = [number, number];

const WORLD: Box = [-180, -85, 180, 85];
const sorted = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

/**
 * Works out what lies outside a set of boxes, and the border between inside and outside.
 * Boxes that touch or overlap count as one area, so no border is drawn between them.
 */
export function coverageEdge(boxes: Box[]) {
  // Cut the world along every box side. Each cell is then fully inside or fully outside.
  const xs = sorted([WORLD[0], WORLD[2], ...boxes.flatMap(([w, , e]) => [w, e])]);
  const ys = sorted([WORLD[1], WORLD[3], ...boxes.flatMap(([, s, , n]) => [s, n])]);
  const inside = (i: number, j: number) =>
    boxes.some(([w, s, e, n]) => xs[i] >= w && xs[i + 1] <= e && ys[j] >= s && ys[j + 1] <= n);

  const outside: Position[][][] = [];
  const border: Position[][] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      const [w, e, s, n] = [xs[i], xs[i + 1], ys[j], ys[j + 1]];
      if (!inside(i, j)) {
        outside.push([[[w, s], [e, s], [e, n], [w, n], [w, s]]]);
        continue;
      }
      if (!inside(i - 1, j)) border.push([[w, s], [w, n]]);
      if (!inside(i + 1, j)) border.push([[e, s], [e, n]]);
      if (!inside(i, j - 1)) border.push([[w, s], [e, s]]);
      if (!inside(i, j + 1)) border.push([[w, n], [e, n]]);
    }
  }
  return { outside, border };
}

/** The view that shows all of a box in a map of this many pixels. */
export function viewOf([west, south, east, north]: Box, width: number, height: number): MapView {
  const y = (lat: number) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
  const [top, bottom] = [y(north), y(south)];
  // At zoom 0 the world is 512 pixels wide.
  const zoom = Math.log2(Math.min(width / ((east - west) / 360), height / (bottom - top)) / 512);
  const middle = (Math.atan(Math.sinh(Math.PI * (1 - (top + bottom)))) * 180) / Math.PI;
  return { center: [(west + east) / 2, middle], zoom, bearing: 0, pitch: 0 };
}

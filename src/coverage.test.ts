import { expect, it } from 'vitest';
import { countTiles, coverageEdge, estimateMegabytes, viewOf, type Box } from './coverage';

const length = (lines: number[][][]) =>
  lines.reduce((sum, [a, b]) => sum + Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]), 0);
const area = (polygons: number[][][][]) =>
  polygons.reduce((sum, [[a, , c]]) => sum + (c[0] - a[0]) * (c[1] - a[1]), 0);
const WORLD = 360 * 170;

it.each<[string, Box[], number, number]>([
  ['one area', [[0, 0, 2, 1]], 6, 2],
  ['separate areas', [[0, 0, 1, 1], [5, 5, 6, 6]], 8, 2],
  ['touching areas', [[0, 0, 1, 1], [1, 0, 2, 1]], 6, 2],
  ['overlapping areas', [[0, 0, 2, 2], [1, 1, 3, 3]], 12, 7],
])('outlines and shades around %s', (_name, boxes, borderLength, covered) => {
  const { outside, border } = coverageEdge(boxes);
  expect(length(border)).toBe(borderLength);
  expect(area(outside)).toBe(WORLD - covered);
});

it('counts tiles and estimates the size of a real area', () => {
  const rilaPirin: Box = [23, 41.4, 24, 42.35];
  expect(countTiles(rilaPirin)).toBe(720);
  expect(Math.round(estimateMegabytes(rilaPirin))).toBe(171);
  expect(Math.round(estimateMegabytes([7.55, 45.9, 7.95, 46.15]))).toBeGreaterThan(22);
  expect(Math.round(estimateMegabytes([7.55, 45.9, 7.95, 46.15]))).toBeLessThan(32);
});

it('shows a whole area in the map', () => {
  const { center, zoom } = viewOf([-180, -85.0511, 180, 85.0511], 512, 512);
  expect(zoom).toBeCloseTo(0, 3);
  expect(center[1]).toBeCloseTo(0, 5);
  expect(viewOf([23, 41.4, 24, 42.35], 400, 400).zoom).toBeCloseTo(8.1, 0);
});

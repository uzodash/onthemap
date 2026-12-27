import { expect, it } from 'vitest';
import { coverageEdge, type Box } from './coverage';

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

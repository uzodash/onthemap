/** west, south, east, north */
export type Box = [number, number, number, number];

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

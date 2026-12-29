import { beforeEach, expect, it, vi } from 'vitest';
import { drawnRoute, followPaths, keepDrawing, loadDrawing, type FollowPath, type Piece } from './draw';
import type { RoutePoint } from './gpx';

const at = (...points: RoutePoint[]): Piece => ({ line: points });

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k),
  });
});

it('measures a drawn route', () => {
  const route = drawnRoute('Walk', [at([27.9, 43.2]), at([27.9, 43.21]), at([27.9, 43.2])]);
  expect(route).toMatchObject({ name: 'Walk', waypoints: [], lines: [[[27.9, 43.2], [27.9, 43.21], [27.9, 43.2]]] });
  expect(route.distance).toBeGreaterThan(2200);
  expect(route.distance).toBeLessThan(2250);
});

it('shows the climb only if every point has a height', () => {
  expect(drawnRoute('', [at([23, 42, 1000]), at([23, 42.01, 1200], [23, 42.02, 1150])]).ascent).toBe(200);
  expect(drawnRoute('', [at([23, 42, 1000]), at([23, 42.01, 1200]), at([23, 42.02])])).not.toHaveProperty('ascent');
});

it('keeps an unfinished drawing, and survives a damaged or older one', () => {
  const drawing: Piece[] = [at([1, 2]), { line: [[2, 3, 10], [3, 4, 20]], hard: true }, { line: [[5, 6]], pending: true }];
  keepDrawing(drawing);
  expect(loadDrawing()).toEqual(drawing);
  keepDrawing([]);
  expect(loadDrawing()).toEqual([]);
  stored.set('onthemap.drawing.v1', '[[1,2],["x"],null,{"line":[]},{"line":["x"]}]');
  expect(loadDrawing()).toEqual([at([1, 2])]);
  stored.set('onthemap.drawing.v1', '{');
  expect(loadDrawing()).toEqual([]);
});

/** A drawing whose taps are waiting, and a server with paths one step north of every tap. */
function drawing(...taps: RoutePoint[]) {
  let pieces: Piece[] = taps.map((p, i) => ({ line: [p], ...(i > 0 && { pending: true }) }));
  const asked: [RoutePoint, RoutePoint][] = [];
  const north = (p: RoutePoint): RoutePoint => [p[0], Math.floor(p[1]) + 0.5, 100];
  const follow: FollowPath = async (from, to) => {
    asked.push([from, to]);
    return { line: [north(from), [(from[0] + to[0]) / 2, 0, 100], north(to)] };
  };
  return { asked, follow, read: () => pieces, change: (next: Piece[]) => { pieces = next; } };
}

it('follows paths one after another, each from where the last one ended', async () => {
  const d = drawing([0, 1], [2, 1], [4, 1]);
  expect(await followPaths(d.read, d.change, d.follow)).toBe(0);
  expect(d.asked).toEqual([[[0, 1], [2, 1]], [[2, 1.5, 100], [4, 1]]]);
  // The start has moved onto the path too, and is not in the line twice.
  expect(d.read()).toEqual([at([0, 1.5, 100]), at([1, 0, 100], [2, 1.5, 100]), at([2, 1.5, 100], [3, 0, 100], [4, 1.5, 100])]);
});

it('draws a straight piece where there is no path', async () => {
  const d = drawing([0, 1], [2, 1], [4, 1]);
  expect(await followPaths(d.read, d.change, async (from, to) => (from[0] === 0 ? { line: null } : d.follow(from, to)))).toBe(1);
  expect(d.read().slice(0, 2)).toEqual([at([0, 1]), at([2, 1])]);
  expect(d.read()[2].line).toHaveLength(3);
});

it('leaves pieces straight without a connection, and does not ask again for each', async () => {
  const d = drawing([0, 1], [2, 1], [4, 1]);
  const follow = vi.fn(async () => { throw new Error('offline'); });
  await expect(followPaths(d.read, d.change, follow)).rejects.toThrow('offline');
  expect(follow).toHaveBeenCalledTimes(1);
  expect(d.read()).toEqual([at([0, 1]), at([2, 1]), at([4, 1])]);
});

it('ignores the answer for a piece that was undone', async () => {
  const d = drawing([0, 1], [2, 1]);
  await followPaths(d.read, d.change, async (from, to) => {
    const next = d.read().length > 1 && from[0] === 0 && to[0] === 2;
    if (next) d.change([d.read()[0], { line: [[9, 1]], pending: true }]);
    return d.follow(from, to);
  });
  expect(d.read().map((p) => p.line.at(-1)![0])).toEqual([0, 9]);
});

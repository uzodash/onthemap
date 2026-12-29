import { beforeEach, expect, it, vi } from 'vitest';
import { drawnRoute, keepDrawing, loadDrawing } from './draw';

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k),
  });
});

it('measures a drawn route', () => {
  const route = drawnRoute('Walk', [[27.9, 43.2], [27.9, 43.21], [27.9, 43.2]]);
  expect(route).toMatchObject({ name: 'Walk', waypoints: [], lines: [[[27.9, 43.2], [27.9, 43.21], [27.9, 43.2]]] });
  expect(route.distance).toBeGreaterThan(2200);
  expect(route.distance).toBeLessThan(2250);
});

it('keeps an unfinished drawing, and survives a damaged one', () => {
  keepDrawing([[1, 2], [3, 4]]);
  expect(loadDrawing()).toEqual([[1, 2], [3, 4]]);
  keepDrawing([]);
  expect(loadDrawing()).toEqual([]);
  stored.set('onthemap.drawing.v1', '[[1,2],["x"],null]');
  expect(loadDrawing()).toEqual([[1, 2]]);
  stored.set('onthemap.drawing.v1', '{');
  expect(loadDrawing()).toEqual([]);
});

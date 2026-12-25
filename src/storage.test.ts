import { beforeEach, expect, it } from 'vitest';
import { deleteMap, getMap, listMaps, makeVariant, readDraft, saveMap, writeDraft } from './storage';
import type { MapRecipe } from './types';

let data: Map<string, string>;
let store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
beforeEach(() => {
  data = new Map();
  store = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
});

const recipe = (id: string): MapRecipe => ({
  id, name: id, baseId: 'topo', layers: [{ sourceId: 'hiking', opacity: 1, visible: true }],
  view: { center: [1, 2], zoom: 3, bearing: 0, pitch: 0 }, createdAt: 1, updatedAt: 1,
});

it('saves, updates in place and deletes', () => {
  saveMap(recipe('a'), store);
  saveMap({ ...recipe('a'), name: 'renamed' }, store);
  expect(listMaps(store).map((m) => m.name)).toEqual(['renamed']);
  writeDraft('a', recipe('a'), store);
  deleteMap('a', store);
  expect(getMap('a', store)).toBeUndefined();
  expect(readDraft('a', store)).toBeUndefined();
});

it('points every variant at the original', () => {
  const first = makeVariant(recipe('a'), 'first');
  const second = makeVariant(first, 'second');
  expect(first.id).not.toBe('a');
  expect([first.parentId, second.parentId]).toEqual(['a', 'a']);
});

it('ignores damaged data', () => {
  data.set('onthemap.maps.v1', '{broken');
  expect(listMaps(store)).toEqual([]);
  data.set('onthemap.maps.v1', JSON.stringify([{ id: 'x' }, recipe('ok')]));
  expect(listMaps(store).map((m) => m.id)).toEqual(['ok']);
});

import { beforeEach, expect, it } from 'vitest';
import { deleteMap, getMap, listDeleted, listMaps, makeVariant, mergeRemote, readDraft, saveMap, writeDraft } from './storage';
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

const names = () => listMaps(store).map((m) => m.name).sort();
const snapshot = () => ({ maps: listMaps(store), deleted: listDeleted(store) });

it('takes new, changed and deleted maps from the server', () => {
  saveMap(recipe('changed'), store);
  saveMap(recipe('gone'), store);
  const sent = snapshot();
  mergeRemote({
    maps: [{ ...recipe('changed'), name: 'from phone', updatedAt: Date.now() + 5 }, recipe('new')],
    deleted: [{ id: 'gone', deletedAt: Date.now() + 5 }],
  }, sent, store);
  expect(names()).toEqual(['from phone', 'new']);
});

it('keeps what the user did while a sync was running', () => {
  for (const id of ['edited', 'removed']) saveMap(recipe(id), store);
  const sent = snapshot();
  saveMap({ ...recipe('edited'), name: 'edited again' }, store);
  saveMap(recipe('added'), store);
  deleteMap('removed', store);
  mergeRemote({ maps: sent.maps, deleted: [] }, sent, store);
  expect(names()).toEqual(['added', 'edited again']);
  expect(listDeleted(store).map((d) => d.id)).toEqual(['removed']);
});

it('forgets a deletion once the server knows about it', () => {
  saveMap(recipe('a'), store);
  deleteMap('a', store);
  const sent = snapshot();
  mergeRemote({ maps: [], deleted: sent.deleted }, sent, store);
  expect(listDeleted(store)).toEqual([]);
});

it('brings back a map that another device changed after it was deleted here', () => {
  saveMap(recipe('a'), store);
  deleteMap('a', store);
  const later = { ...recipe('a'), name: 'newer', updatedAt: Date.now() + 1000 };
  mergeRemote({ maps: [later], deleted: [] }, snapshot(), store);
  expect(names()).toEqual(['newer']);
});

it('gives every change a later time, even when the clock was set back', () => {
  const future = Date.now() + 1e6;
  store.setItem('onthemap.maps.v1', JSON.stringify([{ ...recipe('a'), updatedAt: future }]));
  expect(saveMap(recipe('a'), store).updatedAt).toBe(future + 1);
});

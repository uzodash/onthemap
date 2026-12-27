import type { MapLayer, MapRecipe, MapView } from './types';

const MAPS_KEY = 'onthemap.maps.v1';
const DELETED_KEY = 'onthemap.deleted.v1';
const DRAFTS = 'onthemap.draft.v1.';
const draftKey = (key: string) => DRAFTS + key;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const isLayer = (v: unknown): v is MapLayer =>
  isObject(v) && typeof v.sourceId === 'string' && isNumber(v.opacity) && typeof v.visible === 'boolean';

const isView = (v: unknown): v is MapView =>
  isObject(v) && Array.isArray(v.center) && v.center.length === 2 && v.center.every(isNumber) &&
  isNumber(v.zoom) && isNumber(v.bearing) && isNumber(v.pitch);

export const isRecipe = (v: unknown): v is MapRecipe =>
  isObject(v) && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.baseId === 'string' &&
  Array.isArray(v.layers) && v.layers.every(isLayer) && isView(v.view) &&
  isNumber(v.createdAt) && isNumber(v.updatedAt);

function readJson(store: Store, key: string): unknown {
  try {
    return JSON.parse(store.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

const localListeners = new Set<() => void>();
const allListeners = new Set<() => void>();

function changed(local: boolean) {
  if (local) localListeners.forEach((notify) => notify());
  allListeners.forEach((notify) => notify());
}

/** Calls back when the user changes a map here, not when changes arrive from the server. */
export function onLocalChange(notify: () => void) {
  localListeners.add(notify);
  return () => void localListeners.delete(notify);
}

export function onMapsChange(notify: () => void) {
  allListeners.add(notify);
  return () => void allListeners.delete(notify);
}

export function listMaps(store: Store = localStorage): MapRecipe[] {
  const data = readJson(store, MAPS_KEY);
  return Array.isArray(data) ? data.filter(isRecipe).sort((a, b) => b.updatedAt - a.updatedAt) : [];
}

export const getMap = (id: string, store: Store = localStorage) =>
  listMaps(store).find((m) => m.id === id);

/** Throws if the browser refuses the write, for example when storage is full. */
export function saveMap(map: MapRecipe, store: Store = localStorage): MapRecipe {
  // Always later than the version it replaces, even if the clock was set back.
  const previous = getMap(map.id, store)?.updatedAt ?? 0;
  const saved = { ...map, updatedAt: Math.max(Date.now(), previous + 1) };
  const others = listMaps(store).filter((m) => m.id !== map.id);
  store.setItem(MAPS_KEY, JSON.stringify([saved, ...others]));
  changed(true);
  return saved;
}

export interface Deletion {
  id: string;
  deletedAt: number;
}

/** Deletions the server has not heard about yet. */
export function listDeleted(store: Store = localStorage): Deletion[] {
  const data = readJson(store, DELETED_KEY);
  return Array.isArray(data)
    ? data.filter((d): d is Deletion => isObject(d) && typeof d.id === 'string' && isNumber(d.deletedAt))
    : [];
}

export function deleteMap(id: string, store: Store = localStorage): void {
  const map = getMap(id, store);
  if (!map) return;
  const deletedAt = Math.max(Date.now(), map.updatedAt + 1);
  store.setItem(DELETED_KEY, JSON.stringify([...listDeleted(store).filter((d) => d.id !== id), { id, deletedAt }]));
  store.setItem(MAPS_KEY, JSON.stringify(listMaps(store).filter((m) => m.id !== id)));
  clearDraft(id, store);
  changed(true);
}

interface Changes {
  maps: MapRecipe[];
  deleted: Deletion[];
}

/**
 * Applies the server's answer to a sync. `sent` is what this device told it. Whatever the user
 * changed since then is kept, and goes to the server next time.
 */
export function mergeRemote(remote: Changes, sent: Changes, store: Store = localStorage): void {
  const maps = new Map(listMaps(store).map((m) => [m.id, m]));
  const sentMaps = new Map(sent.maps.map((m) => [m.id, m.updatedAt]));
  const sentDeleted = new Map(sent.deleted.map((d) => [d.id, d.deletedAt]));
  const pending = listDeleted(store).filter((d) => sentDeleted.get(d.id) !== d.deletedAt);
  const changedSince = (id: string) =>
    pending.some((d) => d.id === id) || maps.get(id)?.updatedAt !== sentMaps.get(id);

  for (const map of remote.maps) {
    if (isRecipe(map) && !changedSince(map.id)) maps.set(map.id, map);
  }
  for (const { id } of remote.deleted) {
    if (!changedSince(id)) maps.delete(id);
  }
  store.setItem(MAPS_KEY, JSON.stringify([...maps.values()]));
  store.setItem(DELETED_KEY, JSON.stringify(pending));
  changed(false);
}

/** Removes every map and draft from this device. Offline areas stay: they aren't personal. */
export function clearDevice(): void {
  for (const key of Object.keys(localStorage)) {
    if (key === MAPS_KEY || key === DELETED_KEY || key.startsWith(DRAFTS)) localStorage.removeItem(key);
  }
  changed(false);
}

/** Variants of a variant all point at the same original, so families stay flat. */
export function makeVariant(source: MapRecipe, name: string): MapRecipe {
  return { ...source, id: crypto.randomUUID(), name, parentId: source.parentId ?? source.id, createdAt: Date.now() };
}

export function readDraft(key: string, store: Store = localStorage): MapRecipe | undefined {
  const data = readJson(store, draftKey(key));
  return isRecipe(data) ? data : undefined;
}

/** Drafts are a safety net, so a failed write is not worth interrupting the user for. */
export function writeDraft(key: string, map: MapRecipe, store: Store = localStorage): void {
  try {
    store.setItem(draftKey(key), JSON.stringify(map));
  } catch (error) {
    console.warn('Could not keep a draft', error);
  }
}

export const clearDraft = (key: string, store: Store = localStorage) => store.removeItem(draftKey(key));

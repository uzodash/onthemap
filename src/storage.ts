import type { MapLayer, MapRecipe, MapView } from './types';

const MAPS_KEY = 'onthemap.maps.v1';
const draftKey = (key: string) => `onthemap.draft.v1.${key}`;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const isLayer = (v: unknown): v is MapLayer =>
  isObject(v) && typeof v.sourceId === 'string' && isNumber(v.opacity) && typeof v.visible === 'boolean';

const isView = (v: unknown): v is MapView =>
  isObject(v) && Array.isArray(v.center) && v.center.length === 2 && v.center.every(isNumber) &&
  isNumber(v.zoom) && isNumber(v.bearing) && isNumber(v.pitch);

const isRecipe = (v: unknown): v is MapRecipe =>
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

export function listMaps(store: Store = localStorage): MapRecipe[] {
  const data = readJson(store, MAPS_KEY);
  return Array.isArray(data) ? data.filter(isRecipe).sort((a, b) => b.updatedAt - a.updatedAt) : [];
}

export const getMap = (id: string, store: Store = localStorage) =>
  listMaps(store).find((m) => m.id === id);

/** Throws if the browser refuses the write, for example when storage is full. */
export function saveMap(map: MapRecipe, store: Store = localStorage): MapRecipe {
  const saved = { ...map, updatedAt: Date.now() };
  const others = listMaps(store).filter((m) => m.id !== map.id);
  store.setItem(MAPS_KEY, JSON.stringify([saved, ...others]));
  return saved;
}

export function deleteMap(id: string, store: Store = localStorage): void {
  store.setItem(MAPS_KEY, JSON.stringify(listMaps(store).filter((m) => m.id !== id)));
  clearDraft(id, store);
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

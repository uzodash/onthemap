import { useSyncExternalStore } from 'react';
import { decodeXml, readGpx, type RouteData } from './gpx';

/** An imported route. It is stored outside the maps, so every map can show it. */
export interface Route extends RouteData {
  id: string;
  /** Only for this device. */
  visible: boolean;
  addedAt: number;
}

const MAX_BYTES = 30e6;

const answer = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

let database: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  database ??= (() => {
    const request = indexedDB.open('onthemap', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('routes', { keyPath: 'id' });
    return answer(request);
  })();
  database.catch(() => { database = undefined; });
  return database;
}

/** Resolves once the change is really stored, which is later than when the request succeeds. */
async function write(change: (store: IDBObjectStore) => void): Promise<void> {
  const transaction = (await open()).transaction('routes', 'readwrite');
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
    change(transaction.objectStore('routes'));
  });
}

const DELETED_KEY = 'onthemap.deletedRoutes.v1';

/** Routes deleted here that the server has not heard about yet. */
export function deletedRoutes(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(DELETED_KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

const setDeleted = (ids: string[]) => localStorage.setItem(DELETED_KEY, JSON.stringify(ids));
export const forgetDeleted = (id: string) => setDeleted(deletedRoutes().filter((d) => d !== id));

const localListeners = new Set<() => void>();
const changedHere = () => localListeners.forEach((notify) => notify());

/** Calls back when the user imports or deletes a route here, not when routes arrive from the server. */
export function onRoutesChange(notify: () => void) {
  localListeners.add(notify);
  return () => void localListeners.delete(notify);
}

let routes: Route[] = [];
let loading: Promise<Route[]> | undefined;
const listeners = new Set<() => void>();

function update(next: Route[]) {
  routes = next.sort((a, b) => b.addedAt - a.addedAt);
  listeners.forEach((notify) => notify());
}

export function loadRoutes(): Promise<Route[]> {
  loading ??= open()
    .then((db) => answer<Route[]>(db.transaction('routes').objectStore('routes').getAll()))
    .then(update)
    .catch((error) => {
      loading = undefined;
      console.warn('Could not read the routes', error);
    })
    .then(() => routes);
  return loading.then(() => routes);
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  void loadRoutes();
  return () => void listeners.delete(notify);
}

export const useRoutes = () => useSyncExternalStore(subscribe, () => routes);

export async function putRoute(route: Route): Promise<void> {
  await write((store) => store.put(route));
  update([route, ...routes.filter((r) => r.id !== route.id)]);
}

export async function showRoute(id: string, visible: boolean): Promise<void> {
  const route = routes.find((r) => r.id === id);
  if (!route || route.visible === visible) return;
  const set = (value: boolean) => update(routes.map((r) => (r.id === id ? { ...r, visible: value } : r)));
  // Shown at once, because writing a long route takes a moment.
  set(visible);
  try {
    await write((store) => store.put({ ...route, visible }));
  } catch (error) {
    set(!visible);
    throw error;
  }
}

export async function deleteRoute(id: string): Promise<void> {
  // First, so the server can't send the route back if the app closes in between.
  setDeleted([...new Set([...deletedRoutes(), id])]);
  try {
    await removeRoute(id);
  } catch (error) {
    forgetDeleted(id);
    throw error;
  }
  changedHere();
}

/** Without telling the server. */
export async function removeRoute(id: string): Promise<void> {
  await write((store) => store.delete(id));
  update(routes.filter((r) => r.id !== id));
}

export async function clearRoutes(): Promise<void> {
  await write((store) => store.clear());
  localStorage.removeItem(DELETED_KEY);
  update([]);
}

const content = ({ name, lines, waypoints }: RouteData) => JSON.stringify([name, lines, waypoints]);

/** The same file imported before, or on another device. */
export function findSame(data: RouteData, among = routes): Route | undefined {
  const wanted = content(data);
  return among.find((r) => r.name === data.name && content(r) === wanted);
}

async function read(file: File): Promise<RouteData> {
  if (file.size > MAX_BYTES) throw new Error('it is larger than 30 MB');
  const doc = new DOMParser().parseFromString(decodeXml(await file.arrayBuffer()), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) throw new Error('it is damaged or not a GPX file');
  return readGpx(doc, file.name.replace(/\.gpx$/i, ''));
}

/** Stores a route made here and tells the server. */
export async function addRoute(data: RouteData): Promise<Route> {
  await loadRoutes();
  // The same one again replaces the first instead of being drawn twice.
  const route = { ...data, id: findSame(data)?.id ?? crypto.randomUUID(), visible: true, addedAt: Date.now() };
  await putRoute(route);
  changedHere();
  return route;
}

/** Imports what it can and says why the rest failed. */
export async function importRoutes(files: File[]): Promise<{ added: Route[]; problems: string[] }> {
  await loadRoutes();
  const added: Route[] = [];
  const problems: string[] = [];
  for (const file of files) {
    let data: RouteData;
    try {
      data = await read(file);
    } catch (error) {
      console.warn(file.name, error);
      problems.push(`${file.name} was not imported: ${error instanceof Error ? error.message : 'it could not be read'}.`);
      continue;
    }
    try {
      added.push(await addRoute(data));
    } catch (error) {
      console.error(error);
      problems.push(`${file.name} could not be stored on this device. Check the free space.`);
    }
  }
  // Asks the browser not to clear the routes when space runs low. It may refuse.
  if (added.length > 0) await navigator.storage?.persist?.();
  return { added, problems };
}

/** Time on the way without pauses, or nothing if it isn't known. */
export function durationOf(times: number[][] | undefined): string {
  const seconds = (times ?? []).reduce((sum, t) => sum + (t.length > 1 ? t.at(-1)! - t[0] : 0), 0);
  const minutes = Math.round(seconds / 60);
  return minutes < 1 ? '' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function describeRoute({ distance, ascent, waypoints, times }: RouteData): string {
  const parts: string[] = [];
  if (distance > 0) parts.push(distance < 1000 ? `${distance} m` : `${(distance / 1000).toFixed(1)} km`);
  if (ascent !== undefined) parts.push(`${ascent} m up`);
  if (durationOf(times)) parts.push(durationOf(times));
  if (waypoints.length > 0) parts.push(waypoints.length === 1 ? '1 waypoint' : `${waypoints.length} waypoints`);
  return parts.join(', ');
}

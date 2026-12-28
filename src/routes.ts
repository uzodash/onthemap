import { useSyncExternalStore } from 'react';
import { decodeXml, readGpx, type RouteData } from './gpx';

/** An imported route. It lives on this device, outside the maps, so every map can show it. */
export interface Route extends RouteData {
  id: string;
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

async function put(route: Route) {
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
  await write((store) => store.delete(id));
  update(routes.filter((r) => r.id !== id));
}

export async function clearRoutes(): Promise<void> {
  await write((store) => store.clear());
  update([]);
}

async function read(file: File): Promise<RouteData> {
  if (file.size > MAX_BYTES) throw new Error('it is larger than 30 MB');
  const doc = new DOMParser().parseFromString(decodeXml(await file.arrayBuffer()), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) throw new Error('it is damaged or not a GPX file');
  return readGpx(doc, file.name.replace(/\.gpx$/i, ''));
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
      // The same file again replaces the first import instead of drawing it twice.
      const same = routes.find((r) => r.name === data.name && JSON.stringify(r.lines) === JSON.stringify(data.lines));
      const route = { ...data, id: same?.id ?? crypto.randomUUID(), visible: true, addedAt: Date.now() };
      await put(route);
      added.push(route);
    } catch (error) {
      console.error(error);
      problems.push(`${file.name} could not be stored on this device. Check the free space.`);
    }
  }
  // Asks the browser not to clear the routes when space runs low. It may refuse.
  if (added.length > 0) await navigator.storage?.persist?.();
  return { added, problems };
}

export function describeRoute({ distance, ascent, waypoints }: RouteData): string {
  const parts: string[] = [];
  if (distance > 0) parts.push(distance < 1000 ? `${distance} m` : `${(distance / 1000).toFixed(1)} km`);
  if (ascent !== undefined) parts.push(`${ascent} m up`);
  if (waypoints.length > 0) parts.push(waypoints.length === 1 ? '1 waypoint' : `${waypoints.length} waypoints`);
  return parts.join(', ');
}

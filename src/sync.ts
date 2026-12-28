import { ApiError, SERVER, call, getAccount, setAccount, subscribeAccount } from './api';
import { updateCatalog } from './catalog';
import { deletedRoutes, findSame, forgetDeleted, loadRoutes, onRoutesChange, putRoute, removeRoute, type Route } from './routes';
import { listDeleted, listMaps, mergeRemote, onLocalChange } from './storage';
import type { MapRecipe } from './types';

export interface SyncState {
  status: 'idle' | 'syncing' | 'failed';
  /** Share tokens by map id. */
  shares: Record<string, string>;
  /** Why some routes are only on this device, by route id. */
  unsynced: Record<string, string>;
}

let state: SyncState = { status: 'idle', shares: {}, unsynced: {} };
const listeners = new Set<() => void>();
const setState = (patch: Partial<SyncState>) => {
  state = { ...state, ...patch };
  listeners.forEach((notify) => notify());
};

export const getSyncState = () => state;
export function subscribeSync(notify: () => void) {
  listeners.add(notify);
  return () => void listeners.delete(notify);
}

export function setShare(mapId: string, token?: string) {
  const { [mapId]: _old, ...shares } = state.shares;
  setState({ shares: token ? { ...shares, [mapId]: token } : shares });
}

/** Long routes take a while on a slow connection. */
const ROUTE_TIMEOUT = 120_000;

/** The same limit as in server/src/routes.ts. */
const MAX_ROUTE_BYTES = 10 * 1024 * 1024;

/** Fetches and sends only what is missing. `signedIn` turns false when the account changes. */
async function syncRoutes(signedIn: () => boolean) {
  let remote: { id: string; deleted: boolean }[];
  try {
    remote = await call('routes');
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
    const local = await loadRoutes();
    return setState({ unsynced: Object.fromEntries(local.map((r) => [r.id, 'this server is too old to sync routes'])) });
  }
  if (!signedIn()) return;

  for (const id of deletedRoutes()) {
    if (remote.some((r) => r.id === id && !r.deleted)) await call(`routes/${encodeURIComponent(id)}`, 'DELETE');
    if (!signedIn()) return;
    forgetDeleted(id);
    remote = remote.map((r) => (r.id === id ? { id, deleted: true } : r));
  }

  const known = new Set(remote.map((r) => r.id));
  const here = new Set((await loadRoutes()).map((r) => r.id));
  for (const { id, deleted } of remote) {
    if (deleted) {
      if (here.has(id)) await removeRoute(id);
    } else if (!here.has(id)) {
      const data = await call<Omit<Route, 'id' | 'visible'>>(`routes/${encodeURIComponent(id)}`, 'GET', undefined, ROUTE_TIMEOUT);
      const local = await loadRoutes();
      if (!signedIn()) return;
      // Imported on this device too, before the two had synced. One is enough.
      const twin = findSame(data, local.filter((r) => !known.has(r.id)));
      await putRoute({ ...data, id, visible: twin?.visible ?? true });
      if (twin) await removeRoute(twin.id);
    }
  }

  const unsynced: Record<string, string> = {};
  for (const { id, visible: _onlyHere, ...data } of await loadRoutes()) {
    if (known.has(id)) continue;
    // Checked here, because the server hangs up on a body that is too large. That looks like a lost connection.
    if (new Blob([JSON.stringify(data)]).size > MAX_ROUTE_BYTES) {
      unsynced[id] = 'it is too large to sync';
      continue;
    }
    try {
      await call(`routes/${encodeURIComponent(id)}`, 'PUT', data, ROUTE_TIMEOUT);
    } catch (error) {
      // This route was refused, but the others may still fit.
      if (!(error instanceof ApiError && (error.status === 413 || error.status === 400))) throw error;
      console.warn(data.name, error);
      unsynced[id] = /no room/.test(error.message) ? 'your account has no room for more routes' : 'the server did not accept it';
    }
    if (!signedIn()) return;
  }
  setState({ unsynced });
}

let running: Promise<boolean> | undefined;
let again = false;

async function run(): Promise<boolean> {
  setState({ status: 'syncing' });
  try {
    do {
      again = false;
      const account = getAccount();
      const maps = listMaps();
      const deleted = listDeleted();
      const remote = await call<{ admin: boolean; maps: MapRecipe[]; deleted: { id: string; deletedAt: number }[]; shares: Record<string, string> }>(
        'sync', 'POST', { maps, deleted },
      );
      // Someone may have signed out or switched account while waiting.
      if (!account || getAccount()?.id !== account.id) break;
      if (!!account.admin !== remote.admin) setAccount({ ...getAccount()!, admin: remote.admin });
      mergeRemote(remote, { maps, deleted });
      setState({ shares: remote.shares });
      await syncRoutes(() => getAccount()?.id === account.id);
    } while (again);
    setState({ status: 'idle' });
    return true;
  } catch (error) {
    console.warn('Sync failed', error);
    setState({ status: 'failed' });
    return false;
  }
}

/** Resolves to whether everything on this device is now also on the server, except routes listed in `unsynced`. */
export function syncNow(): Promise<boolean> {
  const account = getAccount();
  if (!account || account.expired) return Promise.resolve(false);
  if (running) again = true;
  running ??= run().finally(() => { running = undefined; });
  return running;
}

/** Asks which base maps and layers exist now. Without an answer, the last known list stays. */
export async function refreshCatalog() {
  if (!SERVER) return;
  try {
    updateCatalog(await call('catalog'));
  } catch (error) {
    console.warn('Could not refresh the list of sources', error);
  }
}

export function startSync() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(syncNow, 300);
  };
  onLocalChange(soon);
  onRoutesChange(soon);
  subscribeAccount(() => { if (!getAccount()) setState({ status: 'idle', shares: {}, unsynced: {} }); });
  const refresh = () => {
    void syncNow();
    void refreshCatalog();
  };
  addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh();
}

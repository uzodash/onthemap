import { SERVER, call, getAccount, setAccount, subscribeAccount } from './api';
import { updateCatalog } from './catalog';
import { listDeleted, listMaps, mergeRemote, onLocalChange } from './storage';
import type { MapRecipe } from './types';

export interface SyncState {
  status: 'idle' | 'syncing' | 'failed';
  /** Share tokens by map id. */
  shares: Record<string, string>;
}

let state: SyncState = { status: 'idle', shares: {} };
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
    } while (again);
    setState({ status: 'idle' });
    return true;
  } catch (error) {
    console.warn('Sync failed', error);
    setState({ status: 'failed' });
    return false;
  }
}

/** Resolves to whether everything on this device is now also on the server. */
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
  onLocalChange(() => {
    clearTimeout(timer);
    timer = setTimeout(syncNow, 300);
  });
  subscribeAccount(() => { if (!getAccount()) setState({ status: 'idle', shares: {} }); });
  const refresh = () => {
    void syncNow();
    void refreshCatalog();
  };
  addEventListener('online', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  refresh();
}

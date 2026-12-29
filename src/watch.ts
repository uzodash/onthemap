import { useCallback, useEffect, useState } from 'react';
import { call } from './api';
import { syncNow } from './sync';

export interface WatchState {
  watches: { id: string; seenAt: string | null }[];
  /** The last route sent. A new one replaces it on the watch. */
  sent: { routeId: string; name: string; status: 'waiting' | 'building' | 'ready' | 'failed' | 'expired'; delivered: boolean } | null;
}

/** Undefined until known, and while this can't be used. */
export function useWatch(enabled: boolean) {
  const [state, setState] = useState<WatchState>();
  const refresh = useCallback(() => call<WatchState>('watches').then(setState, (error) => console.warn('No watches', error)), []);
  useEffect(() => {
    if (enabled) void refresh();
    else setState(undefined);
  }, [enabled, refresh]);

  const sent = state?.sent;
  // Until the route has arrived, as long as someone is looking.
  const waiting = !!sent && !sent.delivered && ['waiting', 'building', 'ready'].includes(sent.status);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 5000);
    return () => clearInterval(timer);
  }, [waiting, refresh]);
  return { state, refresh };
}

export const isArea = (sent: WatchState['sent']) => !!sent?.routeId.startsWith('area:');

export async function sendToWatch(routeId: string) {
  // The server can only send what it has.
  if (!(await syncNow())) throw new Error('Not synced');
  await call('watches/send', 'POST', { routeId });
}

export function describeSent({ status, delivered }: NonNullable<WatchState['sent']>): string {
  if (status === 'failed') return 'The map for your watch could not be prepared. Send it again.';
  if (delivered) return 'On your watch.';
  if (status === 'expired') return '';
  return status === 'ready' ? 'Ready for your watch. Open onthemap there to get it.' : 'Preparing the map for your watch.';
}

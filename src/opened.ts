import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { useSyncExternalStore } from 'react';
import { importRoutes } from './routes';
import { listMaps } from './storage';

interface OpenPlugin {
  /** A file without a path could not be read. */
  take(): Promise<{ files: { name: string; path?: string }[] }>;
  addListener(event: 'opened', listener: () => void): Promise<PluginListenerHandle>;
}

const native = registerPlugin<OpenPlugin>('Open');

let message = '';
const listeners = new Set<() => void>();

export function setOpenedMessage(next: string) {
  message = next;
  listeners.forEach((notify) => notify());
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};

export const useOpenedMessage = () => useSyncExternalStore(subscribe, () => message);

async function importOpened() {
  const { files } = await native.take();
  if (files.length === 0) return;
  setOpenedMessage('Importing');
  const readable: File[] = [];
  const problems: string[] = [];
  for (const { name, path } of files) {
    const response = path ? await fetch(Capacitor.convertFileSrc(path)).catch(() => undefined) : undefined;
    if (response?.ok) readable.push(new File([await response.blob()], name));
    else problems.push(`${name} could not be read.`);
  }
  const result = await importRoutes(readable);
  problems.push(...result.problems);

  // Opens on the map changed last. Without a map, the start page lists the route.
  const map = listMaps()[0];
  const [first] = result.added;
  if (first) location.hash = map ? `#/map/${map.id}/route/${first.id}` : '#/';
  const added = map && result.added.length === 1 ? []
    : result.added.map((r) => `${r.name} is on this device.${map ? '' : ' Save a map to see it.'}`);
  setOpenedMessage([...added, ...problems].join(' '));
}

/** Imports GPX files that were opened with or shared to the Android app. */
export function startOpenedFiles() {
  if (Capacitor.getPlatform() !== 'android') return;
  // One after the other, because taking new files removes the copies of the previous ones.
  let last = Promise.resolve();
  const next = () => {
    last = last.then(importOpened).catch((error) => {
      console.error(error);
      setOpenedMessage('The file could not be imported.');
    });
  };
  void native.addListener('opened', next);
  next();
}

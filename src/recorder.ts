import { Capacitor, registerPlugin } from '@capacitor/core';
import { useSyncExternalStore } from 'react';
import { climb, lengthOf, writeGpx, type RoutePoint } from './gpx';
import { addRoute, type Route } from './routes';

interface TrackPlugin {
  status(): Promise<{ state: RecordingState }>;
  start(): Promise<void>;
  pause(): Promise<void>;
  read(options: { from: number }): Promise<{ text: string; next: number }>;
  clear(): Promise<void>;
  saveFile(options: { name: string; text: string }): Promise<void>;
}

/** Interrupted: Android closed the app, and with it the recording. What was recorded is still there. */
export type RecordingState = 'idle' | 'recording' | 'paused' | 'interrupted';

export interface Track {
  /** One line per piece. A pause starts a new one. */
  lines: RoutePoint[][];
  /** Seconds since 1970 for each point. */
  times: number[][];
}

export interface Recording extends Track {
  state: RecordingState;
  distance: number;
}

/** Browsers stop when the screen goes off, so only the Android app can record. */
export const canRecord = Capacitor.getPlatform() === 'android';
const native = registerPlugin<TrackPlugin>('Track');

/** Adds what android/…/TrackService.java wrote since the last time. */
export function appendTrack(track: Track, text: string): Track {
  const lines = [...track.lines];
  const times = [...track.times];
  let copied = false;
  for (const row of text.split('\n')) {
    if (row === '-') {
      lines.push([]);
      times.push([]);
      copied = true;
      continue;
    }
    const [lat, lon, ele, time] = row.split(',');
    if (time === undefined || lines.length === 0) continue;
    if (!copied) {
      lines.push([...lines.pop()!]);
      times.push([...times.pop()!]);
      copied = true;
    }
    lines.at(-1)!.push(ele ? [Number(lon), Number(lat), Number(ele)] : [Number(lon), Number(lat)]);
    times.at(-1)!.push(Number(time));
  }
  return { lines, times };
}

const IDLE: Recording = { state: 'idle', lines: [], times: [], distance: 0 };
let recording = IDLE;
let position = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let refreshing: Promise<void> | undefined;
const listeners = new Set<() => void>();

function set(next: Recording) {
  recording = next;
  listeners.forEach((notify) => notify());
}

async function readNew() {
  const { state } = await native.status();
  if (state === 'idle') {
    position = 0;
    if (recording !== IDLE) set(IDLE);
    return;
  }
  const { text, next } = await native.read({ from: position });
  position = next;
  if (!text && state === recording.state) return;
  const track = text ? appendTrack(recording, text) : recording;
  set({ state, lines: track.lines, times: track.times, distance: lengthOf(track.lines) });
}

/** One at a time, or the same points could be added twice. */
function refresh(): Promise<void> {
  refreshing ??= readNew().finally(() => { refreshing = undefined; });
  return refreshing;
}

const quietly = () => {
  if (!document.hidden) refresh().catch((error) => console.warn('Recording', error));
};

export function subscribeRecording(notify: () => void) {
  if (!canRecord) return () => {};
  listeners.add(notify);
  if (listeners.size === 1) {
    quietly();
    timer = setInterval(quietly, 2000);
    document.addEventListener('visibilitychange', quietly);
  }
  return () => {
    listeners.delete(notify);
    if (listeners.size > 0) return;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', quietly);
  };
}

export const getRecording = () => recording;
export const useRecording = () => useSyncExternalStore(subscribeRecording, getRecording);

/** Reads the state after whatever is being read now, so it can't be out of date. */
async function refreshAfterChange() {
  await refreshing?.catch(() => {});
  await refresh();
}

export async function startRecording() {
  await native.start();
  // The service needs a moment to start.
  await new Promise((done) => setTimeout(done, 300));
  await refreshAfterChange();
}

export async function pauseRecording() {
  await native.pause();
  await refreshAfterChange();
}

export async function discardRecording() {
  await native.clear();
  await refreshAfterChange();
}

export async function currentState(): Promise<RecordingState> {
  return canRecord ? (await native.status()).state : 'idle';
}

/** GPS heights are noisier than any other. Averaging neighbours keeps the noise out of the climb. */
export function smoothHeights(line: RoutePoint[]): RoutePoint[] {
  return line.map((point, i) => {
    if (point[2] === undefined) return point;
    // Fewer neighbours near the ends, or the start and end of a climb would be averaged away.
    const reach = Math.max(2, Math.min(5, i, line.length - 1 - i));
    const near = line.slice(Math.max(0, i - reach), i + reach + 1).map((p) => p[2]).filter((e) => e !== undefined);
    return [point[0], point[1], near.reduce((a, b) => a + b, 0) / near.length];
  });
}

/** Turns a recording into a route. Undefined if there is nothing to save. */
export function toRoute(track: Track, name: string) {
  const kept = track.lines.map((_, i) => i).filter((i) => track.lines[i].length > 1);
  if (kept.length === 0) return undefined;
  const lines = kept.map((i) => track.lines[i]);
  const climbs = lines.map((l) => climb(smoothHeights(l))).filter((c) => c !== undefined);
  return {
    name, lines, times: kept.map((i) => track.times[i]), waypoints: [], distance: Math.round(lengthOf(lines)),
    ...(climbs.length > 0 && { ascent: Math.round(climbs.reduce((a, b) => a + b, 0)) }),
  };
}

export async function saveRecording(name: string): Promise<Route | undefined> {
  await pauseRecording();
  const data = toRoute(recording, name);
  if (!data) return undefined;
  const route = await addRoute(data);
  // Only now that it is stored as a route.
  await discardRecording();
  return route;
}

export async function exportRoute(route: Route): Promise<void> {
  const name = `${route.name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').trim().slice(0, 80) || 'route'}.gpx`;
  const text = writeGpx(route);
  if (canRecord) return native.saveFile({ name, text });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/gpx+xml' }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

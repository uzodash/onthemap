import { FileSource, PMTiles } from 'pmtiles';

export type PackPart = 'base' | 'terrain' | 'trails';

export interface PackInfo {
  id: string;
  name: string;
  /** west, south, east, north */
  bbox: [number, number, number, number];
  /** When the pack was built. */
  version: string;
  files: { name: string; size: number }[];
}

/** Regions that can be downloaded. Each is a folder made by scripts/build-pack.mjs. */
export const AVAILABLE_PACKS = [{ id: 'zermatt', name: 'Zermatt' }];

const packUrl = (id: string, file: string) => new URL(`packs/${id}/${file}`, document.baseURI).href;

export const packSize = (pack: PackInfo) => pack.files.reduce((sum, f) => sum + f.size, 0);

export function isPackInfo(v: unknown): v is PackInfo {
  const p = v as PackInfo | null;
  return typeof p === 'object' && p !== null && typeof p.id === 'string' && typeof p.name === 'string' &&
    typeof p.version === 'string' && Array.isArray(p.bbox) && p.bbox.length === 4 &&
    Array.isArray(p.files) && p.files.length > 0 &&
    p.files.every((f) => typeof f?.name === 'string' && typeof f.size === 'number');
}

const packsDir = async () =>
  (await navigator.storage.getDirectory()).getDirectoryHandle('packs', { create: true });

/** Each version gets its own folder, so a failed update never damages the installed pack. */
const folderName = (pack: PackInfo) => `${pack.id}@${pack.version.replace(/[^\w.-]/g, '-')}`;

interface InstalledPack {
  info: PackInfo;
  archives: Record<PackPart, PMTiles>;
}

async function openPacks(): Promise<InstalledPack[]> {
  const newest = new Map<string, InstalledPack>();
  const dir = await packsDir();
  for await (const entry of dir.values()) {
    if (entry.kind !== 'directory') continue;
    try {
      const file = async (name: string) => (await entry.getFileHandle(name)).getFile();
      // pack.json is written last, so a folder without it is an unfinished download.
      const info: unknown = JSON.parse(await (await file('pack.json')).text());
      if (!isPackInfo(info) || info.version <= (newest.get(info.id)?.info.version ?? '')) continue;
      const open = async (part: PackPart) => new PMTiles(new FileSource(await file(`${part}.pmtiles`)));
      const [base, terrain, trails] = await Promise.all([open('base'), open('terrain'), open('trails')]);
      newest.set(info.id, { info, archives: { base, terrain, trails } });
    } catch (error) {
      console.warn(`Skipping unreadable offline pack ${entry.name}`, error);
    }
  }
  return [...newest.values()];
}

let opened: Promise<InstalledPack[]> | undefined;

function installed(): Promise<InstalledPack[]> {
  opened ??= openPacks().catch((error) => {
    // Private windows and old browsers have no file storage. Online maps must still work.
    console.warn('Offline storage is not available', error);
    return [];
  });
  return opened;
}

export const listPacks = async () => (await installed()).map((p) => p.info);

export const isCovered = async (lon: number, lat: number) =>
  (await listPacks()).some(({ bbox: [w, s, e, n] }) => lon >= w && lon <= e && lat >= s && lat <= n);

export async function fetchPackInfo(id: string): Promise<PackInfo> {
  const res = await fetch(packUrl(id, 'pack.json'), { cache: 'no-cache' });
  const info: unknown = res.ok ? await res.json().catch(() => undefined) : undefined;
  if (!isPackInfo(info)) throw new Error(`Offline pack "${id}" is not available`);
  return info;
}

export async function installPack(id: string, onProgress: (fraction: number) => void): Promise<void> {
  const info = await fetchPackInfo(id);
  // Asks the browser not to clear the maps when space runs low. It may refuse.
  await navigator.storage.persist?.();
  const dir = await packsDir();
  const name = folderName(info);
  const target = await dir.getDirectoryHandle(name, { create: true });
  const total = packSize(info);
  let done = 0;
  try {
    for (const { name: fileName, size } of info.files) {
      const res = await fetch(packUrl(id, fileName));
      if (!res.ok || !res.body) throw new Error(`${fileName} returned ${res.status}`);
      const count = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
        transform(chunk, controller) {
          done += chunk.byteLength;
          onProgress(Math.min(done / total, 1));
          controller.enqueue(chunk);
        },
      });
      const handle = await target.getFileHandle(fileName, { create: true });
      await res.body.pipeThrough(count).pipeTo(await handle.createWritable());
      const written = (await handle.getFile()).size;
      if (written !== size) throw new Error(`${fileName} is incomplete: ${written} of ${size} bytes`);
    }
    const manifest = await (await target.getFileHandle('pack.json', { create: true })).createWritable();
    await manifest.write(JSON.stringify(info));
    await manifest.close();
  } catch (error) {
    await dir.removeEntry(name, { recursive: true }).catch(() => {});
    throw error;
  }
  await removeFolders(id, name);
  opened = undefined;
}

async function removeFolders(id: string, keep?: string) {
  const dir = await packsDir();
  const names: string[] = [];
  for await (const entry of dir.values()) names.push(entry.name);
  for (const name of names) {
    if (name.startsWith(`${id}@`) && name !== keep) await dir.removeEntry(name, { recursive: true });
  }
}

export async function removePack(id: string): Promise<void> {
  await removeFolders(id);
  opened = undefined;
}

/** Reads a tile from the first downloaded pack that has it. */
export async function readPackTile(part: PackPart, z: number, x: number, y: number): Promise<ArrayBuffer | undefined> {
  for (const { archives } of await installed()) {
    const tile = await archives[part].getZxy(z, x, y);
    if (tile) return tile.data;
  }
  return undefined;
}

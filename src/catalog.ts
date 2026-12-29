import { useSyncExternalStore } from 'react';
import type { MapLayer, MapView } from './types';

interface SourceInfo {
  id: string;
  name: string;
  description: string;
  /** Colour that stands for this source in lists. */
  swatch: string;
  /** Whether this source is included in downloaded areas. The provider's terms must allow it. */
  offline: boolean;
}

interface RasterTiles {
  kind: 'raster';
  tiles: string[];
  maxzoom: number;
  attribution: string;
}

export type BaseMap = SourceInfo &
  (RasterTiles | { kind: 'style'; styleUrl: string; attribution?: string } | { kind: 'relief' } | { kind: 'pack' });

export type Overlay = SourceInfo & (RasterTiles | { kind: 'hillshade' } | { kind: 'contours' } | { kind: 'pack-trails' });

const OSM = '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>';
const WAYMARKED = `<a href="https://waymarkedtrails.org">Waymarked Trails</a> (CC BY-SA 3.0), ${OSM}`;

/** Matches the detail stored in offline packs, so relief looks the same with and without a connection. */
export const TERRAIN_MAXZOOM = 13;

export const TERRAIN = {
  tiles: ['terrain://{z}/{x}/{y}'],
  maxzoom: TERRAIN_MAXZOOM,
  attribution:
    '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain Tiles: Mapzen and data providers</a>',
};

export const PACK_ATTRIBUTION = `<a href="https://protomaps.com">Protomaps</a>, ${OSM}`;

/** Built into the app, so they are there without a server. Admins can switch them off or change them. */
export const BASE_MAPS: BaseMap[] = [
  {
    id: 'trail',
    name: 'Trail map',
    description: 'Works offline, only in areas you download',
    swatch: '#8fb996',
    offline: true,
    kind: 'pack',
  },
  {
    id: 'streets',
    name: 'Streets',
    description: 'Vector map with roads, places and labels',
    swatch: '#e9c46a',
    offline: false,
    kind: 'style',
    styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
  },
  {
    id: 'topo',
    name: 'Topographic',
    description: 'Contour lines, paths and terrain',
    swatch: '#b9cf9a',
    offline: false,
    kind: 'raster',
    tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`),
    maxzoom: 17,
    attribution: `${OSM}, SRTM | <a href="https://opentopomap.org">© OpenTopoMap</a> (CC BY-SA)`,
  },
  {
    id: 'bgmountains',
    name: 'BGMountains',
    description: 'Hiking map of the Bulgarian mountains with trail markings',
    swatch: '#cfc7a4',
    // The licence allows it, but it is a small volunteer server: not for bulk downloads.
    offline: false,
    kind: 'raster',
    tiles: ['https://bgmtile.kade.si/{z}/{x}/{y}.png'],
    maxzoom: 19,
    attribution:
      `<a href="https://www.bgmountains.org">© BGMountains project</a> (<a href="https://bgmountains.org/bg/bgm-project/8-bgmountains">licence, non-commercial</a>), ${OSM}`,
  },
  {
    id: 'satellite',
    name: 'Satellite',
    description: 'Cloud-free imagery, about 10 m detail',
    swatch: '#35563f',
    offline: false,
    kind: 'raster',
    // The undated layer is the 2016 edition (CC BY 4.0). Newer years are non-commercial.
    tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'],
    maxzoom: 14,
    attribution:
      '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by <a href="https://eox.at">EOX IT Services GmbH</a> (Contains modified Copernicus Sentinel data 2016 &amp; 2017)',
  },
  {
    id: 'relief',
    name: 'Relief',
    description: 'Elevation colours and shading, no labels',
    swatch: '#c99b66',
    offline: true,
    kind: 'relief',
  },
];

export const OVERLAYS: Overlay[] = [
  {
    id: 'marked-trails',
    name: 'Marked trails',
    description: 'In the colours of their markers, grey if unknown. Only in areas you download',
    swatch: '#e2542f',
    offline: true,
    kind: 'pack-trails',
  },
  {
    id: 'contours',
    name: 'Contour lines',
    description: 'Lines of equal height with elevations, from zoom 11',
    swatch: '#a3703c',
    offline: true,
    kind: 'contours',
  },
  {
    id: 'hiking',
    name: 'Hiking trails',
    description: 'Marked walking routes',
    swatch: '#c8321f',
    offline: false,
    kind: 'raster',
    tiles: ['https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png'],
    maxzoom: 17,
    attribution: WAYMARKED,
  },
  {
    id: 'cycling',
    name: 'Cycling routes',
    description: 'Signed cycle routes',
    swatch: '#2f6fb3',
    offline: false,
    kind: 'raster',
    tiles: ['https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png'],
    maxzoom: 17,
    attribution: WAYMARKED,
  },
  {
    id: 'mtb',
    name: 'Mountain bike routes',
    description: 'Signed MTB routes',
    swatch: '#7a4fa3',
    offline: false,
    kind: 'raster',
    tiles: ['https://tile.waymarkedtrails.org/mtb/{z}/{x}/{y}.png'],
    maxzoom: 17,
    attribution: WAYMARKED,
  },
  {
    id: 'hillshade',
    name: 'Hillshade',
    description: 'Shadows that bring out the terrain',
    swatch: '#7c8783',
    offline: true,
    kind: 'hillshade',
  },
];

/** A source as an admin describes it. See server/src/sources.ts for the rules. */
export interface SourceDetails {
  type: 'raster' | 'style';
  name: string;
  description: string;
  swatch: string;
  credit: string;
  creditUrl: string;
  tiles?: string[];
  maxzoom?: number;
  styleUrl?: string;
}

export type SourceRole = 'base' | 'overlay';

export interface RemoteCatalog {
  sources: { id: string; role: SourceRole; source: SourceDetails }[];
  /** Ids of sources that are switched off. */
  disabled: string[];
}

interface Catalog {
  bases: BaseMap[];
  overlays: Overlay[];
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The credit is shown as HTML on the map, so what an admin typed must not become markup. */
const creditHtml = ({ credit, creditUrl }: SourceDetails) =>
  /^https:\/\//.test(creditUrl) ? `<a href="${escapeHtml(creditUrl)}">${escapeHtml(credit)}</a>` : escapeHtml(credit);

export function fromDetails(id: string, details: SourceDetails): (SourceInfo & RasterTiles) | BaseMap {
  const { type, name, description, swatch } = details;
  const info = { id, name, description, swatch, offline: false };
  return type === 'style'
    ? { ...info, kind: 'style', styleUrl: details.styleUrl ?? '', attribution: creditHtml(details) }
    : { ...info, kind: 'raster', tiles: details.tiles ?? [], maxzoom: details.maxzoom ?? 18, attribution: creditHtml(details) };
}

export function mergeCatalog({ sources, disabled }: RemoteCatalog): Catalog {
  const merge = <T extends SourceInfo>(builtIn: T[], role: SourceRole): T[] => {
    const remote = new Map(sources.filter((s) => s.role === role).map((s) => [s.id, fromDetails(s.id, s.source) as SourceInfo as T]));
    const known = new Set(builtIn.map((b) => b.id));
    return [
      ...builtIn.map((b) => remote.get(b.id) ?? b),
      ...[...remote.values()].filter((r) => !known.has(r.id)),
    ].filter((s) => !disabled.includes(s.id));
  };
  return { bases: merge(BASE_MAPS, 'base'), overlays: merge(OVERLAYS, 'overlay') };
}

const CATALOG_KEY = 'onthemap.catalog.v1';
const listeners = new Set<() => void>();

const isRemoteCatalog = (v: unknown): v is RemoteCatalog => {
  const c = v as RemoteCatalog | null;
  return Array.isArray(c?.sources) && Array.isArray(c.disabled) &&
    c.sources.every((s) => typeof s?.id === 'string' && typeof s.source?.name === 'string');
};

/** The last list from the server, so added sources are still known without a connection. */
function readSaved(): RemoteCatalog {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(CATALOG_KEY) ?? 'null');
    if (isRemoteCatalog(saved)) return saved;
  } catch {
    // Unreadable or no storage: the built-in sources are enough to start with.
  }
  return { sources: [], disabled: [] };
}

let remoteText = '';
let current: Catalog;
function use(remote: RemoteCatalog) {
  remoteText = JSON.stringify(remote);
  current = mergeCatalog(remote);
}
use(readSaved());

export function updateCatalog(remote: unknown) {
  // Maps redraw when the catalog changes, so an identical answer must change nothing.
  if (!isRemoteCatalog(remote) || JSON.stringify(remote) === remoteText) return;
  use(remote);
  try {
    localStorage.setItem(CATALOG_KEY, remoteText);
  } catch (error) {
    console.warn('Could not keep the list of sources', error);
  }
  listeners.forEach((notify) => notify());
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};
export const getCatalog = () => current;
export const useCatalog = () => useSyncExternalStore(subscribe, getCatalog);

export const findBase = (id: string) => current.bases.find((b) => b.id === id);
export const findOverlay = (id: string) => current.overlays.find((o) => o.id === id);

export const DEFAULT_VIEW: MapView = { center: [7.75, 46.02], zoom: 10, bearing: 0, pitch: 0 };

export interface Preset {
  id: string;
  name: string;
  baseId: string;
  layers: MapLayer[];
}

const layer = (sourceId: string, opacity = 1): MapLayer => ({ sourceId, opacity, visible: true });

export const PRESETS: Preset[] = [
  {
    id: 'offline-trails',
    name: 'Offline trail map',
    baseId: 'trail',
    layers: [layer('marked-trails'), layer('contours', 0.6), layer('hillshade', 0.35)],
  },
  { id: 'satellite-trails', name: 'Satellite with trails', baseId: 'satellite', layers: [layer('hiking')] },
  { id: 'relief-hiking', name: 'Relief for hiking', baseId: 'relief', layers: [layer('hiking')] },
  {
    id: 'streets-cycling',
    name: 'Streets for cycling',
    baseId: 'streets',
    layers: [layer('cycling', 0.8), layer('hillshade', 0.3)],
  },
];

export const BLANK_PRESET: Preset = { id: 'blank', name: 'My map', baseId: 'topo', layers: [] };

/** Starting points whose sources are all switched on. */
export const availablePresets = () =>
  PRESETS.filter((p) => findBase(p.baseId) && p.layers.every((l) => findOverlay(l.sourceId)));

export const blankPreset = (): Preset => ({
  ...BLANK_PRESET,
  baseId: findBase(BLANK_PRESET.baseId)?.id ?? current.bases[0]?.id ?? BLANK_PRESET.baseId,
});

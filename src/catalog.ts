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
  (RasterTiles | { kind: 'style'; styleUrl: string } | { kind: 'relief' } | { kind: 'pack' });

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
    description: 'Works offline, only in areas you download',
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

export const findBase = (id: string) => BASE_MAPS.find((b) => b.id === id);
export const findOverlay = (id: string) => OVERLAYS.find((o) => o.id === id);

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

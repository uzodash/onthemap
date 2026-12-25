import type { MapLayer, MapView } from './types';

interface SourceInfo {
  id: string;
  name: string;
  description: string;
  /** Colour that stands for this source in lists. */
  swatch: string;
  /** Whether the provider's terms allow downloading areas for offline use. */
  offlineAllowed: boolean;
}

interface RasterTiles {
  kind: 'raster';
  tiles: string[];
  maxzoom: number;
  attribution: string;
}

export type BaseMap = SourceInfo &
  (RasterTiles | { kind: 'style'; styleUrl: string } | { kind: 'relief' });

export type Overlay = SourceInfo & (RasterTiles | { kind: 'hillshade' });

const OSM = '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>';
const WAYMARKED = `<a href="https://waymarkedtrails.org">Waymarked Trails</a> (CC BY-SA 3.0), ${OSM}`;

export const TERRAIN = {
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  maxzoom: 15,
  attribution:
    '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain Tiles: Mapzen and data providers</a>',
};

export const BASE_MAPS: BaseMap[] = [
  {
    id: 'streets',
    name: 'Streets',
    description: 'Vector map with roads, places and labels',
    swatch: '#e9c46a',
    offlineAllowed: false,
    kind: 'style',
    styleUrl: 'https://tiles.openfreemap.org/styles/liberty',
  },
  {
    id: 'topo',
    name: 'Topographic',
    description: 'Contour lines, paths and terrain',
    swatch: '#b9cf9a',
    offlineAllowed: false,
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
    offlineAllowed: false,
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
    offlineAllowed: true,
    kind: 'relief',
  },
];

export const OVERLAYS: Overlay[] = [
  {
    id: 'hiking',
    name: 'Hiking trails',
    description: 'Marked walking routes',
    swatch: '#c8321f',
    offlineAllowed: false,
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
    offlineAllowed: false,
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
    offlineAllowed: false,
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
    offlineAllowed: true,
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

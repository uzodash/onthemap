/** west, south, east, north */
export type Box = [number, number, number, number];

export interface Area {
  id: string;
  name: string;
  bbox: Box;
}

/** What the app needs to know to download an area. */
export interface Pack extends Area {
  version: string;
  files: { name: string; size: number }[];
}

export interface Tile {
  z: number;
  x: number;
  y: number;
}

export const TERRAIN_MAXZOOM = 13;

const lonToX = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z);
const latToY = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** z);
};

export const countTiles = ([west, south, east, north]: Box, z: number) =>
  (lonToX(east, z) - lonToX(west, z) + 1) * (latToY(south, z) - latToY(north, z) + 1);

export function tilesInBox([west, south, east, north]: Box, minzoom: number, maxzoom: number): Tile[] {
  const tiles: Tile[] = [];
  for (let z = minzoom; z <= maxzoom; z++) {
    for (let x = lonToX(west, z); x <= lonToX(east, z); x++) {
      for (let y = latToY(north, z); y <= latToY(south, z); y++) tiles.push({ z, x, y });
    }
  }
  return tiles;
}

/** From most to least important, so a shared path takes the look of its main route. */
const NETWORKS = ['iwn', 'nwn', 'rwn', 'lwn'];
const rank = (network = '') => (NETWORKS.includes(network) ? NETWORKS.indexOf(network) : NETWORKS.length);

interface Route {
  type: string;
  tags?: { network?: string; name?: string; ref?: string; 'osmc:symbol'?: string };
  members?: { type: string; ref: number; geometry?: ({ lon: number; lat: number } | null)[] }[];
}

type Member = NonNullable<Route['members']>[number];

const COLOURS = ['red', 'blue', 'green', 'yellow', 'brown', 'orange', 'purple', 'black'];

/** The colour painted along the trail, from "way colour:background:foreground", such as red:white:red_bar. */
export function markerColour(symbol = '') {
  const [way, , ...painted] = symbol.toLowerCase().split(':').map((part) => part.trim().split('_')[0]);
  // Black is mostly a figure on a coloured sign, so the colour of the way says more.
  return [...painted.filter((c) => c !== 'black'), way].find((c) => COLOURS.includes(c));
}

/** Turns Overpass route relations into one line per path, naming every route that uses it. */
export function routesToGeoJson({ elements }: { elements: Route[] }) {
  const ways = new Map<number, { names: Set<string>; colours: Set<string>; network: string; geometry: NonNullable<Member['geometry']> }>();
  const routes = elements.filter((e) => e.type === 'relation')
    .sort((a, b) => rank(a.tags?.network) - rank(b.tags?.network));
  for (const { tags = {}, members = [] } of routes) {
    for (const member of members) {
      if (member.type !== 'way' || !member.geometry) continue;
      let way = ways.get(member.ref);
      if (!way) ways.set(member.ref, (way = { names: new Set(), colours: new Set(), network: tags.network ?? 'lwn', geometry: member.geometry }));
      const name = tags.name ?? tags.ref;
      if (name) way.names.add(name);
      const colour = markerColour(tags['osmc:symbol']);
      if (colour) way.colours.add(colour);
    }
  }

  type Properties = { network: string; name?: string; colour?: string; colour2?: string };
  const features: {
    type: 'Feature';
    properties: Properties;
    geometry: { type: 'MultiLineString'; coordinates: number[][][] };
  }[] = [];
  for (const { names, colours, network, geometry } of ways.values()) {
    // Overpass writes null for points outside the box, so a path can be cut into pieces.
    const lines: number[][][] = [[]];
    for (const point of geometry) {
      if (point) lines.at(-1)!.push([point.lon, point.lat]);
      else if (lines.at(-1)!.length) lines.push([]);
    }
    const coordinates = lines.filter((l) => l.length > 1);
    if (coordinates.length === 0) continue;
    const properties: Properties = { network };
    if (names.size) properties.name = [...names].join(' / ');
    // Paths shared by routes with different markers show the two main ones.
    const [colour, colour2] = colours;
    if (colour) properties.colour = colour;
    if (colour2) properties.colour2 = colour2;
    features.push({ type: 'Feature', properties, geometry: { type: 'MultiLineString', coordinates } });
  }
  return { type: 'FeatureCollection' as const, features };
}

/** Checks and rounds an area someone chose. */
export function readBox(numbers: number[]): Box | undefined {
  const box = numbers.map((n) => Math.round(n * 1e5) / 1e5) as Box;
  const [west, south, east, north] = box;
  return west >= -180 && west < east && east <= 180 && south >= -85 && south < north && north <= 85 ? box : undefined;
}

import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { climb, lengthOf, type RouteData, type RoutePoint } from './gpx';

/** What one tap added. */
export interface Piece {
  /** From just after the end of the previous piece to where this one ends. The first piece is only the start. */
  line: RoutePoint[];
  /** Straight for now, until the server has found a path. */
  pending?: boolean;
  /** Partly on an alpine trail, T4 or harder. */
  hard?: boolean;
}

const KEY = 'onthemap.drawing.v1';

const isPoint = (p: unknown): p is RoutePoint => Array.isArray(p) && (p.length === 2 || p.length === 3) && p.every(Number.isFinite);

/** Kept until it is saved, so going back by accident loses nothing. */
export function loadDrawing(): Piece[] {
  try {
    const pieces: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(pieces)) return [];
    // Until routes could follow paths, each piece was stored as only its point.
    return pieces.map((p): Piece => (isPoint(p) ? { line: [p] } : p))
      .filter((p) => Array.isArray(p?.line) && p.line.length > 0 && p.line.every(isPoint));
  } catch {
    return [];
  }
}

export function keepDrawing(pieces: Piece[]) {
  if (pieces.length > 0) localStorage.setItem(KEY, JSON.stringify(pieces));
  else localStorage.removeItem(KEY);
}

export const endOf = (piece: Piece): RoutePoint => piece.line.at(-1)!;

export function drawnRoute(name: string, pieces: Piece[]): RouteData {
  const line = pieces.flatMap((p) => p.line);
  // Straight pieces have no heights. A climb without them would be too low.
  const ascent = line.every((p) => p.length === 3) ? climb(line) : undefined;
  return {
    name, lines: [line], waypoints: [], distance: Math.round(lengthOf([line])),
    ...(ascent !== undefined && { ascent: Math.round(ascent) }),
  };
}

export type FollowPath = (from: RoutePoint, to: RoutePoint) => Promise<{ line: RoutePoint[] | null; hard?: boolean }>;

/**
 * Replaces straight pieces with paths, one after another, because each path starts where the last one ended.
 * Pieces can be added and undone meanwhile. Resolves to how many pieces had no path to follow.
 */
export async function followPaths(read: () => Piece[], change: (next: Piece[]) => void, follow: FollowPath): Promise<number> {
  let straight = 0;
  for (;;) {
    const before = read();
    const piece = before.find((p) => p.pending);
    if (!piece) return straight;
    const at = before.indexOf(piece);
    const settle = (next: Piece) => {
      const now = read();
      // Not there any more if it was undone while waiting.
      const index = now.indexOf(piece);
      if (index >= 0) change(now.map((p, i) => (i === index ? next : p)));
      return index >= 0;
    };
    if (at === 0) {
      settle({ line: piece.line });
      continue;
    }
    let found;
    try {
      found = await follow(endOf(before[at - 1]), endOf(piece));
    } catch (error) {
      // The rest would most likely fail too, each after a long wait.
      change(read().map((p) => (p.pending ? { line: p.line } : p)));
      throw error;
    }
    const { line, hard } = found;
    if (!line) {
      if (settle({ line: piece.line })) straight += 1;
    } else if (settle({ line, ...(hard && { hard }) }) && at === 1) {
      // The start moves onto the path. It is already the first point of the line.
      change([{ line: [line[0]] }, { line: line.slice(1), ...(hard && { hard }) }, ...read().slice(2)]);
    }
  }
}

const ID = 'drawing';

/** Draws the points on the map, now and whenever another base map has loaded. */
export function showDrawing(map: MapLibreMap, pieces: () => Piece[]) {
  let drawn: Piece[] | undefined;
  const draw = () => {
    const source = map.getSource<GeoJSONSource>(ID);
    const now = pieces();
    if (source && drawn === now) return;
    const at = (coordinates: RoutePoint, kind: string) =>
      ({ type: 'Feature', properties: { kind }, geometry: { type: 'Point', coordinates } }) as const;
    const data = {
      type: 'FeatureCollection' as const,
      features: [
        ...(now.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: now.flatMap((p) => p.line) } } as const] : []),
        ...now.map((p, i) => at(endOf(p), i === 0 ? 'start' : i === now.length - 1 ? 'end' : 'middle')),
      ],
    };
    if (source) {
      source.setData(data);
    } else {
      // Not ready while a base map loads. The map calls again when it is.
      if (!map.style?._loaded) return;
      map.addSource(ID, { type: 'geojson', data });
      const layout = { 'line-join': 'round', 'line-cap': 'round' } as const;
      map.addLayer({ id: `${ID}-casing`, type: 'line', source: ID, layout, paint: { 'line-color': '#ffffff', 'line-width': 8 } });
      map.addLayer({ id: ID, type: 'line', source: ID, layout, paint: { 'line-color': '#6a1fc2', 'line-width': 4.5 } });
      map.addLayer({
        id: `${ID}-points`, type: 'circle', source: ID, filter: ['has', 'kind'],
        paint: {
          'circle-radius': ['match', ['get', 'kind'], 'middle', 4, 7],
          'circle-color': ['match', ['get', 'kind'], 'start', '#1f8a4c', 'end', '#1b2a24', '#6a1fc2'],
          'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2,
        },
      });
    }
    drawn = now;
  };
  map.on('styledata', draw);
  return draw;
}

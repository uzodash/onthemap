import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { lengthOf, type RouteData, type RoutePoint } from './gpx';

export type DrawnPoint = [number, number];

const KEY = 'onthemap.drawing.v1';

/** Kept until it is saved, so going back by accident loses nothing. */
export function loadDrawing(): DrawnPoint[] {
  try {
    const points: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(points)
      ? points.filter((p): p is DrawnPoint => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) : [];
  } catch {
    return [];
  }
}

export function keepDrawing(points: DrawnPoint[]) {
  if (points.length > 0) localStorage.setItem(KEY, JSON.stringify(points));
  else localStorage.removeItem(KEY);
}

export const drawnRoute = (name: string, points: RoutePoint[]): RouteData =>
  ({ name, lines: [points], waypoints: [], distance: Math.round(lengthOf([points])) });

const ID = 'drawing';

/** Draws the points on the map, now and whenever another base map has loaded. */
export function showDrawing(map: MapLibreMap, points: () => DrawnPoint[]) {
  let drawn: DrawnPoint[] | undefined;
  const draw = () => {
    const source = map.getSource<GeoJSONSource>(ID);
    const now = points();
    if (source && drawn === now) return;
    const at = (coordinates: DrawnPoint, kind: string) =>
      ({ type: 'Feature', properties: { kind }, geometry: { type: 'Point', coordinates } }) as const;
    const data = {
      type: 'FeatureCollection' as const,
      features: [
        ...(now.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: now } } as const] : []),
        ...now.map((p, i) => at(p, i === 0 ? 'start' : i === now.length - 1 ? 'end' : 'middle')),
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

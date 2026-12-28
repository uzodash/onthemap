import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import { getRecording, subscribeRecording } from './recorder';

const ID = 'live-track';

/** Draws the running recording. It stays out of the map style, which is rebuilt when layers change. */
export function showLiveTrack(map: MapLibreMap): () => void {
  let drawn: unknown;
  const draw = () => {
    const { lines } = getRecording();
    const source = map.getSource<GeoJSONSource>(ID);
    if (source && drawn === lines) return;
    if (!source && lines.length === 0) return;
    const data = {
      type: 'Feature', properties: { name: 'Your recording' },
      geometry: { type: 'MultiLineString', coordinates: lines.filter((l) => l.length > 1) },
    } as const;
    if (source) {
      source.setData(data);
    } else {
      // Not ready while a base map loads. The map calls again when it is.
      if (!map.style?._loaded) return;
      map.addSource(ID, { type: 'geojson', data });
      const layout = { 'line-join': 'round', 'line-cap': 'round' } as const;
      map.addLayer({ id: `${ID}-casing`, type: 'line', source: ID, layout, paint: { 'line-color': '#ffffff', 'line-width': 8 } });
      map.addLayer({ id: ID, type: 'line', source: ID, layout, paint: { 'line-color': '#1565d8', 'line-width': 4.5 } });
    }
    drawn = lines;
  };
  map.on('styledata', draw);
  const stop = subscribeRecording(draw);
  return () => {
    stop();
    map.off('styledata', draw);
  };
}

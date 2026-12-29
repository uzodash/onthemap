import type { Map as MapLibreMap } from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { DEFAULT_VIEW, PRESETS, blankPreset, useCatalog } from './catalog';
import { viewOf } from './coverage';
import { drawnRoute, keepDrawing, loadDrawing, showDrawing, type DrawnPoint } from './draw';
import { MapCanvas } from './MapCanvas';
import { listPacks } from './packs';
import { addRoute } from './routes';
import { listMaps } from './storage';
import type { MapLayer, MapView } from './types';

const BASE_KEY = 'onthemap.drawingBase.v1';
const HIKING: MapLayer[] = [{ sourceId: 'hiking', opacity: 1, visible: true }];
const NONE: MapLayer[] = [];

/** Trails to follow, on maps that don't already show them. */
const layersFor = (baseId: string) =>
  baseId === 'trail' ? PRESETS.find((p) => p.baseId === 'trail')?.layers ?? NONE : baseId === 'bgmountains' ? NONE : HIKING;

export function DrawPage() {
  const [view, setView] = useState<MapView>();
  useEffect(() => {
    const drawing = loadDrawing();
    const saved = listMaps()[0]?.view;
    if (drawing.length > 0) setView({ ...DEFAULT_VIEW, center: drawing.at(-1)!, zoom: 14 });
    else if (saved) setView({ ...saved, bearing: 0, pitch: 0 });
    else {
      void listPacks().then((packs) => {
        const newest = packs.sort((a, b) => b.version.localeCompare(a.version))[0];
        setView(newest ? viewOf(newest.bbox, innerWidth, innerHeight / 2) : DEFAULT_VIEW);
      });
    }
  }, []);
  return view ? <Draw view={view} /> : null;
}

function Draw({ view }: { view: MapView }) {
  const { bases } = useCatalog();
  const [baseId, setBaseId] = useState(() => {
    const last = localStorage.getItem(BASE_KEY);
    return bases.find((b) => b.id === last)?.id ?? blankPreset().baseId;
  });
  const [points, setPoints] = useState(loadDrawing);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const current = useRef(points);
  const redraw = useRef<() => void>(undefined);

  const change = useCallback((next: DrawnPoint[]) => {
    current.current = next;
    setPoints(next);
    keepDrawing(next);
    redraw.current?.();
  }, []);

  const onMap = useCallback((map: MapLibreMap) => {
    // Two quick taps are two points.
    map.doubleClickZoom.disable();
    map.getCanvas().style.cursor = 'crosshair';
    redraw.current = showDrawing(map, () => current.current);
    map.on('click', ({ lngLat }) => {
      const { lng, lat } = lngLat.wrap();
      change([...current.current, [Number(lng.toFixed(6)), Number(lat.toFixed(6))]]);
    });
    return () => { redraw.current = undefined; };
  }, [change]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name')).trim();
    if (!name || points.length < 2) return;
    setBusy(true);
    try {
      await addRoute(drawnRoute(name, points));
      keepDrawing([]);
      location.hash = '#/routes';
    } catch (error) {
      console.error(error);
      setMessage('The route could not be stored on this device. Check the free space.');
      setBusy(false);
    }
  };

  const { distance } = drawnRoute('', points);
  return (
    <main className="area">
      <div className="area-map">
        <MapCanvas baseId={baseId} layers={layersFor(baseId)} initialView={view} fieldControls onMap={onMap} />
      </div>
      <form className="area-form" onSubmit={save}>
        <div className="use-title">
          <a href="#/routes">Back</a>
          <h1>Draw a route</h1>
        </div>
        <p role="status">
          {points.length === 0 ? 'Tap the map where your route starts.'
            : points.length === 1 ? 'Tap along the path. Each tap adds a straight piece.'
              : `${distance < 1000 ? `${distance} m` : `${(distance / 1000).toFixed(1)} km`}. Tap to go on.`}
        </p>
        <div className="actions">
          <select
            aria-label="Map" value={baseId}
            onChange={(e) => { setBaseId(e.target.value); localStorage.setItem(BASE_KEY, e.target.value); }}
          >
            {bases.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <button type="button" disabled={points.length === 0} onClick={() => change(points.slice(0, -1))}>Undo</button>
          <button
            type="button" disabled={points.length === 0}
            onClick={() => { if (points.length < 3 || confirm('Remove all points and start again?')) change([]); }}
          >
            Clear
          </button>
        </div>
        <div className="inline-form">
          <label className="field">Name<input name="name" required maxLength={80} placeholder="For example, Sea Garden loop" /></label>
          <button className="primary" disabled={busy || points.length < 2}>Save route</button>
        </div>
        {message && <p role="alert">{message}</p>}
      </form>
    </main>
  );
}

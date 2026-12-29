import type { Map as MapLibreMap } from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ApiError, call, explain, getAccount, serverInfo, subscribeAccount } from './api';
import { DEFAULT_VIEW, PRESETS, blankPreset, useCatalog } from './catalog';
import { viewOf } from './coverage';
import { drawnRoute, endOf, followPaths, keepDrawing, loadDrawing, showDrawing, type FollowPath, type Piece } from './draw';
import { MapCanvas } from './MapCanvas';
import { listPacks } from './packs';
import { addRoute, describeRoute } from './routes';
import { listMaps } from './storage';
import type { MapLayer, MapView } from './types';

const BASE_KEY = 'onthemap.drawingBase.v1';
const HIKING: MapLayer[] = [{ sourceId: 'hiking', opacity: 1, visible: true }];
const NONE: MapLayer[] = [];

const askServer: FollowPath = (from, to) =>
  call('path', 'POST', { from: from.slice(0, 2), to: to.slice(0, 2) }, 10_000);

/** Trails to follow, on maps that don't already show them. */
const layersFor = (baseId: string) =>
  baseId === 'trail' ? PRESETS.find((p) => p.baseId === 'trail')?.layers ?? NONE : baseId === 'bgmountains' ? NONE : HIKING;

export function DrawPage() {
  const [view, setView] = useState<MapView>();
  useEffect(() => {
    const drawing = loadDrawing();
    const saved = listMaps()[0]?.view;
    if (drawing.length > 0) {
      const [lon, lat] = endOf(drawing.at(-1)!);
      setView({ ...DEFAULT_VIEW, center: [lon, lat], zoom: 14 });
    }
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
  const account = useSyncExternalStore(subscribeAccount, getAccount);
  const signedIn = !!account && !account.expired;
  const [offersPaths, setOffersPaths] = useState(false);
  const [wantsPaths, setWantsPaths] = useState(true);
  const [pieces, setPieces] = useState(loadDrawing);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const current = useRef(pieces);
  const following = useRef(false);
  const running = useRef(false);
  following.current = offersPaths && signedIn && wantsPaths;
  const redraw = useRef<() => void>(undefined);

  const change = useCallback((next: Piece[]) => {
    current.current = next;
    setPieces(next);
    keepDrawing(next);
    redraw.current?.();
  }, []);

  const findPaths = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      const straight = await followPaths(() => current.current, change, askServer);
      if (straight > 0) setMessage('There is no known path there, so that piece is straight.');
    } catch (error) {
      console.warn(error);
      setMessage(`${error instanceof ApiError && error.status >= 500 ? 'Paths can\'t be followed right now.' : explain(error)} The last piece is straight.`);
    } finally {
      running.current = false;
    }
  }, [change]);

  useEffect(() => {
    serverInfo().then((info) => setOffersPaths(!!info?.paths), () => { /* Straight pieces work without a server. */ });
    // Left over from when the page was last closed.
    void findPaths();
  }, [findPaths]);

  const onMap = useCallback((map: MapLibreMap) => {
    // Two quick taps are two points.
    map.doubleClickZoom.disable();
    map.getCanvas().style.cursor = 'crosshair';
    redraw.current = showDrawing(map, () => current.current);
    map.on('click', ({ lngLat }) => {
      const { lng, lat } = lngLat.wrap();
      const pending = following.current && current.current.length > 0;
      setMessage('');
      change([...current.current, { line: [[Number(lng.toFixed(6)), Number(lat.toFixed(6))]], ...(pending && { pending }) }]);
      if (pending) void findPaths();
    });
    return () => { redraw.current = undefined; };
  }, [change, findPaths]);

  const waiting = pieces.some((p) => p.pending);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name')).trim();
    if (!name || pieces.length < 2 || waiting) return;
    setBusy(true);
    try {
      await addRoute(drawnRoute(name, pieces));
      keepDrawing([]);
      location.hash = '#/routes';
    } catch (error) {
      console.error(error);
      setMessage('The route could not be stored on this device. Check the free space.');
      setBusy(false);
    }
  };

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
          {pieces.length === 0 ? 'Tap the map where your route starts.'
            : waiting ? 'Finding the path…'
              : pieces.length === 1
                ? following.current ? 'Tap where you want to go. The route follows the paths.' : 'Tap along the path. Each tap adds a straight piece.'
                : `${describeRoute(drawnRoute('', pieces))}. Tap to go on.`}
        </p>
        {pieces.some((p) => p.hard) && (
          <p className="warning">Part of this route is a difficult alpine trail (T4 or harder). Check it before you go.</p>
        )}
        {offersPaths && (signedIn ? (
          <label className="choice">
            <input type="checkbox" checked={wantsPaths} onChange={(e) => setWantsPaths(e.target.checked)} />
            Follow paths
          </label>
        ) : <p className="muted"><a href="#/account">Sign in</a> to make the route follow paths.</p>)}
        <div className="actions">
          <select
            aria-label="Map" value={baseId}
            onChange={(e) => { setBaseId(e.target.value); localStorage.setItem(BASE_KEY, e.target.value); }}
          >
            {bases.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <button type="button" disabled={pieces.length === 0} onClick={() => { setMessage(''); change(pieces.slice(0, -1)); }}>Undo</button>
          <button
            type="button" disabled={pieces.length === 0}
            onClick={() => { if (pieces.length < 3 || confirm('Remove all points and start again?')) change([]); }}
          >
            Clear
          </button>
        </div>
        <div className="inline-form">
          <label className="field">Name<input name="name" required maxLength={80} placeholder="For example, Sea Garden loop" /></label>
          <button className="primary" disabled={busy || waiting || pieces.length < 2}>Save route</button>
        </div>
        {message && <p role="alert">{message}</p>}
      </form>
    </main>
  );
}

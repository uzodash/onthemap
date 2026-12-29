import type { Map as MapLibreMap } from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { call, explain, getAccount, serverInfo, subscribeAccount } from './api';
import { DEFAULT_VIEW, blankPreset } from './catalog';
import { countTiles, estimateMegabytes, type Box } from './coverage';
import { MapCanvas } from './MapCanvas';
import { listMaps } from './storage';
import { describeSent, isArea, useWatch } from './watch';

const NO_LAYERS: never[] = [];

/** Lets someone move the map under a fixed frame, which works better on a phone than drawing a rectangle. */
export function AreaPage() {
  const account = useSyncExternalStore(subscribeAccount, getAccount);
  const [maxTiles, setMaxTiles] = useState<number>();
  const [box, setBox] = useState<Box>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const frame = useRef<HTMLDivElement>(null);
  const [view] = useState(() => ({ ...(listMaps()[0]?.view ?? DEFAULT_VIEW), bearing: 0, pitch: 0 }));
  const [baseId] = useState(() => blankPreset().baseId);
  const signedIn = account && !account.expired;
  const [offersWatch, setOffersWatch] = useState(false);
  const { state: watch, refresh: refreshWatch } = useWatch(!!signedIn && offersWatch);

  useEffect(() => {
    serverInfo().then((info) => {
      setOffersWatch(!!info?.watch);
      if (info?.areas) setMaxTiles(info.areas.maxTiles);
      else setMessage('This server does not offer your own areas.');
    }, (error) => setMessage(explain(error)));
  }, []);

  const onMap = useCallback((map: MapLibreMap) => {
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    map.setMaxPitch(0);
    const read = () => {
      if (!frame.current) return;
      const outer = map.getContainer().getBoundingClientRect();
      const { left, right, top, bottom } = frame.current.getBoundingClientRect();
      const corners = [[left, top], [right, top], [left, bottom], [right, bottom]]
        .map(([x, y]) => map.unproject([x - outer.left, y - outer.top]));
      const center = map.getCenter();
      // Past the date line the map counts on, for example to 190 degrees.
      const shift = center.lng - center.wrap().lng;
      const [lons, lats] = [corners.map((c) => c.lng - shift), corners.map((c) => c.lat)];
      setBox([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)]);
    };
    map.on('move', read);
    map.on('resize', read);
    read();
  }, []);

  const [west, south, east, north] = box ?? [0, 0, 0, 0];
  const onMapEdge = west < -180 || east > 180 || south < -85 || north > 85;
  const tooBig = !!box && !!maxTiles && (onMapEdge || countTiles(box) > maxTiles);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name')).trim();
    const forWatch = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'watch';
    if (!box || !name) return;
    setBusy(true);
    setMessage('');
    try {
      if (forWatch) {
        await call('watches/send', 'POST', { name, bbox: box });
        await refreshWatch();
        setBusy(false);
        return;
      }
      await call('areas', 'POST', { name, bbox: box });
      location.hash = '#/offline';
    } catch (error) {
      setMessage(explain(error));
      setBusy(false);
    }
  };

  return (
    <main className="area">
      <div className="area-map">
        <MapCanvas baseId={baseId} layers={NO_LAYERS} initialView={view} onMap={onMap} />
        <div ref={frame} className={tooBig ? 'area-frame too-big' : 'area-frame'} aria-hidden="true" />
      </div>
      <form className="area-form" onSubmit={submit}>
        <div className="use-title">
          <a href="#/offline">Back</a>
          <h1>Choose an offline area</h1>
        </div>
        <p role="status">
          {!box || !maxTiles ? 'Move the map until your area fills the frame.'
            : tooBig ? 'This area is too big. Zoom in.'
              : `About ${Math.round(estimateMegabytes(box))} MB. Move the map until your area fills the frame.`}
        </p>
        {signedIn ? (
          <div className="inline-form">
            <label className="field">Name<input name="name" required maxLength={80} placeholder="For example, Stara Planina" /></label>
            <button className="primary" disabled={busy || !box || !maxTiles || tooBig}>Prepare area</button>
            {watch && watch.watches.length > 0 && (
              <button value="watch" disabled={busy || !box || !maxTiles || tooBig}>Send to watch</button>
            )}
          </div>
        ) : <p><a href="#/account">Sign in</a> to prepare an area.</p>}
        {watch?.sent && isArea(watch.sent) && describeSent(watch.sent) && (
          <p role="status">{watch.sent.name}: {describeSent(watch.sent)}</p>
        )}
        {watch?.watches.length === 0 && <p className="muted">Have a Wear OS watch? <a href="#/account/watch">Connect it</a> to send areas there.</p>}
        {message && <p role="alert">{message}</p>}
      </form>
    </main>
  );
}

import { useEffect, useState, useSyncExternalStore } from 'react';
import { SERVER, call, explain, getAccount, serverInfo, subscribeAccount, type ServerInfo } from './api';
import { BLANK_PRESET, availablePresets, blankPreset, findBase, findOverlay, useCatalog } from './catalog';
import { ImportRoutes } from './ImportRoutes';
import { Offline } from './Offline';
import { RecordBar } from './RecordBar';
import { exportRoute } from './recorder';
import { deleteRoute, describeRoute, useRoutes, type Route } from './routes';
import { deleteMap, listMaps, onMapsChange } from './storage';
import { getSyncState, setShare, subscribeSync, syncNow } from './sync';
import { describeSent, isArea, sendToWatch, useWatch } from './watch';
import type { MapRecipe } from './types';

type Recipe = Pick<MapRecipe, 'baseId' | 'layers'>;

/** The map drawn as its stack of sources, top layer first. */
function Stack({ baseId, layers }: Recipe) {
  const sheets = [...layers.map((l) => findOverlay(l.sourceId)), findBase(baseId)];
  return (
    <span className="stack" aria-hidden="true">
      {sheets.map((s, i) => <span key={i} style={{ background: s?.swatch ?? '#c5ccc8' }} />)}
    </span>
  );
}

const describe = ({ baseId, layers }: Recipe) =>
  [findBase(baseId)?.name ?? 'Unavailable base map',
    ...layers.map((l) => findOverlay(l.sourceId)?.name ?? 'Unavailable layer')].join(' + ');

function ShareLink({ name, token, onStop }: { name: string; token: string; onStop: () => void }) {
  const [copied, setCopied] = useState(false);
  const url = `${SERVER}/#/shared/${token}`;
  const copy = () => navigator.clipboard.writeText(url).then(() => setCopied(true), (error) => console.warn(error));
  return (
    <div className="share">
      <label className="muted" htmlFor={`share-${token}`}>Anyone with this link can see the map</label>
      <div className="actions">
        <input id={`share-${token}`} readOnly value={url} onFocus={(e) => e.target.select()} />
        <button onClick={copy} aria-label={`Copy link to ${name}`}>{copied ? 'Copied' : 'Copy'}</button>
        <button onClick={onStop} aria-label={`Stop sharing ${name}`}>Stop sharing</button>
      </div>
    </div>
  );
}

export function Home() {
  const [maps, setMaps] = useState(() => listMaps());
  const account = useSyncExternalStore(subscribeAccount, getAccount);
  useCatalog();
  const routes = useRoutes();
  const { status, shares, unsynced } = useSyncExternalStore(subscribeSync, getSyncState);
  const [info, setInfo] = useState<ServerInfo>();
  const [message, setMessage] = useState('');
  const signedIn = account && !account.expired;
  const { state: watch, refresh: refreshWatch } = useWatch(!!signedIn && !!info?.watch);
  const [sending, setSending] = useState(false);

  useEffect(() => onMapsChange(() => setMaps(listMaps())), []);
  useEffect(() => {
    if (SERVER) serverInfo().then((info) => setInfo(info), (error) => console.warn('No server', error));
  }, []);

  useEffect(() => {
    if (location.hash === '#/routes') document.getElementById('routes-title')?.scrollIntoView();
  }, []);

  const names = new Map(maps.map((m) => [m.id, m.name]));

  const remove = (map: MapRecipe) => {
    if (!confirm(`Delete "${map.name}"? This can't be undone.`)) return;
    deleteMap(map.id);
  };

  const askDeleteRoute = async (route: Route) => {
    if (!confirm(`Delete the route "${route.name}"${signedIn ? ' from all your devices' : ''}? This can't be undone.`)) return;
    setMessage('');
    await deleteRoute(route.id).catch((error) => {
      console.error(error);
      setMessage(`Could not delete ${route.name}.`);
    });
  };

  const saveFile = (route: Route) => {
    setMessage('');
    exportRoute(route).catch((error) => {
      console.error(error);
      setMessage(`Could not export ${route.name}.`);
    });
  };

  const send = async (route: Route) => {
    setMessage('');
    setSending(true);
    try {
      await sendToWatch(route.id);
    } catch (error) {
      setMessage(`Could not send ${route.name} to your watch. ${explain(error)}`);
    }
    await refreshWatch();
    setSending(false);
  };

  const share = async (map: MapRecipe) => {
    setMessage('');
    try {
      // The server can only share what it has.
      if (!(await syncNow())) throw new Error('Not synced');
      const { token } = await call<{ token: string }>(`maps/${map.id}/share`, 'POST');
      setShare(map.id, token);
    } catch (error) {
      setMessage(`Could not share ${map.name}. ${explain(error)}`);
    }
  };

  const stopSharing = async (map: MapRecipe) => {
    setMessage('');
    try {
      await call(`maps/${map.id}/share`, 'DELETE');
      setShare(map.id);
    } catch (error) {
      setMessage(`${map.name} is still shared. ${explain(error)}`);
    }
  };

  return (
    <main className="home">
      <header>
        <h1>onthemap</h1>
        <p>Pick a base map, add layers, and save a variant for each trip or task.</p>
        {(account || info) && (
          <p>
            <a href="#/account">{signedIn ? account.name : account ? 'Sign in again to sync' : 'Sign in to sync and share'}</a>
            {signedIn && (
              <span className="muted">
                {status === 'syncing' ? ' Syncing' : status === 'failed' ? ' Not synced, will try again' : ' Synced'}
              </span>
            )}
            {signedIn && account.admin && <> · <a href="#/admin">Admin</a></>}
          </p>
        )}
      </header>

      <section aria-labelledby="maps-title">
        <h2 id="maps-title">Your maps</h2>
        {maps.length === 0 && <p className="muted">Nothing saved yet. Start from one of the maps below.</p>}
        <ul className="map-list">
          {maps.map((map) => (
            <li key={map.id}>
              <Stack {...map} />
              <div className="map-text">
                <a className="map-name" href={`#/map/${map.id}`}>{map.name}</a>
                <span className="muted">{describe(map)}</span>
                {map.parentId && names.has(map.parentId) && (
                  <span className="muted">Variant of {names.get(map.parentId)}</span>
                )}
              </div>
              <div className="actions">
                <a className="button" href={`#/map/${map.id}/edit`} aria-label={`Customize ${map.name}`}>Customize</a>
                {signedIn && !shares[map.id] && (
                  <button onClick={() => share(map)} aria-label={`Share ${map.name}`}>Share</button>
                )}
                <button onClick={() => remove(map)} aria-label={`Delete ${map.name}`}>Delete</button>
              </div>
              {shares[map.id] && <ShareLink name={map.name} token={shares[map.id]} onStop={() => stopSharing(map)} />}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="routes-title">
        <h2 id="routes-title">Your routes</h2>
        <RecordBar activeOnly />
        <p className="muted">
          Draw a route or import a GPX file, and follow it on any of your maps. They work without a
          connection{signedIn ? ' and sync to your other devices.' : '.'}
          {routes.length > 0 && maps.length === 0 && ' Save a map to see them on it.'}
        </p>
        <ul className="map-list">
          {routes.map((route) => (
            <li key={route.id}>
              <div className="map-text">
                {/* Opens on the map changed last, which is the first in the list. */}
                {maps[0]
                  ? <a className="map-name" href={`#/map/${maps[0].id}/route/${route.id}`}>{route.name}</a>
                  : <span className="map-name-plain">{route.name}</span>}
                <span className="muted">{describeRoute(route)}</span>
                {watch?.sent?.routeId === route.id && describeSent(watch.sent) && (
                  <span className="muted" role="status">{describeSent(watch.sent)}</span>
                )}
                {signedIn && unsynced[route.id] && <span className="muted">Only on this device: {unsynced[route.id]}.</span>}
              </div>
              <div className="actions">
                {watch && watch.watches.length > 0 && !unsynced[route.id] && (
                  <button onClick={() => send(route)} disabled={sending} aria-label={`Send ${route.name} to watch`}>Send to watch</button>
                )}
                <button onClick={() => saveFile(route)} aria-label={`Export ${route.name} as GPX`}>Export</button>
                <button onClick={() => askDeleteRoute(route)} aria-label={`Delete ${route.name}`}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
        <div className="route-actions">
          <a className="button" href="#/draw">Draw a route</a>
          <ImportRoutes />
        </div>
        {watch?.watches.length === 0 && (
          <p className="muted">Have a Wear OS watch? <a href="#/account/watch">Connect it</a> to send routes and maps there.</p>
        )}
        {watch && watch.watches.length > 0 && (
          <p className="muted" role="status">
            {watch.sent && isArea(watch.sent) && describeSent(watch.sent) && `${watch.sent.name}: ${describeSent(watch.sent)} `}
            {routes.length === 0 && 'Import or draw a route to send it to your watch. '}
            <a href="#/area">Send an area to your watch</a>
          </p>
        )}
      </section>

      {message && <p role="alert">{message}</p>}

      <section aria-labelledby="new-title">
        <h2 id="new-title">Start a new map</h2>
        <ul className="map-list">
          {[...availablePresets(), blankPreset()].map((preset) => (
            <li key={preset.id}>
              <Stack {...preset} />
              <div className="map-text">
                <a className="map-name" href={`#/new/${preset.id}`}>
                  {preset.id === BLANK_PRESET.id ? 'Start with just a base map' : preset.name}
                </a>
                <span className="muted">{describe(preset)}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <Offline canChoose={!!info?.areas} ownAreas={!!info?.areas && !!signedIn} />
      {!signedIn && <p className="muted">Maps and routes are saved on this device only. Clearing site data removes them.</p>}
    </main>
  );
}

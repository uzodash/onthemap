import { Popup, type Map as MapLibreMap } from 'maplibre-gl';
import { useCallback, useRef, useState, type FormEvent } from 'react';
import { findOverlay, useCatalog } from './catalog';
import { boundsOf } from './gpx';
import { ImportRoutes } from './ImportRoutes';
import { showLiveTrack } from './live-track';
import { MapCanvas } from './MapCanvas';
import { RecordBar } from './RecordBar';
import { describeRoute, loadRoutes, showRoute, useRoutes, type Route } from './routes';
import type { MapRecipe } from './types';

interface Place {
  display_name: string;
  /** south, north, west, east */
  boundingbox: [string, string, string, string];
}

function showInfoOnTap(map: MapLibreMap) {
  map.on('click', (event) => {
    const name = map.queryRenderedFeatures(event.point).find((f) => f.properties.name)?.properties.name;
    const content = document.createElement('div');
    if (name) {
      const title = document.createElement('strong');
      title.textContent = String(name);
      content.append(title, document.createElement('br'));
    }
    const { lat, lng } = event.lngLat.wrap();
    content.append(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
    new Popup().setLngLat(event.lngLat).setDOMContent(content).addTo(map);
  });
}

function fitRoutes(map: MapLibreMap, routes: Route[], animate = true) {
  const [west, south, east, north] = boundsOf({
    lines: routes.flatMap((r) => r.lines), waypoints: routes.flatMap((r) => r.waypoints),
  });
  // The search bar covers the top of the map, and the buttons its right side.
  map.fitBounds([[west, south], [east, north]], { maxZoom: 15, animate, padding: { top: 140, bottom: 90, left: 40, right: 60 } });
}

interface Props {
  recipe: MapRecipe;
  /** For a map someone else shared: it can be copied but not customized. */
  onSaveCopy?: () => void;
  /** Opens the map at this imported route. */
  routeId?: string;
}

export function UseMap({ recipe, onSaveCopy, routeId }: Props) {
  // Toggles here are temporary; the saved map only changes in Customize.
  const [layers, setLayers] = useState(recipe.layers);
  useCatalog();
  const routes = useRoutes();
  const [showLayers, setShowLayers] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState('');
  const map = useRef<MapLibreMap>(undefined);

  const onMap = useCallback((instance: MapLibreMap) => {
    map.current = instance;
    showInfoOnTap(instance);
    const stopLive = showLiveTrack(instance);
    let gone = false;
    if (routeId) {
      void loadRoutes().then((all) => {
        const route = all.find((r) => r.id === routeId);
        if (!route || gone) return;
        fitRoutes(instance, [route], false);
        return showRoute(route.id, true);
      }).catch((error) => console.warn(error));
    }
    return () => {
      gone = true;
      stopLive();
    };
  }, [routeId]);

  const toggleRoute = (route: Route, visible: boolean) =>
    showRoute(route.id, visible).catch((error) => {
      console.warn(error);
      setNote(`Could not change ${route.name}. Check the free space on this device.`);
    });

  const goTo = (shown: Route[]) => {
    if (map.current) fitRoutes(map.current, shown);
    setShowLayers(false);
  };

  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim() || searching) return;
    setSearching(true);
    setNote('');
    try {
      // Nominatim's usage policy forbids search-as-you-type, so this only runs on submit.
      const params = new URLSearchParams({ format: 'jsonv2', limit: '1', q: query.trim() });
      const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`);
      if (!res.ok) throw new Error(`Search returned ${res.status}`);
      const [place] = (await res.json()) as Place[];
      if (!place) {
        setNote('No place found. Try another spelling.');
        return;
      }
      const [south, north, west, east] = place.boundingbox.map(Number);
      map.current?.fitBounds([[west, south], [east, north]], { maxZoom: 15, padding: 40 });
      setNote(place.display_name);
    } catch (error) {
      console.warn(error);
      setNote('Search needs a connection. Try again in a moment.');
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="use">
      <MapCanvas baseId={recipe.baseId} layers={layers} initialView={recipe.view} routes={routes} fieldControls onMap={onMap} />
      <div className="use-bar">
        <div className="use-title">
          <a href="#/">All maps</a>
          <h1>{recipe.name}</h1>
          {onSaveCopy
            ? <button onClick={onSaveCopy}>Save a copy</button>
            : <a href={`#/map/${recipe.id}/edit`}>Customize</a>}
        </div>
        <form onSubmit={search} role="search">
          <input
            type="search" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a place" aria-label="Find a place"
          />
          <button disabled={searching}>{searching ? 'Searching' : 'Search'}</button>
          <button type="button" aria-expanded={showLayers} onClick={() => setShowLayers((s) => !s)}>Layers</button>
        </form>
        {note && <p className="muted" role="status">{note}</p>}
        {showLayers && layers.map((layer, i) => {
          const overlay = findOverlay(layer.sourceId);
          return (
            <label key={layer.sourceId} className="choice">
              <input
                type="checkbox" checked={layer.visible && !!overlay} disabled={!overlay}
                onChange={(e) => setLayers(layers.map((l, j) => (j === i ? { ...l, visible: e.target.checked } : l)))}
              />
              <span className="swatch" style={{ background: overlay?.swatch ?? '#c5ccc8' }} />
              <span>{overlay?.name ?? 'Unavailable layer'}</span>
            </label>
          );
        })}
        {showLayers && (
          <section aria-labelledby="routes-title">
            <h2 id="routes-title">Routes</h2>
            {routes.map((route) => (
              <div key={route.id} className="route-choice">
                <label className="choice">
                  <input type="checkbox" checked={route.visible} onChange={(e) => toggleRoute(route, e.target.checked)} />
                  <span><span className="route-name">{route.name}</span><small className="muted">{describeRoute(route)}</small></span>
                </label>
                <button onClick={() => { void toggleRoute(route, true); goTo([route]); }} aria-label={`Go to ${route.name}`}>Go to</button>
              </div>
            ))}
            <ImportRoutes onAdded={(added) => map.current && fitRoutes(map.current, added)} />
          </section>
        )}
      </div>
      <RecordBar />
    </div>
  );
}

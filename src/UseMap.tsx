import { Popup, type Map as MapLibreMap } from 'maplibre-gl';
import { useCallback, useRef, useState, type FormEvent } from 'react';
import { findOverlay, useCatalog } from './catalog';
import { MapCanvas } from './MapCanvas';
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

interface Props {
  recipe: MapRecipe;
  /** For a map someone else shared: it can be copied but not customized. */
  onSaveCopy?: () => void;
}

export function UseMap({ recipe, onSaveCopy }: Props) {
  // Toggles here are temporary; the saved map only changes in Customize.
  const [layers, setLayers] = useState(recipe.layers);
  useCatalog();
  const [showLayers, setShowLayers] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState('');
  const map = useRef<MapLibreMap>(undefined);

  const onMap = useCallback((instance: MapLibreMap) => {
    map.current = instance;
    showInfoOnTap(instance);
  }, []);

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
      <MapCanvas baseId={recipe.baseId} layers={layers} initialView={recipe.view} fieldControls onMap={onMap} />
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
          {layers.length > 0 && (
            <button type="button" aria-expanded={showLayers} onClick={() => setShowLayers((s) => !s)}>Layers</button>
          )}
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
      </div>
    </div>
  );
}

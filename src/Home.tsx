import { useState } from 'react';
import { BLANK_PRESET, PRESETS, findBase, findOverlay } from './catalog';
import { Offline } from './Offline';
import { deleteMap, listMaps } from './storage';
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

export function Home() {
  const [maps, setMaps] = useState(() => listMaps());
  const names = new Map(maps.map((m) => [m.id, m.name]));

  const remove = (map: MapRecipe) => {
    if (!confirm(`Delete "${map.name}"? This can't be undone.`)) return;
    deleteMap(map.id);
    setMaps(listMaps());
  };

  return (
    <main className="home">
      <header>
        <h1>onthemap</h1>
        <p>Pick a base map, add layers, and save a variant for each trip or task.</p>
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
                <button onClick={() => remove(map)} aria-label={`Delete ${map.name}`}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="new-title">
        <h2 id="new-title">Start a new map</h2>
        <ul className="map-list">
          {[...PRESETS, BLANK_PRESET].map((preset) => (
            <li key={preset.id}>
              <Stack {...preset} />
              <div className="map-text">
                <a className="map-name" href={`#/new/${preset.id}`}>
                  {preset === BLANK_PRESET ? 'Start with just a base map' : preset.name}
                </a>
                <span className="muted">{describe(preset)}</span>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <Offline />
      <p className="muted">Maps are saved in this browser only. Clearing site data removes them.</p>
    </main>
  );
}

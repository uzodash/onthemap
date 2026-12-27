import type { Map as MapLibreMap } from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { findBase, findOverlay, useCatalog } from './catalog';
import { MapCanvas, readView } from './MapCanvas';
import { clearDraft, makeVariant, readDraft, saveMap, writeDraft } from './storage';
import type { MapLayer, MapRecipe } from './types';

interface Props {
  initial: MapRecipe;
  isNew: boolean;
  /** Where unsaved changes are kept, so leaving or reloading doesn't lose them. */
  draftId: string;
}

export function Customize({ initial, isNew, draftId }: Props) {
  const [restored] = useState(() => readDraft(draftId));
  const [draft, setDraft] = useState<MapRecipe>(restored ?? initial);
  const [dirty, setDirty] = useState(restored !== undefined);
  const [message, setMessage] = useState(restored ? 'Your unsaved changes were restored.' : '');
  const viewWasSet = useRef(false);
  const { bases, overlays } = useCatalog();
  const map = useRef<MapLibreMap>(undefined);

  const onMap = useCallback((instance: MapLibreMap) => {
    map.current = instance;
  }, []);

  useEffect(() => {
    if (dirty) writeDraft(draftId, draft);
  }, [dirty, draft, draftId]);

  const change = (patch: Partial<MapRecipe>, note = '') => {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
    setMessage(note);
  };

  const setLayer = (index: number, patch: Partial<MapLayer>) =>
    change({ layers: draft.layers.map((l, i) => (i === index ? { ...l, ...patch } : l)) });

  const move = (index: number, by: number) => {
    const layers = [...draft.layers];
    const [moved] = layers.splice(index, 1);
    layers.splice(index + by, 0, moved);
    change({ layers });
  };

  const store = (recipe: MapRecipe) => {
    try {
      const saved = saveMap(recipe);
      clearDraft(draftId);
      location.hash = `#/map/${saved.id}`;
    } catch (error) {
      console.error(error);
      setMessage('Could not save: browser storage is full or blocked.');
    }
  };

  const named = (): MapRecipe => {
    // A new map opens where the user was looking, unless they chose a start position.
    const view = isNew && !viewWasSet.current && map.current ? readView(map.current) : draft.view;
    return { ...draft, view, name: draft.name.trim() || 'Untitled map' };
  };

  const saveVariant = () => {
    const name = prompt('Name this variant', `${named().name} (variant)`)?.trim();
    if (name) store(makeVariant(named(), name));
  };

  const discard = () => {
    if (dirty && !confirm('Discard your unsaved changes?')) return;
    clearDraft(draftId);
    location.hash = isNew ? '#/' : `#/map/${initial.id}`;
  };

  const available = overlays.filter((o) => !draft.layers.some((l) => l.sourceId === o.id));

  return (
    <div className="customize">
      <MapCanvas baseId={draft.baseId} layers={draft.layers} initialView={draft.view} onMap={onMap} />
      <aside className="panel" aria-label="Customize map">
        <div className="panel-scroll">
          <a href="#/">All maps</a>
          <label className="field">
            Map name
            <input value={draft.name} maxLength={80} onChange={(e) => change({ name: e.target.value })} />
          </label>

          <fieldset>
            <legend>Base map</legend>
            {!findBase(draft.baseId) && <p className="muted">This map's base is no longer available. Pick another.</p>}
            {bases.map((base) => (
              <label key={base.id} className="choice">
                <input
                  type="radio" name="base" checked={draft.baseId === base.id}
                  onChange={() => change({ baseId: base.id })}
                />
                <span className="swatch" style={{ background: base.swatch }} />
                <span>{base.name}<small className="muted">{base.description}</small></span>
              </label>
            ))}
          </fieldset>

          <section>
            <h2>Layers</h2>
            {draft.layers.length === 0 && <p className="muted">No layers yet. Add one below.</p>}
            <ol className="layers">
              {draft.layers.map((layer, i) => {
                const overlay = findOverlay(layer.sourceId);
                const name = overlay?.name ?? 'Unavailable layer';
                return (
                  <li key={layer.sourceId}>
                    <label className="choice">
                      <input
                        type="checkbox" checked={layer.visible}
                        onChange={(e) => setLayer(i, { visible: e.target.checked })}
                      />
                      <span className="swatch" style={{ background: overlay?.swatch ?? '#c5ccc8' }} />
                      <span>{name}</span>
                    </label>
                    <div className="layer-tools">
                      <input
                        type="range" min="0" max="1" step="0.05" value={layer.opacity}
                        aria-label={`${name} ${overlay?.kind === 'hillshade' ? 'strength' : 'opacity'}`}
                        onChange={(e) => setLayer(i, { opacity: Number(e.target.value) })}
                      />
                      <button disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${name} up`}>↑</button>
                      <button
                        disabled={i === draft.layers.length - 1}
                        onClick={() => move(i, 1)} aria-label={`Move ${name} down`}
                      >↓</button>
                      <button
                        onClick={() => change({ layers: draft.layers.filter((_, j) => j !== i) })}
                        aria-label={`Remove ${name}`}
                      >✕</button>
                    </div>
                  </li>
                );
              })}
            </ol>
            <div className="add-layers">
              {available.map((o) => (
                <button
                  key={o.id} title={o.description}
                  onClick={() => change({ layers: [{ sourceId: o.id, opacity: o.kind === 'hillshade' ? 0.4 : 1, visible: true }, ...draft.layers] })}
                >+ {o.name}</button>
              ))}
            </div>
          </section>

          <section>
            <h2>Start position</h2>
            <button
              onClick={() => {
                if (!map.current) return;
                viewWasSet.current = true;
                change({ view: readView(map.current) }, 'Start position set to the current view.');
              }}
            >Use current view</button>
          </section>
        </div>

        <footer>
          <p className="muted" role="status">{message || (dirty ? 'Unsaved changes' : '')}</p>
          <div className="actions">
            <button className="primary" onClick={() => store(named())}>Save map</button>
            {!isNew && <button onClick={saveVariant}>Save as variant</button>}
            <button onClick={discard}>{dirty ? 'Discard' : 'Cancel'}</button>
          </div>
        </footer>
      </aside>
    </div>
  );
}

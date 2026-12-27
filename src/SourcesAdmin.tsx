import { Map as MapLibreMap, NavigationControl } from 'maplibre-gl';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { call, explain } from './api';
import {
  BASE_MAPS, DEFAULT_VIEW, OVERLAYS, fromDetails, type BaseMap, type Overlay, type SourceDetails, type SourceRole,
} from './catalog';
import './map-setup';
import { addOverlays, loadBaseStyle } from './style';
import { refreshCatalog } from './sync';

interface Row {
  id: string;
  role: SourceRole;
  enabled: boolean;
  source: SourceDetails | null;
}

interface Item extends Row {
  name: string;
  swatch: string;
  builtIn: boolean;
  /** Relief and offline sources are made by the app itself, so there is no address to change. */
  editable: boolean;
}

const plain = (html = '') => new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';

/** What the form starts from when changing a source that came with the app. */
function detailsOf(source: BaseMap | Overlay): SourceDetails | null {
  const { name, description, swatch } = source;
  if (source.kind === 'raster') {
    const link = /href="(https:[^"]+)"/.exec(source.attribution)?.[1] ?? '';
    return { type: 'raster', name, description, swatch, credit: plain(source.attribution), creditUrl: link, tiles: source.tiles, maxzoom: source.maxzoom };
  }
  if (source.kind === 'style') {
    return { type: 'style', name, description, swatch, credit: plain(source.attribution) || '© OpenStreetMap contributors', creditUrl: '', styleUrl: source.styleUrl };
  }
  return null;
}

function combine(rows: Row[]): Item[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const builtIn = (role: SourceRole, list: (BaseMap | Overlay)[]) => list.map((s): Item => {
    const row = byId.get(s.id);
    const source = row?.source ?? detailsOf(s);
    return {
      id: s.id, role, enabled: row?.enabled ?? true, source, builtIn: true, editable: detailsOf(s) !== null,
      name: source?.name ?? s.name, swatch: source?.swatch ?? s.swatch,
    };
  });
  const own = [...builtIn('base', BASE_MAPS), ...builtIn('overlay', OVERLAYS)];
  const known = new Set(own.map((i) => i.id));
  const added = rows.filter((r) => !known.has(r.id) && r.source)
    .map((r): Item => ({ ...r, name: r.source!.name, swatch: r.source!.swatch, builtIn: false, editable: true }));
  return [...own, ...added];
}

export function SourcesAdmin() {
  const [rows, setRows] = useState<Row[]>();
  const [editing, setEditing] = useState<{ item?: Item; role: SourceRole }>();
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setRows((await call<{ sources: Row[] }>('admin/sources')).sources);
    await refreshCatalog();
  }, []);
  useEffect(() => {
    load().catch((error) => setMessage(explain(error)));
  }, [load]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setMessage('');
    try {
      await action();
      setMessage(done);
      await load();
      return true;
    } catch (error) {
      setMessage(explain(error));
      return false;
    }
  };

  const toggle = (item: Item) => {
    const row = rows?.find((r) => r.id === item.id);
    const path = `admin/sources/${item.id}`;
    const enabled = !item.enabled;
    // A built-in source nobody changed needs no entry on the server while it is on.
    const action = enabled && !row?.source
      ? () => call(path, 'DELETE')
      : () => call(path, 'PUT', { role: item.role, enabled, source: row?.source ?? null });
    return run(action, `${item.name} is ${enabled ? 'on' : 'off'}.`);
  };

  const remove = (item: Item) =>
    confirm(item.builtIn
      ? `Undo all changes to ${item.name}?`
      : `Delete ${item.name}? Saved maps that use it will show it as unavailable.`) &&
    run(() => call(`admin/sources/${item.id}`, 'DELETE'), item.builtIn ? `${item.name} is back to how it was.` : `Deleted ${item.name}.`);

  const save = async (id: string, role: SourceRole, enabled: boolean, source: SourceDetails) => {
    if (await run(() => call(`admin/sources/${id}`, 'PUT', { role, enabled, source }), `Saved ${source.name}.`)) setEditing(undefined);
  };

  if (editing) {
    return <SourceForm key={editing.item?.id ?? editing.role} {...editing} message={message} onSave={save} onCancel={() => { setEditing(undefined); setMessage(''); }} />;
  }

  const items = combine(rows ?? []);
  return (
    <section aria-labelledby="sources-title">
      <h2 id="sources-title">Map sources</h2>
      <p className="muted">Changes reach everyone the next time they open the app. Check a provider's terms before you add it.</p>
      {message && <p role="status">{message}</p>}
      {rows && (['base', 'overlay'] as const).map((role) => (
        <div key={role} className="source-group">
          <h3>{role === 'base' ? 'Base maps' : 'Layers'}</h3>
          <ul className="map-list">
            {items.filter((i) => i.role === role).map((item) => (
              <li key={item.id}>
                <label className="choice map-text-row">
                  <input type="checkbox" checked={item.enabled} onChange={() => toggle(item)} />
                  <span className="swatch" style={{ background: item.swatch }} />
                  <span>{item.name}</span>
                </label>
                <div className="actions">
                  {item.editable && <button onClick={() => { setMessage(''); setEditing({ item, role }); }} aria-label={`Edit ${item.name}`}>Edit</button>}
                  {(!item.builtIn || rows.find((r) => r.id === item.id)?.source) && (
                    <button onClick={() => remove(item)} aria-label={`${item.builtIn ? 'Reset' : 'Delete'} ${item.name}`}>{item.builtIn ? 'Reset' : 'Delete'}</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <button onClick={() => { setMessage(''); setEditing({ role }); }}>{role === 'base' ? 'Add base map' : 'Add layer'}</button>
        </div>
      ))}
    </section>
  );
}

interface FormProps {
  item?: Item;
  role: SourceRole;
  message: string;
  onSave: (id: string, role: SourceRole, enabled: boolean, source: SourceDetails) => Promise<void>;
  onCancel: () => void;
}

function SourceForm({ item, role, message, onSave, onCancel }: FormProps) {
  const start = item?.source;
  const [type, setType] = useState<SourceDetails['type']>(start?.type ?? 'raster');
  const [preview, setPreview] = useState<SourceDetails>();
  const form = useRef<HTMLFormElement>(null);

  const read = (): SourceDetails => {
    const data = new FormData(form.current!);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    return {
      type, name: text('name'), description: text('description'), swatch: text('swatch'), credit: text('credit'), creditUrl: text('creditUrl'),
      ...(type === 'raster'
        ? { tiles: text('tiles').split(/\s+/), maxzoom: Number(text('maxzoom')) }
        : { styleUrl: text('styleUrl') }),
    };
  };
  /** Shows the browser's own hint next to the address, like for the other fields. */
  const check = () => {
    const field = form.current!.elements.namedItem('tiles') as HTMLTextAreaElement | null;
    const usable = (url: string) => url.startsWith('https://') && ['{z}', '{x}', '{y}'].every((part) => url.includes(part));
    field?.setCustomValidity(field.value.trim().split(/\s+/).every(usable) ? '' : 'Each address must start with https:// and contain {z}, {x} and {y}.');
    return form.current!.reportValidity();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!check()) return;
    void onSave(item?.id ?? `added-${crypto.randomUUID().slice(0, 8)}`, role, item?.enabled ?? true, read());
  };

  return (
    <section aria-labelledby="source-title">
      <h2 id="source-title">{item ? `Edit ${item.name}` : role === 'base' ? 'Add a base map' : 'Add a layer'}</h2>
      <form ref={form} className="stack-form" onSubmit={submit} noValidate>
        <label className="field">Name<input name="name" required maxLength={60} defaultValue={start?.name} /></label>
        <label className="field">Short description<input name="description" maxLength={120} defaultValue={start?.description} /></label>
        <label className="field">Colour in lists<input name="swatch" type="color" defaultValue={start?.swatch ?? '#7c8783'} /></label>
        {role === 'base' && (
          <label className="field">
            Kind
            <select value={type} onChange={(e) => { setType(e.target.value as SourceDetails['type']); setPreview(undefined); }}>
              <option value="raster">Image tiles</option>
              <option value="style">Vector style (MapLibre)</option>
            </select>
          </label>
        )}
        {type === 'raster' ? (
          <>
            <label className="field">
              Tile address
              <textarea name="tiles" required rows={3} defaultValue={start?.tiles?.join('\n')} placeholder="https://tiles.example.org/{z}/{x}/{y}.png" />
              <small className="muted">Must start with https:// and contain {'{z}'}, {'{x}'} and {'{y}'}. Put mirrors on separate lines.</small>
            </label>
            <label className="field">Highest zoom level<input name="maxzoom" type="number" required min={1} max={22} defaultValue={start?.maxzoom ?? 18} /></label>
          </>
        ) : (
          <label className="field">Style address<input name="styleUrl" type="url" required pattern="https://.+" defaultValue={start?.styleUrl} placeholder="https://tiles.example.org/style.json" /></label>
        )}
        <label className="field">Credit, as the provider asks for it<input name="credit" required maxLength={200} defaultValue={start?.credit} placeholder="© OpenStreetMap contributors" /></label>
        <label className="field">Link for the credit (optional)<input name="creditUrl" type="url" pattern="https://.+" defaultValue={start?.creditUrl} /></label>
        {preview && <SourcePreview role={role} details={preview} />}
        {message && <p role="alert">{message}</p>}
        <div className="actions">
          <button className="primary">Save</button>
          <button type="button" onClick={() => check() && setPreview(read())}>Preview</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </section>
  );
}

function SourcePreview({ role, details }: { role: SourceRole; details: SourceDetails }) {
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    let stale = false;
    let failed = false;
    setStatus('Loading the preview');
    const map = new MapLibreMap({ container: container.current!, ...DEFAULT_VIEW, zoom: 11 });
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    const fail = (reason: unknown) => {
      if (stale) return;
      failed = true;
      setStatus(`Something did not load: ${reason instanceof Error ? reason.message : String(reason)}`);
    };
    map.on('error', (event) => fail(event.error));
    map.on('idle', () => !stale && !failed && map.isStyleLoaded() && setStatus('The preview loaded without errors.'));

    const source = fromDetails('preview', details);
    const style = role === 'base'
      ? loadBaseStyle(source as BaseMap)
      : loadBaseStyle(BASE_MAPS.find((b) => b.kind === 'relief')).then((base) =>
        addOverlays(base, [{ sourceId: 'preview', opacity: 1, visible: true }], () => source as Overlay));
    style.then((s) => !stale && map.setStyle(s)).catch(fail);
    return () => {
      stale = true;
      map.remove();
    };
  }, [role, details]);

  return (
    <div>
      <div className="preview"><div ref={container} className="map-canvas" /></div>
      <p className="muted" role="status">{status}</p>
    </div>
  );
}

import { useRef, useState } from 'react';
import { importRoutes, type Route } from './routes';

export function ImportRoutes({ onAdded }: { onAdded?: (routes: Route[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const pick = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    setMessage('');
    const { added, problems } = await importRoutes(files);
    setBusy(false);
    setMessage([...added.map((r) => `${r.name} is on this device.`), ...problems].join(' '));
    if (added.length > 0) onAdded?.(added);
  };

  return (
    <div className="import">
      <button type="button" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Importing' : 'Import GPX file'}
      </button>
      {/* No file type filter: phones don't know .gpx and would grey the files out. */}
      <input
        ref={input} type="file" multiple hidden aria-label="GPX files"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          // Otherwise choosing the same file again would do nothing.
          e.target.value = '';
          void pick(files);
        }}
      />
      {message && <p role="status">{message}</p>}
    </div>
  );
}

import { useState, type FormEvent } from 'react';
import {
  canRecord, discardRecording, pauseRecording, saveRecording, startRecording, useRecording,
} from './recorder';
import { describeRoute, durationOf } from './routes';

const TITLES = { idle: '', recording: 'Recording', paused: 'Recording paused', interrupted: 'Recording stopped' };

const defaultName = () =>
  `Track ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;

function explainStart(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  if (code === 'NO_PERMISSION') return 'Recording needs your precise location. Allow it for onthemap in the Android settings.';
  if (code === 'GPS_OFF') return 'Turn on Location in the Android settings, then try again.';
  return 'Recording could not start. Try again.';
}

/** Starts and controls a recording. With `activeOnly`, it shows nothing until there is one. */
export function RecordBar({ activeOnly = false }: { activeOnly?: boolean }) {
  const { state, lines, times, distance } = useRecording();
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (!canRecord || (activeOnly && state === 'idle' && !message)) return null;

  const run = async (action: () => Promise<unknown>, problem: (error: unknown) => string) => {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (error) {
      console.error(error);
      setMessage(problem(error));
    }
    setBusy(false);
  };
  const start = () => run(startRecording, explainStart);
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name')).trim() || defaultName();
    void run(async () => {
      const route = await saveRecording(name);
      setMessage(route ? `${route.name} is saved under your routes.` : 'Nothing was recorded yet, so there is nothing to save.');
      setSaving(false);
    }, () => 'Could not save the track. The recording is still here. Check the free space and try again.');
  };
  const discard = () => {
    if (!confirm('Delete this recording? This can\'t be undone.')) return;
    void run(async () => {
      await discardRecording();
      setSaving(false);
    }, () => 'Could not delete the recording. Try again.');
  };

  const points = lines.reduce((sum, l) => sum + l.length, 0);
  return (
    <section className="recorder" aria-label="Track recording">
      {state === 'idle' ? (
        !activeOnly && <button disabled={busy} onClick={start}>Record track</button>
      ) : (
        <>
          <p>
            <strong className={state}>{TITLES[state]}</strong>{' '}
            {points === 0
              ? state === 'recording' && 'Waiting for GPS. This can take a few minutes outdoors.'
              : describeRoute({ name: '', lines, waypoints: [], distance: Math.round(distance) }) + (durationOf(times) ? `, ${durationOf(times)}` : '')}
          </p>
          {state === 'interrupted' && <p className="muted">Android closed the app. Everything up to then is kept.</p>}
          {saving ? (
            <form onSubmit={save}>
              <input name="name" defaultValue={defaultName()} maxLength={200} aria-label="Name of the track" />
              <div className="actions">
                <button className="primary" disabled={busy}>Save</button>
                <button type="button" disabled={busy} onClick={() => setSaving(false)}>Back</button>
                <button type="button" disabled={busy} onClick={discard}>Delete</button>
              </div>
            </form>
          ) : (
            <div className="actions">
              {state === 'recording'
                ? <button disabled={busy} onClick={() => run(pauseRecording, () => 'Could not pause. Try again.')}>Pause</button>
                : <button disabled={busy} onClick={start}>Resume</button>}
              <button className="primary" disabled={busy} onClick={() => setSaving(true)}>Finish</button>
            </div>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

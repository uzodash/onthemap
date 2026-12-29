import { useState, type FormEvent } from 'react';
import { call, explain } from './api';
import { useWatch } from './watch';

export function Watches() {
  const { state, refresh } = useWatch(true);
  const [message, setMessage] = useState('');
  // Also when the server is too old to know about watches.
  if (!state) return null;

  const connect = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const code = String(new FormData(form).get('code')).replace(/\D/g, '');
    if (code.length !== 6) return setMessage('The code has 6 digits.');
    try {
      await call('watches', 'POST', { code });
      form.reset();
      setMessage('Your watch is connected. Send it a route from the start page.');
    } catch (error) {
      setMessage(explain(error));
    }
    await refresh();
  };

  const remove = async (id: string) => {
    if (!confirm('Disconnect this watch? The route it already has stays on it.')) return;
    setMessage('');
    await call(`watches/${id}`, 'DELETE').catch((error) => setMessage(explain(error)));
    await refresh();
  };

  return (
    <details open={location.hash.endsWith('/watch') || undefined}>
      <summary>Watch{state.watches.length > 0 && ' (connected)'}</summary>
      <form className="stack-form" onSubmit={connect}>
        {state.watches.map(({ id, seenAt }) => (
          <div key={id} className="actions">
            <span>Watch, last seen {seenAt ? new Date(seenAt).toLocaleString() : 'never'}</span>
            <button type="button" onClick={() => remove(id)}>Disconnect</button>
          </div>
        ))}
        <label className="field">
          Code on your watch
          <input name="code" required inputMode="numeric" autoComplete="off" maxLength={9} />
          <small className="muted">Open onthemap on a Wear OS watch and tap the button on the left to see the code.</small>
        </label>
        {message && <p role="status">{message}</p>}
        <div className="actions"><button>Connect watch</button></div>
      </form>
    </details>
  );
}

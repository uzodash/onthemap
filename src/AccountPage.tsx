import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ApiError, authenticate, call, changePassword, explain, getAccount, serverInfo, setAccount, subscribeAccount, type ServerInfo } from './api';
import { currentState } from './recorder';
import { clearRoutes, loadRoutes } from './routes';
import { clearDevice, listMaps } from './storage';
import { getSyncState, subscribeSync, syncNow } from './sync';
import { Watches } from './Watches';

export function AccountPage() {
  const account = useSyncExternalStore(subscribeAccount, getAccount);
  return (
    <main className="home narrow">
      <header>
        <a href="#/">All maps</a>
        <h1>Account</h1>
      </header>
      {account && !account.expired ? <SignedIn /> : <SignIn />}
    </main>
  );
}

function SignIn() {
  const [info, setInfo] = useState<ServerInfo>();
  const [creating, setCreating] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(getAccount()?.expired ? 'Your sign-in has expired. Sign in again to keep syncing.' : '');

  useEffect(() => {
    serverInfo()
      .then((i) => (i ? setInfo(i) : setMessage('Accounts are not available here.')))
      .catch((error) => setMessage(explain(error)));
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    setBusy(true);
    setMessage('');
    try {
      const next = await authenticate(creating ? 'sign-up' : 'sign-in', {
        email: text('email'), password: String(form.get('password')), ...(creating && { name: text('name') }),
      });
      const previous = getAccount();
      if (previous && previous.id !== next.id && (listMaps().length > 0 || (await loadRoutes()).length > 0)) {
        if (!confirm(`This device still has maps or routes from ${previous.email}. Remove them and continue as ${next.email}?`)) {
          await call('auth/sign-out', 'POST', {}).catch(() => {});
          return;
        }
        clearDevice();
        await clearRoutes();
      }
      setAccount(next);
      void syncNow();
      location.hash = '#/';
    } catch (error) {
      console.warn(error);
      setMessage(explain(error));
    } finally {
      setBusy(false);
    }
  };

  if (forgot) return <ForgotPassword onBack={() => setForgot(false)} />;
  return (
    <form className="stack-form" onSubmit={submit}>
      <p className="muted">Sign in to keep your maps on all your devices and share them. Maps already on this device are added to your account.</p>
      {creating && <label className="field">Name<input name="name" required maxLength={80} autoComplete="name" /></label>}
      <label className="field">Email<input name="email" type="email" required autoComplete="email" /></label>
      <label className="field">
        Password
        <input
          name="password" type="password" required minLength={creating ? 10 : undefined} maxLength={128}
          autoComplete={creating ? 'new-password' : 'current-password'}
        />
        {creating && <small className="muted">At least 10 characters.{!info?.passwordReset && " It can't be reset by email here, so keep it safe."}</small>}
      </label>
      {message && <p role="alert">{message}</p>}
      <div className="actions">
        <button className="primary" disabled={busy}>{creating ? 'Create account' : 'Sign in'}</button>
        {(creating || info?.signups) && (
          <button type="button" onClick={() => { setCreating(!creating); setMessage(''); }}>
            {creating ? 'I already have an account' : 'Create an account'}
          </button>
        )}
        {!creating && info?.passwordReset && (
          <button type="button" onClick={() => { setForgot(true); setMessage(''); }}>Forgot password?</button>
        )}
      </div>
    </form>
  );
}

function ForgotPassword({ onBack }: { onBack: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('email')).trim();
    setBusy(true);
    try {
      await call('auth/request-password-reset', 'POST', { email });
      setMessage(`If ${email} has an account, a link is on its way. It works for one hour. Check your spam folder too.`);
    } catch (error) {
      setMessage(explain(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="stack-form" onSubmit={submit}>
      <p className="muted">Enter your email address to get a link for choosing a new password.</p>
      <label className="field">Email<input name="email" type="email" required autoComplete="email" /></label>
      {message && <p role="status">{message}</p>}
      <div className="actions">
        <button className="primary" disabled={busy}>Send link</button>
        <button type="button" onClick={onBack}>Back to sign in</button>
      </div>
    </form>
  );
}

/** Opened from the link in the email. */
export function ResetPassword({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const newPassword = String(new FormData(event.currentTarget).get('password'));
    setBusy(true);
    try {
      await call('auth/reset-password', 'POST', { token, newPassword });
      setDone(true);
      // If this device was signed in, it finds out here that it no longer is.
      void syncNow();
    } catch (error) {
      setMessage(error instanceof ApiError && error.status === 400
        ? 'This link has expired or was already used. Ask for a new one on the sign-in page.'
        : explain(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="home narrow">
      <header>
        <a href="#/">All maps</a>
        <h1>Choose a new password</h1>
      </header>
      {done ? (
        <section className="stack-form">
          <p role="status">Your password is changed. Sign in with it on all your devices.</p>
          <p><a href="#/account">Sign in</a></p>
        </section>
      ) : (
        <form className="stack-form" onSubmit={submit}>
          <label className="field">
            New password, at least 10 characters
            <input name="password" type="password" required minLength={10} maxLength={128} autoComplete="new-password" />
          </label>
          {message && <p role="alert">{message} <a href="#/account">Go to sign in</a></p>}
          <div className="actions"><button className="primary" disabled={busy}>Save password</button></div>
        </form>
      )}
    </main>
  );
}

function ChangePassword() {
  const [message, setMessage] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    try {
      await changePassword(String(form.get('current')), String(form.get('next')));
      target.reset();
      setMessage('Password changed. Your other devices need to sign in again.');
    } catch (error) {
      setMessage(explain(error));
    }
  };
  return (
    <details>
      <summary>Change password</summary>
      <form className="stack-form" onSubmit={submit}>
        <label className="field">Current password<input name="current" type="password" required autoComplete="current-password" /></label>
        <label className="field">New password, at least 10 characters<input name="next" type="password" required minLength={10} maxLength={128} autoComplete="new-password" /></label>
        {message && <p role="status">{message}</p>}
        <div className="actions"><button>Change password</button></div>
      </form>
    </details>
  );
}

function SignedIn() {
  const account = getAccount()!;
  const { status } = useSyncExternalStore(subscribeSync, getSyncState);
  const [message, setMessage] = useState('');

  const signOut = async () => {
    if (await currentState() !== 'idle') return setMessage('A track recording is not finished. Save or delete it on the start page first.');
    const synced = await syncNow();
    const kept = Object.keys(getSyncState().unsynced).length;
    const lost = [
      !synced && 'Some maps or routes may not be on the server yet and would be lost.',
      kept > 0 && `Routes that could not be synced (${kept}) will be deleted. Keep the GPX files if you still need them.`,
    ].filter(Boolean);
    if (lost.length > 0 && !confirm(`${lost.join(' ')} Sign out anyway?`)) return;
    await call('auth/sign-out', 'POST', {}).catch((error) => console.warn(error));
    // The next person to use this device should not see these maps and routes.
    // Signed out first, so a sync can't bring them back.
    setAccount(undefined);
    clearDevice();
    await clearRoutes().catch((error) => console.error(error));
    location.hash = '#/';
  };

  const deleteAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get('password'));
    if (!confirm('Delete your account and everything it has on the server? This can\'t be undone.')) return;
    try {
      await call('auth/delete-user', 'POST', { password });
      setAccount(undefined);
      location.hash = '#/';
    } catch (error) {
      setMessage(explain(error));
    }
  };

  return (
    <>
      <section className="stack-form">
        <p>Signed in as <strong>{account.name}</strong> ({account.email})</p>
        <p className="muted" role="status">
          {status === 'syncing' ? 'Syncing your maps and routes' : status === 'failed' ? 'Not synced. Your maps and routes are safe on this device.' : 'Your maps and routes are synced.'}
        </p>
        {account.admin && <p><a href="#/admin">Manage users and map sources</a></p>}
        <div className="actions">
          <button onClick={() => void syncNow()} disabled={status === 'syncing'}>Sync now</button>
          <button onClick={signOut}>Sign out</button>
        </div>
        {message && <p role="alert">{message}</p>}
      </section>
      <Watches />
      <ChangePassword />
      <details>
        <summary>Delete account</summary>
        <form className="stack-form" onSubmit={deleteAccount}>
          <p className="muted">Removes your account, synced maps, routes and shared links from the server. Maps and routes on this device stay.</p>
          <label className="field">Password<input name="password" type="password" required autoComplete="current-password" /></label>
          <div className="actions"><button>Delete account</button></div>
        </form>
      </details>
    </>
  );
}

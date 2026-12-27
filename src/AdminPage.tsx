import { useCallback, useEffect, useState, useSyncExternalStore, type FormEvent } from 'react';
import { call, explain, getAccount, serverInfo, subscribeAccount } from './api';
import { SourcesAdmin } from './SourcesAdmin';

export function AdminPage() {
  const account = useSyncExternalStore(subscribeAccount, getAccount);
  const allowed = account?.admin && !account.expired;
  return (
    <main className="home">
      <header>
        <a href="#/">All maps</a>
        <h1>Admin</h1>
        {!allowed && <p>Only admins can use this page. <a href="#/account">Go to your account</a></p>}
      </header>
      {allowed && (
        <>
          <UsersAdmin ownId={account.id} />
          <SourcesAdmin />
        </>
      )}
    </main>
  );
}

interface User {
  id: string;
  name: string;
  email: string;
  role?: string | null;
  banned?: boolean | null;
  createdAt: string;
}

const PAGE = 50;

/** Easy to read out or type: no letters that look alike. */
function newPassword() {
  const letters = 'abcdefghijkmnpqrstuvwxyz23456789';
  const random = crypto.getRandomValues(new Uint8Array(16));
  return [...random].map((n, i) => (i && i % 4 === 0 ? '-' : '') + letters[n % letters.length]).join('');
}

function UsersAdmin({ ownId }: { ownId: string }) {
  const [users, setUsers] = useState<User[]>();
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [query, setQuery] = useState('');
  const [signups, setSignups] = useState<boolean>();
  const [message, setMessage] = useState('');
  const [password, setPassword] = useState<{ email: string; value: string }>();

  const load = useCallback(async () => {
    const params = new URLSearchParams({ limit: String(limit), sortBy: 'createdAt', sortDirection: 'desc' });
    if (query) {
      params.set('searchField', 'email');
      params.set('searchValue', query);
    }
    const result = await call<{ users: User[]; total: number }>(`auth/admin/list-users?${params}`);
    setUsers(result.users);
    setTotal(result.total);
  }, [limit, query]);

  useEffect(() => {
    load().catch((error) => setMessage(explain(error)));
  }, [load]);
  useEffect(() => {
    serverInfo().then((info) => setSignups(info?.signups), (error) => setMessage(explain(error)));
  }, []);

  /** Runs one change, then shows how things are now. */
  const run = async (action: () => Promise<unknown>, done: string) => {
    setMessage('');
    setPassword(undefined);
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
  const admin = (path: string, body: object) => call(`auth/admin/${path}`, 'POST', body);

  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    const email = String(form.get('email')).trim();
    const value = newPassword();
    if (await run(
      () => admin('create-user', { name: String(form.get('name')).trim(), email, password: value, role: 'user' }),
      `Added ${email}.`,
    )) {
      target.reset();
      setPassword({ email, value });
    }
  };

  const resetPassword = async (user: User) => {
    if (!confirm(`Give ${user.email} a new password? The old one stops working and all their devices are signed out.`)) return;
    const value = newPassword();
    if (await run(async () => {
      await admin('set-user-password', { userId: user.id, newPassword: value });
      await admin('revoke-user-sessions', { userId: user.id });
    }, `New password set for ${user.email}.`)) setPassword({ email: user.email, value });
  };

  const remove = (user: User) =>
    confirm(`Delete ${user.email} and all their saved maps? This can't be undone.`) &&
    run(() => admin('remove-user', { userId: user.id }), `Deleted ${user.email}.`);

  const setRole = (user: User, role: 'admin' | 'user') =>
    (role === 'user' || confirm(`Make ${user.email} an admin? They could manage all users and map sources.`)) &&
    run(() => admin('set-role', { userId: user.id, role }), role === 'admin' ? `${user.email} is now an admin.` : `${user.email} is no longer an admin.`);

  return (
    <section aria-labelledby="users-title">
      <h2 id="users-title">Users</h2>
      {signups !== undefined && (
        <label className="choice">
          <input
            type="checkbox" checked={signups}
            onChange={(e) => {
              const open = e.target.checked;
              void run(() => call('admin/settings', 'PUT', { signups: open }), open ? 'Anyone can register now.' : 'Registration is closed.')
                .then((ok) => ok && setSignups(open));
            }}
          />
          <span>Anyone can create an account</span>
        </label>
      )}
      <form className="inline-form" onSubmit={add}>
        <label className="field">Name<input name="name" required maxLength={80} autoComplete="off" /></label>
        <label className="field">Email<input name="email" type="email" required autoComplete="off" /></label>
        <button>Add user</button>
      </form>
      {message && <p role="status">{message}</p>}
      {password && (
        <p className="secret">
          Password for {password.email}: <code>{password.value}</code>
          <small className="muted">Shown only now. Pass it on safely, and ask them to change it on their account page.</small>
        </p>
      )}
      {(total > 10 || query) && (
        <label className="field">Find by email<input type="search" value={query} onChange={(e) => setQuery(e.target.value.trim())} /></label>
      )}
      <ul className="map-list">
        {users?.map((user) => (
          <li key={user.id}>
            <div className="map-text">
              <span className="map-name-plain">
                {user.name}{user.role === 'admin' && ' (admin)'}{user.banned && ' (blocked)'}
              </span>
              <span className="muted">{user.email}, joined {user.createdAt.slice(0, 10)}</span>
            </div>
            {user.id === ownId ? <span className="muted">You</span> : (
              <div className="actions">
                <button onClick={() => setRole(user, user.role === 'admin' ? 'user' : 'admin')}>
                  {user.role === 'admin' ? 'Remove admin' : 'Make admin'}
                </button>
                <button onClick={() => resetPassword(user)}>New password</button>
                <button onClick={() => run(() => admin(user.banned ? 'unban-user' : 'ban-user', { userId: user.id }), `${user.banned ? 'Unblocked' : 'Blocked'} ${user.email}.`)}>
                  {user.banned ? 'Unblock' : 'Block'}
                </button>
                <button onClick={() => remove(user)} aria-label={`Delete ${user.email}`}>Delete</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {users && users.length < total && <button onClick={() => setLimit(limit + PAGE)}>Show more of {total}</button>}
      {users?.length === 0 && <p className="muted">No matching users.</p>}
    </section>
  );
}

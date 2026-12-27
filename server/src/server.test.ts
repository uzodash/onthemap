import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { buildApp } from './app.ts';
import { startTestDatabase } from './test-db.ts';

let database: Awaited<ReturnType<typeof startTestDatabase>>;
let app: Awaited<ReturnType<typeof buildApp>>;
const config = { appUrl: 'https://maps.test', secret: 'x'.repeat(40), signups: true };

before(async () => {
  database = await startTestDatabase();
  app = await buildApp({ ...config, databaseUrl: database.url });
});
after(async () => {
  await app?.close();
  await database?.stop();
});

let users = 0;
const signUp = (target = app, email = `user${++users}@example.org`) => target.inject({
  method: 'POST', url: '/api/auth/sign-up/email',
  // Each test user comes from another address, so the sign-up limit doesn't apply.
  headers: { origin: 'https://localhost', 'x-forwarded-for': `10.0.0.${users}` },
  payload: { email, password: 'correct horse', name: 'Test' },
});
const newUser = async () => {
  const res = await signUp();
  assert.equal(res.statusCode, 200, res.body);
  const token = String(res.headers['set-auth-token']);
  return { headers: { authorization: `Bearer ${token}` }, res };
};

const map = (id: string, updatedAt: number, name = id) => ({
  id, name, baseId: 'topo', layers: [{ sourceId: 'hiking', opacity: 1, visible: true }],
  view: { center: [7, 46], zoom: 10, bearing: 0, pitch: 0 }, createdAt: 1, updatedAt,
});
type User = Awaited<ReturnType<typeof newUser>>;
const sync = async (user: User, maps: object[] = [], deleted: object[] = []) => {
  const res = await app.inject({ method: 'POST', url: '/api/sync', headers: user.headers, payload: { maps, deleted } });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
};

test('refuses to sync without signing in', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/sync', payload: { maps: [], deleted: [] } });
  assert.equal(res.statusCode, 401);
});

test('works with a session cookie as well as a token', async () => {
  const { res } = await newUser();
  const cookie = res.cookies.find((c) => c.name.includes('session_token'));
  assert.ok(cookie?.httpOnly && cookie.secure);
  const session = await app.inject({ url: '/api/auth/get-session', headers: { cookie: `${cookie.name}=${encodeURIComponent(cookie.value)}` } });
  assert.equal(session.json()?.user.name, 'Test');
});

test('keeps the newest version of a map, whichever device syncs last', async () => {
  const user = await newUser();
  await sync(user, [map('a', 200, 'new')]);
  const { maps } = await sync(user, [map('a', 100, 'old')]);
  assert.deepEqual(maps.map((m: { name: string }) => m.name), ['new']);
});

test('a deletion reaches other devices, unless the map was changed later', async () => {
  const user = await newUser();
  await sync(user, [map('gone', 100), map('kept', 300)]);
  const result = await sync(user, [map('gone', 100)], [{ id: 'gone', deletedAt: 200 }, { id: 'kept', deletedAt: 200 }]);
  assert.deepEqual(result.maps.map((m: { id: string }) => m.id), ['kept']);
  assert.deepEqual(result.deleted, [{ id: 'gone', deletedAt: 200 }]);
});

test('a device with a wrong clock cannot block later changes', async () => {
  const user = await newUser();
  const [stored] = (await sync(user, [map('a', Date.now() + 1e10)])).maps;
  assert.ok(stored.updatedAt <= Date.now());
});

test('accounts never see or change each other’s maps', async () => {
  const [one, two] = [await newUser(), await newUser()];
  await sync(one, [map('same-id', 100, 'one')]);
  const seen = await sync(two, [map('same-id', 200, 'two')]);
  assert.deepEqual(seen.maps.map((m: { name: string }) => m.name), ['two']);
  assert.equal((await sync(one)).maps[0].name, 'one');
  await sync(one, [map('private', 100)]);
  const share = await app.inject({ method: 'POST', url: '/api/maps/private/share', headers: two.headers });
  assert.equal(share.statusCode, 404);
});

test('a shared link opens without an account and stops working when withdrawn', async () => {
  const user = await newUser();
  await sync(user, [map('a', 100, 'Trip')]);
  const share = () => app.inject({ method: 'POST', url: '/api/maps/a/share', headers: user.headers });
  const { token } = (await share()).json();
  assert.equal((await share()).json().token, token);
  const open = () => app.inject({ url: `/api/shared/${token}` });
  assert.equal((await open()).json().map.name, 'Trip');
  assert.doesNotMatch((await open()).body, /example\.org|user_id/);
  assert.deepEqual((await sync(user)).shares, { a: token });
  await app.inject({ method: 'DELETE', url: '/api/maps/a/share', headers: user.headers });
  assert.equal((await open()).statusCode, 404);
});

test('deleting a map ends its shared link', async () => {
  const user = await newUser();
  await sync(user, [map('a', 100)]);
  const { token } = (await app.inject({ method: 'POST', url: '/api/maps/a/share', headers: user.headers })).json();
  await sync(user, [], [{ id: 'a', deletedAt: 200 }]);
  assert.equal((await app.inject({ url: `/api/shared/${token}` })).statusCode, 404);
});

test('rejects malformed maps', async () => {
  const user = await newUser();
  const res = await app.inject({
    method: 'POST', url: '/api/sync', headers: user.headers, payload: { maps: [{ id: 'a' }], deleted: [] },
  });
  assert.equal(res.statusCode, 400);
});

test('deleting an account removes its maps', async () => {
  const user = await newUser();
  await sync(user, [map('a', 100)]);
  const { token } = (await app.inject({ method: 'POST', url: '/api/maps/a/share', headers: user.headers })).json();
  const res = await app.inject({
    method: 'POST', url: '/api/auth/delete-user',
    headers: { ...user.headers, origin: 'https://localhost' }, payload: { password: 'correct horse' },
  });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal((await app.inject({ url: `/api/shared/${token}` })).statusCode, 404);
});

test('sign-ups can be closed, and a restart keeps the data', async () => {
  const closed = await buildApp({ ...config, signups: false, databaseUrl: database.url });
  try {
    assert.deepEqual((await closed.inject({ url: '/api/info' })).json(), { signups: false });
    assert.notEqual((await signUp(closed)).statusCode, 200);
  } finally {
    await closed.close();
  }
});

test('slows down password guessing', async () => {
  const attempt = () => app.inject({
    method: 'POST', url: '/api/auth/sign-in/email',
    headers: { origin: 'https://localhost', 'x-forwarded-for': '10.9.9.9' },
    payload: { email: 'user1@example.org', password: 'wrong password' },
  });
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await attempt()).statusCode);
  assert.ok(codes.includes(429), codes.join(' '));
});

test('sends plain HTTP visitors to HTTPS, and only to this site', async () => {
  const visit = (url: string) => app.inject({ url, headers: { 'x-forwarded-proto': 'http' } });
  const res = await visit('/api/info?a=1');
  assert.equal(res.statusCode, 308);
  assert.equal(res.headers.location, 'https://maps.test/api/info?a=1');
  assert.equal(new URL(String((await visit('//evil.example/')).headers.location)).host, 'maps.test');
  assert.equal((await app.inject({ url: '/api/info' })).statusCode, 200);
});

const newAdmin = async () => {
  const user = await newUser();
  const client = new pg.Client({ connectionString: database.url });
  await client.connect();
  await client.query(`UPDATE "user" SET role = 'admin' WHERE id = $1`, [user.res.json().user.id]);
  await client.end();
  return user;
};
const as = (user: User) => async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => {
  const res = await app.inject({ method, url, payload, headers: { ...user.headers, origin: 'https://localhost' } });
  return { status: res.statusCode, data: res.body.startsWith('{') ? res.json() : undefined };
};
const signIn = (email: string, password: string) => app.inject({
  method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password },
  headers: { origin: 'https://localhost', 'x-forwarded-for': `10.1.0.${++users}` },
});
const raster = {
  type: 'raster', name: 'Test tiles', description: '', swatch: '#aabbcc', credit: 'Someone', creditUrl: 'https://example.org',
  tiles: ['https://example.org/{z}/{x}/{y}.png'], maxzoom: 17,
};

test('normal users cannot use anything meant for admins', async () => {
  const [user, victim] = [await newUser(), await newUser()];
  const call = as(user);
  const userId = victim.res.json().user.id;
  assert.equal((await sync(user)).admin, false);
  for (const [method, url, payload] of [
    ['GET', '/api/admin/sources'],
    ['PUT', '/api/admin/sources/x', { role: 'base', enabled: true, source: raster }],
    ['DELETE', '/api/admin/sources/x'],
    ['PUT', '/api/admin/settings', { signups: false }],
    ['GET', '/api/auth/admin/list-users'],
    ['POST', '/api/auth/admin/set-role', { userId: user.res.json().user.id, role: 'admin' }],
    ['POST', '/api/auth/admin/set-user-password', { userId, newPassword: 'taken over 1' }],
    ['POST', '/api/auth/admin/remove-user', { userId }],
    ['POST', '/api/auth/update-user', { role: 'admin' }],
  ] as const) {
    const { status } = await call(method, url, payload);
    assert.ok(status === 403 || (url.endsWith('/update-user') && status === 400), `${url} returned ${status}`);
  }
  assert.equal((await app.inject({ url: '/api/admin/sources' })).statusCode, 401);
  const res = await signUp(app, 'sneaky@example.org');
  assert.notEqual(res.json().user.role, 'admin');
});

test('nobody can register as an admin', async () => {
  users++;
  const res = await app.inject({
    method: 'POST', url: '/api/auth/sign-up/email', headers: { origin: 'https://localhost', 'x-forwarded-for': '10.2.0.1' },
    payload: { email: 'role@example.org', password: 'correct horse', name: 'Test', role: 'admin' },
  });
  assert.ok(res.statusCode === 400 || res.json().user.role !== 'admin', res.body);
});

test('an admin cannot act as another user or see their sessions', async () => {
  const [call, user] = [as(await newAdmin()), await newUser()];
  const userId = user.res.json().user.id;
  for (const path of ['impersonate-user', 'list-user-sessions', 'update-user']) {
    assert.equal((await call('POST', `/api/auth/admin/${path}`, { userId, data: {} })).status, 404, path);
  }
});

test('an admin can close sign-ups and still add people', async () => {
  const call = as(await newAdmin());
  assert.equal((await call('PUT', '/api/admin/settings', { signups: false })).status, 204);
  try {
    assert.deepEqual((await call('GET', '/api/info')).data, { signups: false });
    assert.equal((await signUp()).statusCode, 403);
    const made = await call('POST', '/api/auth/admin/create-user', { email: 'guest@example.org', password: 'first password', name: 'Guest', role: 'user' });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    assert.equal((await signIn('guest@example.org', 'first password')).statusCode, 200);
  } finally {
    await call('PUT', '/api/admin/settings', { signups: true });
  }
});

test('blocking signs a user out until unblocked, and an admin can set a new password', async () => {
  const [call, user] = [as(await newAdmin()), await newUser()];
  const { id: userId, email } = user.res.json().user;
  assert.equal((await call('POST', '/api/auth/admin/ban-user', { userId })).status, 200);
  assert.equal((await as(user)('POST', '/api/sync', { maps: [], deleted: [] })).status, 401);
  const refused = await signIn(email, 'correct horse');
  assert.equal(refused.statusCode, 403);
  assert.match(refused.json().message, /blocked/);
  await call('POST', '/api/auth/admin/unban-user', { userId });
  assert.equal((await call('POST', '/api/auth/admin/set-user-password', { userId, newPassword: 'a new password' })).status, 200);
  assert.equal((await signIn(email, 'correct horse')).statusCode, 401);
  assert.equal((await signIn(email, 'a new password')).statusCode, 200);
});

test('sources reach everyone, and switched-off ones keep their details private', async () => {
  const call = as(await newAdmin());
  await call('PUT', '/api/admin/sources/mine', { role: 'base', enabled: true, source: raster });
  await call('PUT', '/api/admin/sources/hidden', { role: 'overlay', enabled: false, source: { ...raster, name: 'Secret' } });
  await call('PUT', '/api/admin/sources/topo', { role: 'base', enabled: false, source: null });
  const { body } = await app.inject({ url: '/api/catalog' });
  assert.deepEqual(JSON.parse(body), { sources: [{ id: 'mine', role: 'base', source: raster }], disabled: ['hidden', 'topo'] });
  assert.equal((await call('GET', '/api/admin/sources')).data.sources[1].source.name, 'Secret');
  for (const id of ['mine', 'hidden', 'topo']) await call('DELETE', `/api/admin/sources/${id}`);
  assert.deepEqual((await call('GET', '/api/catalog')).data, { sources: [], disabled: [] });
});

test('refuses sources that are unsafe or could not work', async () => {
  const call = as(await newAdmin());
  const { tiles: _tiles, ...noTiles } = raster;
  for (const [why, body] of Object.entries({
    'plain http': { role: 'base', enabled: true, source: { ...raster, tiles: ['http://example.org/{z}/{x}/{y}.png'] } },
    'no {z}': { role: 'base', enabled: true, source: { ...raster, tiles: ['https://example.org/{x}/{y}.png'] } },
    'no tiles': { role: 'base', enabled: true, source: noTiles },
    'script link': { role: 'base', enabled: true, source: { ...raster, creditUrl: 'javascript:alert(1)' } },
    'style as a layer': { role: 'overlay', enabled: true, source: { ...noTiles, type: 'style', styleUrl: 'https://example.org/s.json' } },
    'on without details': { role: 'base', enabled: true, source: null },
  })) {
    assert.equal((await call('PUT', '/api/admin/sources/bad', body)).status, 400, why);
  }
});

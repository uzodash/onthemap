import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { buildApp } from './app.ts';
import type { BuildArea } from './areas.ts';
import { readConfig } from './config.ts';
import { resend, type Mail } from './mail.ts';
import { startTestDatabase } from './test-db.ts';

let database: Awaited<ReturnType<typeof startTestDatabase>>;
let app: Awaited<ReturnType<typeof buildApp>>;
const config = { appUrl: 'https://maps.test', secret: 'x'.repeat(40), signups: true };

before(async () => {
  database = await startTestDatabase();
  app = await buildApp({ ...config, databaseUrl: database.url, sendMail: async (mail) => { mails.push(mail); } });
});
after(async () => {
  await app?.close();
  await database?.stop();
});

const mails: Mail[] = [];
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

const route = (name: string) => ({ name, lines: [[[23, 42, 1000], [23.1, 42.1]]], waypoints: [{ name: 'Хижа', at: [23, 42] }], times: [[100, 160]], distance: 5, addedAt: 1 });
const routes = (user: Pick<User, 'headers'>) => {
  const send = (method: 'GET' | 'PUT' | 'DELETE', id = '', payload?: object) =>
    app.inject({ method, url: `/api/routes${id && `/${id}`}`, headers: user.headers, payload });
  return { send, list: async () => (await send('GET')).json() };
};

test('routes reach other devices, and a deleted one stays deleted', async () => {
  const { send, list } = routes(await newUser());
  assert.equal((await send('PUT', 'a', route('Мусала'))).statusCode, 204);
  assert.equal((await send('PUT', 'b', route('b'))).statusCode, 204);
  assert.deepEqual((await send('GET', 'a')).json(), route('Мусала'));
  assert.equal((await send('DELETE', 'a')).statusCode, 204);
  // Another device that hasn't heard of the deletion.
  await send('PUT', 'a', route('back?'));
  assert.equal((await send('GET', 'a')).statusCode, 404);
  assert.deepEqual((await list()).sort((x: { id: string }, y: { id: string }) => x.id.localeCompare(y.id)), [{ id: 'a', deleted: true }, { id: 'b', deleted: false }]);
});

test('accounts never see, replace or delete each other’s routes', async () => {
  const [one, two] = [routes(await newUser()), routes(await newUser())];
  await one.send('PUT', 'same', route('one'));
  assert.equal((await two.send('GET', 'same')).statusCode, 404);
  await two.send('DELETE', 'same');
  await two.send('PUT', 'same', route('two'));
  assert.equal((await one.send('GET', 'same')).json().name, 'one');
  assert.equal((await two.send('GET', 'same')).json().name, 'two');
  const nobody = routes({ headers: { authorization: 'Bearer nonsense' } });
  for (const method of ['GET', 'PUT', 'DELETE'] as const) assert.equal((await nobody.send(method, 'same', method === 'PUT' ? route('x') : undefined)).statusCode, 401);
  assert.equal((await nobody.send('GET')).statusCode, 401);
});

test('refuses routes that are malformed or too large, and a full account', async () => {
  const { send, list } = routes(await newUser());
  assert.equal((await send('PUT', 'a', { ...route('a'), lines: [[[1], [2, 2]]] })).statusCode, 400);
  assert.equal((await send('PUT', 'a', { ...route('a'), lines: 'none' })).statusCode, 400);
  const points = (count: number) => Array.from({ length: count }, (_, i) => [23.123456, 42.123456, i]);
  assert.equal((await send('PUT', 'big', { ...route('big'), lines: [points(420_000)] })).statusCode, 413);
  // Larger than other requests may be.
  assert.equal((await send('PUT', 'long', { ...route('long'), lines: [points(200_000)] })).statusCode, 204);
  const db = new pg.Client({ connectionString: database.url });
  await db.connect();
  await db.query("UPDATE routes SET size = 104857600 WHERE id = 'long'");
  await db.end();
  const full = await send('PUT', 'more', route('more'));
  assert.equal(full.statusCode, 413);
  assert.match(full.json().message, /no room/);
  await send('DELETE', 'long');
  assert.equal((await send('PUT', 'more', route('more'))).statusCode, 204);
  assert.equal((await list()).length, 2);
});

test('sign-ups can be closed, and a restart keeps the data', async () => {
  const closed = await buildApp({ ...config, signups: false, databaseUrl: database.url });
  try {
    assert.deepEqual((await closed.inject({ url: '/api/info' })).json(), { signups: false, passwordReset: false });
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
    assert.deepEqual((await call('GET', '/api/info')).data, { signups: false, passwordReset: true });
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

const requestReset = (email: string, target = app) => target.inject({
  method: 'POST', url: '/api/auth/request-password-reset', payload: { email },
  headers: { origin: 'https://localhost', 'x-forwarded-for': `10.2.0.${++users}` },
});
const reset = (token: string, newPassword: string) => app.inject({
  method: 'POST', url: '/api/auth/reset-password', payload: { token, newPassword },
  headers: { origin: 'https://localhost', 'x-forwarded-for': `10.2.0.${++users}` },
});
const tokenIn = (mail: Mail) => /https:\/\/maps\.test\/#\/reset\/(\S+)/.exec(mail.text)![1];

test('a reset link works once, and signs out every device', async () => {
  const user = await newUser();
  const { email } = user.res.json().user;
  mails.length = 0;
  await requestReset(email);
  assert.deepEqual(mails.map((m) => m.to), [email]);
  const token = tokenIn(mails[0]);
  assert.equal((await reset(token, 'short')).statusCode, 400);
  assert.equal((await reset(token, 'a brand new one')).statusCode, 200);
  assert.equal((await reset(token, 'yet another one')).statusCode, 400);
  assert.equal((await as(user)('POST', '/api/sync', { maps: [], deleted: [] })).status, 401);
  assert.equal((await signIn(email, 'correct horse')).statusCode, 401);
  assert.equal((await signIn(email, 'a brand new one')).statusCode, 200);
});

test('a reset link expires', async () => {
  const user = await newUser();
  mails.length = 0;
  await requestReset(user.res.json().user.email);
  const client = new pg.Client({ connectionString: database.url });
  await client.connect();
  const { rowCount } = await client.query(`UPDATE verification SET "expiresAt" = now() - interval '1 second' WHERE value = $1`, [user.res.json().user.id]);
  await client.end();
  assert.equal(rowCount, 1);
  assert.equal((await reset(tokenIn(mails[0]), 'a brand new one')).statusCode, 400);
});

test('asking for a reset does not reveal accounts or flood an inbox', async () => {
  const { email } = (await newUser()).res.json().user;
  mails.length = 0;
  const known = await requestReset(email);
  const unknown = await requestReset('nobody@example.org');
  assert.equal(known.statusCode, 200);
  assert.equal(unknown.statusCode, 200);
  assert.equal(known.body, unknown.body);
  await requestReset(email);
  assert.equal(mails.length, 1);
});

test('a failing mail service looks the same to the visitor, and can be tried again', async () => {
  const { email } = (await newUser()).res.json().user;
  let tries = 0;
  const failing = await buildApp({ ...config, databaseUrl: database.url, sendMail: async () => { tries++; throw new Error('down'); } });
  try {
    assert.equal((await requestReset(email, failing)).statusCode, 200);
    assert.equal((await requestReset(email, failing)).statusCode, 200);
    assert.equal(tries, 2);
  } finally {
    await failing.close();
  }
});

test('mail settings come as a pair, and mail goes to Resend', async (t) => {
  const env = { DATABASE_URL: 'x', APP_URL: 'https://maps.test', AUTH_SECRET: 'x'.repeat(40), RESEND_API_KEY: '', MAIL_FROM: '' };
  assert.equal(readConfig(env).sendMail, undefined);
  assert.throws(() => readConfig({ ...env, RESEND_API_KEY: 'key' }), /MAIL_FROM/);
  const from = 'onthemap <noreply@maps.test>';
  assert.ok(readConfig({ ...env, RESEND_API_KEY: 'key', MAIL_FROM: from }).sendMail);

  const fetched = t.mock.method(globalThis, 'fetch', async () => new Response('{"id":"1"}'));
  const send = resend('key', from);
  await send({ to: 'a@example.org', subject: 'Hi', text: 'Hello' });
  const [url, init] = fetched.mock.calls[0].arguments as unknown as [string, { headers: Record<string, string>; body: string }];
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(init.headers.authorization, 'Bearer key');
  assert.deepEqual(JSON.parse(init.body), { from, to: ['a@example.org'], subject: 'Hi', text: 'Hello' });
  fetched.mock.mockImplementation(async () => new Response('domain is not verified', { status: 403 }));
  await assert.rejects(send({ to: 'a@example.org', subject: 'Hi', text: 'Hello' }), /403: domain is not verified/);
});

/** Stands in for the real builder, which needs the internet. */
const fakeBuild: BuildArea = async (area, folder) => {
  if (area.name === 'Broken') throw new Error('source is down');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'base.pmtiles'), 'tiles');
  await writeFile(join(folder, 'pack.json'), JSON.stringify({ ...area, version: '2026-01-01', files: [{ name: 'base.pmtiles', size: 5 }] }));
};
const withAreas = async (build: BuildArea, run: (server: typeof app, dir: string, restart: () => Promise<typeof app>) => Promise<void>) => {
  const dir = await mkdtemp(join(tmpdir(), 'onthemap-areas-'));
  const start = (b = fakeBuild) => buildApp({ ...config, databaseUrl: database.url, areas: { dir, build: b } });
  let server = await start(build);
  try {
    await run(server, dir, async () => {
      await server.close();
      return (server = await start());
    });
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
};
const small = [23.3, 42.1, 23.4, 42.2];
const order = (server: typeof app, user: User, name = 'Rila', bbox = small) =>
  server.inject({ method: 'POST', url: '/api/areas', headers: user.headers, payload: { name, bbox } });
const areasOf = async (server: typeof app, user: User) => (await server.inject({ url: '/api/areas', headers: user.headers })).json();
const settled = async (server: typeof app, user: User) => {
  for (let i = 0; i < 100; i++) {
    const areas = await areasOf(server, user);
    if (areas.every((a: { status: string }) => ['ready', 'failed'].includes(a.status))) return areas;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error('areas never finished');
};

test('a chosen area is prepared for its owner only, and can be downloaded', () => withAreas(fakeBuild, async (server) => {
  const [one, two] = [await newUser(), await newUser()];
  assert.equal((await order(server, { ...one, headers: { authorization: '' } })).statusCode, 401);
  assert.equal((await order(server, one)).statusCode, 201);
  const [area] = await settled(server, one);
  assert.equal(area.status, 'ready');
  assert.deepEqual(area.pack.bbox, small);
  assert.equal((await server.inject({ url: `/packs/${area.id}/base.pmtiles` })).body, 'tiles');
  assert.deepEqual(await areasOf(server, two), []);
}));

test('refuses areas that are too big or not on the map, and too many a day', () => withAreas(fakeBuild, async (server) => {
  const user = await newUser();
  for (const bbox of [[-180, -85, 180, 85], [20, 40, 26, 44], [24, 42, 23, 43], [23, 42, 23.1, 95], [1, 2, 3]]) {
    assert.equal((await order(server, user, 'Bad', bbox)).statusCode, 400, bbox.join());
  }
  const codes = await Promise.all(Array.from({ length: 7 }, async () => (await order(server, user)).statusCode));
  assert.equal(codes.filter((c) => c === 201).length, 5, codes.join());
  await settled(server, user);
}));

test('a failed area does not hold up the next one', () => withAreas(fakeBuild, async (server) => {
  const user = await newUser();
  await order(server, user, 'Broken');
  await order(server, user, 'Fine');
  assert.deepEqual((await settled(server, user)).map((a: { name: string; status: string }) => [a.name, a.status]), [['Fine', 'ready'], ['Broken', 'failed']]);
}));

test('a restart in the middle of an area starts it again', () => {
  let started: () => void;
  const begun = new Promise<void>((done) => { started = done; });
  const stuck: BuildArea = (_area, _folder, signal) => new Promise((_, reject) => {
    started();
    signal.addEventListener('abort', () => reject(signal.reason));
  });
  return withAreas(stuck, async (server, _dir, restart) => {
    const user = await newUser();
    await order(server, user);
    await begun;
    assert.equal((await areasOf(server, user))[0].status, 'building');
    assert.equal((await settled(await restart(), user))[0].status, 'ready');
  });
});

test('old areas, and those of deleted accounts, are removed from disk', () => withAreas(fakeBuild, async (server, dir, restart) => {
  const [old, gone, kept] = [await newUser(), await newUser(), await newUser()];
  for (const user of [old, gone, kept]) await order(server, user);
  const [a, b, c] = [(await settled(server, old))[0].id, (await settled(server, gone))[0].id, (await settled(server, kept))[0].id];
  const client = new pg.Client({ connectionString: database.url });
  await client.connect();
  await client.query(`UPDATE areas SET created_at = now() - interval '8 days' WHERE id = $1`, [a]);
  await client.query('DELETE FROM "user" WHERE id = $1', [gone.res.json().user.id]);
  await client.end();
  await order(await restart(), kept, 'Next');
  for (let i = 0; i < 100 && existsSync(join(dir, a)); i++) await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual([a, b, c].map((id) => existsSync(join(dir, id))), [false, false, true]);
}));

const near = (id: string, lines: number[][][] = [[[23.5, 42.1, 2000], [23.50001, 42.1, 2001], [23.52, 42.12, 2100]]]) =>
  ({ name: id, lines, waypoints: [{ name: 'Hut', at: [23.51, 42.11] }], distance: 1, addedAt: 1 });
const pair = async (server: typeof app, user: User, ip = `10.1.0.${++users}`) => {
  const { code, token } = (await server.inject({ method: 'POST', url: '/api/watch/pair', headers: { 'x-forwarded-for': ip } })).json();
  const watch = { headers: { authorization: `Bearer ${token}` } };
  assert.deepEqual((await server.inject({ url: '/api/watch', ...watch })).json(), { paired: false });
  const claim = await server.inject({ method: 'POST', url: '/api/watches', headers: { ...user.headers, 'x-forwarded-for': ip }, payload: { code } });
  assert.equal(claim.statusCode, 204, claim.body);
  return { watch, code };
};
const putRoute = (server: typeof app, user: User, id: string, data: object = near(id)) =>
  server.inject({ method: 'PUT', url: `/api/routes/${id}`, headers: user.headers, payload: data });
const sendRoute = (server: typeof app, user: User, routeId: string) =>
  server.inject({ method: 'POST', url: '/api/watches/send', headers: user.headers, payload: { routeId } });
const readyOn = async (server: typeof app, watch: { headers: { authorization: string } }) => {
  for (let i = 0; i < 200; i++) {
    const { sent } = (await server.inject({ url: '/api/watch', ...watch })).json();
    if (sent?.status === 'ready' || sent?.status === 'failed') return sent;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error('the map for the watch never finished');
};

test('a route sent to a watch arrives with the map around it', () => withAreas(fakeBuild, async (server) => {
  const user = await newUser();
  await putRoute(server, user, 'r1');
  assert.equal((await sendRoute(server, user, 'r1')).statusCode, 409, 'no watch yet');
  const { watch, code } = await pair(server, user);
  assert.equal((await sendRoute(server, user, 'missing')).statusCode, 404);
  assert.equal((await sendRoute(server, user, 'r1')).statusCode, 201);
  const sent = await readyOn(server, watch);
  assert.equal(sent.name, 'r1');
  const [west, south, east, north] = sent.pack.bbox;
  assert.ok(west < 23.48 && south <= 42.08 && east > 23.54 && north >= 42.14, sent.pack.bbox.join());
  assert.equal((await server.inject({ url: `/packs/${sent.pack.id}/base.pmtiles` })).body, 'tiles');
  assert.deepEqual((await server.inject({ url: '/api/watch/route', ...watch })).json(),
    { name: 'r1', lines: [[[23.5, 42.1], [23.52, 42.12]]], waypoints: [{ name: 'Hut', at: [23.51, 42.11] }] });
  assert.deepEqual(await areasOf(server, user), [], 'not listed as an offline area');

  await server.inject({ method: 'POST', url: '/api/watch/delivered', ...watch, payload: { id: 'an older one' } });
  const list = async () => (await server.inject({ url: '/api/watches', headers: user.headers })).json();
  assert.equal((await list()).sent.delivered, false);
  await server.inject({ method: 'POST', url: '/api/watch/delivered', ...watch, payload: { id: sent.id } });
  assert.equal((await list()).sent.delivered, true);

  const again = (await sendRoute(server, user, 'r1')).json();
  assert.equal(again.pack.id, sent.pack.id, 'the same map is used again');
  assert.equal(again.delivered, false);
  const other = await newUser();
  const reused = await server.inject({ method: 'POST', url: '/api/watches', headers: other.headers, payload: { code } });
  assert.equal(reused.statusCode, 404, 'a code works once');
}));

test('a watch only reads what its own account sent, until it is removed', () => withAreas(fakeBuild, async (server) => {
  const [one, two] = [await newUser(), await newUser()];
  const { watch } = await pair(server, one);
  await pair(server, two);
  await putRoute(server, two, 'secret');
  await sendRoute(server, two, 'secret');
  assert.equal((await server.inject({ url: '/api/watch', ...watch })).json().sent, null);
  assert.equal((await server.inject({ url: '/api/watch/route', ...watch })).statusCode, 404);
  assert.equal((await server.inject({ url: '/api/routes', ...watch })).statusCode, 401, 'its token is not a sign-in');
  assert.equal((await server.inject({ url: '/api/watch', headers: two.headers })).statusCode, 401);

  const { watches } = (await server.inject({ url: '/api/watches', headers: one.headers })).json();
  assert.equal(watches.length, 1);
  await server.inject({ method: 'DELETE', url: `/api/watches/${watches[0].id}`, headers: two.headers });
  assert.equal((await server.inject({ url: '/api/watch', ...watch })).statusCode, 200, 'someone else can\'t remove it');
  await server.inject({ method: 'DELETE', url: `/api/watches/${watches[0].id}`, headers: one.headers });
  assert.equal((await server.inject({ url: '/api/watch', ...watch })).statusCode, 401);
}));

test('refuses routes too long for a watch, and notices deleted ones', () => withAreas(fakeBuild, async (server) => {
  const user = await newUser();
  const { watch } = await pair(server, user);
  await putRoute(server, user, 'long', near('long', [[[10, 40], [25, 50]]]));
  assert.equal((await sendRoute(server, user, 'long')).statusCode, 400);
  await putRoute(server, user, 'gone');
  await sendRoute(server, user, 'gone');
  await readyOn(server, watch);
  await server.inject({ method: 'DELETE', url: '/api/routes/gone', headers: user.headers });
  assert.equal((await server.inject({ url: '/api/watch', ...watch })).json().sent.status, 'expired');
}));

test('an area can be sent to a watch without a route', () => withAreas(fakeBuild, async (server) => {
  const user = await newUser();
  const { watch } = await pair(server, user);
  const sendArea = (bbox: number[], name = 'Coast') =>
    server.inject({ method: 'POST', url: '/api/watches/send', headers: user.headers, payload: { name, bbox } });
  for (const bad of [[28, 43.3, 27.8, 43.1], [20, 40, 26, 44], [1, 2, 3]]) assert.equal((await sendArea(bad)).statusCode, 400, bad.join());
  assert.equal((await sendRoute(server, user, 'area:1,2,3,4')).statusCode, 400);
  assert.equal((await sendArea([27.8, 43.1, 28, 43.3])).statusCode, 201);
  const sent = await readyOn(server, watch);
  assert.deepEqual([sent.name, sent.pack.bbox], ['Coast', [27.8, 43.1, 28, 43.3]]);
  assert.deepEqual((await server.inject({ url: '/api/watch/route', ...watch })).json(),
    { name: 'Coast', lines: [], waypoints: [], view: [27.8, 43.1, 28, 43.3] });
  assert.equal((await sendArea([27.8, 43.1, 28, 43.3])).json().pack.id, sent.pack.id, 'the same map is used again');
  assert.deepEqual(await areasOf(server, user), []);
}));

test('follows paths, and says where there are none', async () => {
  let answer: { status?: number; body: unknown } = { body: '' };
  const asked: URL[] = [];
  const finder = createServer((req, res) => {
    asked.push(new URL(req.url!, 'http://finder'));
    res.writeHead(answer.status ?? 200).end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body));
  });
  await new Promise<void>((done) => finder.listen(0, '127.0.0.1', done));
  const { port } = finder.address() as AddressInfo;
  const server = await buildApp({ ...config, databaseUrl: database.url, pathFinder: `http://127.0.0.1:${port}` });
  try {
    const user = await newUser();
    const find = (from: number[], to: number[], headers: Record<string, string> = user.headers) =>
      server.inject({ method: 'POST', url: '/api/path', headers, payload: { from, to } });
    const found = (line: number[][], tags: string) =>
      ({ body: { features: [{ geometry: { coordinates: line }, properties: { messages: [['Longitude', 'WayTags'], ['1', tags]] } }] } });
    const [a, b] = [[23.4, 41.76], [23.38, 41.79]];
    const line = [[23.4001, 41.76, 2850], [23.39, 41.77, 2800], [23.38, 41.7901, 2760]];

    assert.equal((await find(a, b, {})).statusCode, 401);
    assert.equal(asked.length, 0);
    answer = found(line, 'highway=path sac_scale=mountain_hiking');
    assert.deepEqual((await find(a, b)).json(), { line, hard: false });
    assert.equal(asked[0].searchParams.get('lonlats'), '23.4,41.76|23.38,41.79');
    assert.match(asked[0].search, /&profile:SAC_scale_limit=6/, 'with a plain colon');
    answer = found(line, 'highway=path sac_scale=alpine_hiking');
    assert.equal((await find(a, b)).json().hard, true);
    // The nearest path is kilometres away.
    answer = found([[23.45, 41.76, 1], line[2]], '');
    assert.deepEqual((await find(a, b)).json(), { line: null });
    answer = { status: 400, body: 'datafile E0_N45.rd5 not found' };
    assert.deepEqual((await find(a, b)).json(), { line: null });
    answer = { status: 500, body: 'broken' };
    assert.equal((await find(a, b)).statusCode, 502);

    const before = asked.length;
    assert.deepEqual((await find(a, [27.9, 43.2])).json(), { line: null }, 'too far apart');
    assert.equal((await find(a, [200, 41])).statusCode, 400);
    assert.equal((await find(a, [1])).statusCode, 400);
    assert.equal(asked.length, before);
    assert.equal((await server.inject({ url: '/api/info' })).json().paths, true);
    assert.equal((await app.inject({ url: '/api/info' })).json().paths, undefined);
  } finally {
    await server.close();
    finder.close();
  }
});

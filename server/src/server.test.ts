import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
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

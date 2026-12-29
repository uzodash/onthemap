import { Capacitor } from '@capacitor/core';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

const native = Capacitor.isNativePlatform();

/** Set when the app is built for a server. The website instead uses the server it was loaded from. */
const configured = import.meta.env.VITE_SERVER_URL?.replace(/\/+$/, '');

/** Undefined in an app built without a server. Everything except accounts and sharing still works. */
export const SERVER: string | undefined = configured || (native ? undefined : globalThis.location?.origin);

/** Where offline packs come from: the server, or files bundled with the app. */
export const packsUrl = (path: string) =>
  new URL(`packs/${path}`, configured ? `${configured}/` : document.baseURI).href;

export interface Account {
  id: string;
  name: string;
  email: string;
  /** What the server said at the last sync. It checks again on every request. */
  admin?: boolean;
  /** Only in the apps. The website uses a cookie that scripts can't read. */
  token?: string;
  /** The server no longer accepts this sign-in. */
  expired?: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const ACCOUNT_KEY = 'onthemap.account.v1';
const listeners = new Set<() => void>();

function readAccount(): Account | undefined {
  try {
    const account = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null');
    return typeof account?.id === 'string' ? account : undefined;
  } catch {
    return undefined;
  }
}

let account = readAccount();

export const getAccount = () => account;

export function setAccount(next: Account | undefined) {
  account = next;
  if (next) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(next));
  else localStorage.removeItem(ACCOUNT_KEY);
  listeners.forEach((notify) => notify());
}

export function subscribeAccount(notify: () => void) {
  listeners.add(notify);
  return () => void listeners.delete(notify);
}

async function send(path: string, method: Method, body?: object, timeout = 20_000) {
  if (!SERVER) throw new ApiError(0, 'This app has no server');
  const headers: Record<string, string> = {};
  if (body) headers['content-type'] = 'application/json';
  if (account?.token) headers.authorization = `Bearer ${account.token}`;
  const res = await fetch(`${SERVER}/api/${path}`, {
    method, headers, body: body && JSON.stringify(body),
    credentials: native ? 'omit' : 'same-origin',
    signal: AbortSignal.timeout(timeout),
  });
  const data = await res.json().catch(() => undefined);
  if (!res.ok) throw new ApiError(res.status, data?.message ?? `The server returned ${res.status}`);
  return { data, res };
}

export async function call<T>(path: string, method: Method = 'GET', body?: object, timeout?: number): Promise<T> {
  try {
    return (await send(path, method, body, timeout)).data as T;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && account && !account.expired) {
      setAccount({ ...account, expired: true });
    }
    throw error;
  }
}

export interface ServerInfo {
  signups: boolean;
  /** Whether the server can send password reset emails. Missing on older servers. */
  passwordReset?: boolean;
  /** Set when people can choose their own offline areas. */
  areas?: { maxTiles: number };
  /** Set when routes can be sent to a watch. */
  watch?: boolean;
  /** Set when drawn routes can follow paths. */
  paths?: boolean;
}

/** Resolves to undefined where the site is hosted without a server. */
export async function serverInfo(): Promise<ServerInfo | undefined> {
  const { data } = await send('info', 'GET');
  return typeof data?.signups === 'boolean' ? data : undefined;
}

export async function authenticate(kind: 'sign-in' | 'sign-up', form: { email: string; password: string; name?: string }) {
  const { data, res } = await send(`auth/${kind}/email`, 'POST', form);
  const { id, name, email } = data.user;
  return { id, name, email, ...(native && { token: res.headers.get('set-auth-token') ?? undefined }) } as Account;
}

/** Also signs out every other device. */
export async function changePassword(currentPassword: string, newPassword: string) {
  const { res } = await send('auth/change-password', 'POST', { currentPassword, newPassword, revokeOtherSessions: true });
  // The old token stopped working together with the other devices.
  const token = res.headers.get('set-auth-token');
  if (native && token && account) setAccount({ ...account, token });
}

/** Words for the user, whatever went wrong. */
export const explain = (error: unknown) =>
  error instanceof ApiError && error.status > 0 && error.status < 500
    ? error.status === 429 ? 'Too many attempts. Wait a minute and try again.' : error.message
    : 'Could not reach the server. Check your connection and try again.';

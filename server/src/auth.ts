import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { getMigrations } from 'better-auth/db/migration';
import { admin, bearer } from 'better-auth/plugins';
import type { Pool } from 'pg';
import { NATIVE_ORIGINS, type Config } from './config.ts';
import { signupsOpen } from './settings.ts';

/** Would let an admin act as another user, which nothing here needs. */
const DISABLED = ['/admin/impersonate-user', '/admin/stop-impersonating', '/admin/list-user-sessions', '/admin/update-user'];

/** At most one reset email per account in this time, so nobody can flood an inbox or use up the mail allowance. */
const RESET_MAIL_PAUSE = 2 * 60_000;

function resetMailer(config: Config, logError: (error: unknown, message: string) => void) {
  const { sendMail } = config;
  if (!sendMail) return undefined;
  const lastSent = new Map<string, number>();
  return async ({ user, token }: { user: { id: string; email: string }; token: string }) => {
    if (Date.now() - (lastSent.get(user.id) ?? -Infinity) < RESET_MAIL_PAUSE) return;
    lastSent.set(user.id, Date.now());
    // Not awaited: a slower answer would reveal that the account exists.
    void sendMail({
      to: user.email,
      subject: 'Reset your onthemap password',
      // The part after # never reaches a server, so the token stays out of logs.
      // No name in the text: anyone can register someone else's address under a misleading name.
      text: `Someone asked to reset the password of your onthemap account.

Choose a new password here. The link works once, for one hour:
${config.appUrl}/#/reset/${token}

If it wasn't you, ignore this email. Your password stays the same.
`,
    }).catch((error) => {
      lastSent.delete(user.id);
      logError(error, 'could not send a password reset email');
    });
  };
}

export function createAuth(pool: Pool, config: Config, logError: (error: unknown, message: string) => void) {
  return betterAuth({
    database: pool,
    baseURL: config.appUrl,
    basePath: '/api/auth',
    secret: config.secret,
    trustedOrigins: [config.appUrl, ...NATIVE_ORIGINS],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      sendResetPassword: resetMailer(config, logError),
      resetPasswordTokenExpiresIn: 60 * 60,
      // Whoever knew the old password is signed out too.
      revokeSessionsOnPasswordReset: true,
      async onPasswordReset({ user }) {
        // Links from earlier emails must not work any more either.
        await pool.query(`DELETE FROM verification WHERE value = $1 AND identifier LIKE 'reset-password:%'`, [user.id]);
      },
    },
    disabledPaths: DISABLED,
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-up/email' && !(await signupsOpen(pool, config))) {
          throw new APIError('FORBIDDEN', { message: 'New accounts are closed. Ask an admin to make one for you.' });
        }
      }),
    },
    session: { expiresIn: 60 * 60 * 24 * 90, updateAge: 60 * 60 * 24 },
    user: { deleteUser: { enabled: true } },
    // The apps can't use cookies, because their pages come from another origin.
    plugins: [bearer(), admin({ bannedUserMessage: 'This account is blocked. Ask an admin for help.' })],
    rateLimit: { enabled: true },
    advanced: { ipAddress: { ipAddressHeaders: ['x-client-ip'] } },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;

export async function migrate(auth: Auth, pool: Pool) {
  await (await getMigrations(auth.options)).runMigrations();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS maps (
      user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      id text NOT NULL,
      -- null once deleted; the row stays so other devices learn about the deletion
      recipe jsonb,
      updated_at bigint NOT NULL,
      share_token text UNIQUE,
      PRIMARY KEY (user_id, id)
    );
    -- data is the route as JSON text, or NULL once deleted.
    CREATE TABLE IF NOT EXISTS routes (
      user_id text NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
      id text NOT NULL,
      data text,
      size integer NOT NULL,
      PRIMARY KEY (user_id, id)
    );
    CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value jsonb NOT NULL);
    -- Map sources added by admins, and changes to the ones built into the app.
    CREATE TABLE IF NOT EXISTS sources (
      id text PRIMARY KEY,
      role text NOT NULL,
      enabled boolean NOT NULL,
      -- null for a built-in source that is only switched off
      source jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS areas (
      id text PRIMARY KEY,
      user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      name text NOT NULL,
      bbox jsonb NOT NULL,
      -- waiting, building, ready or failed
      status text NOT NULL DEFAULT 'waiting',
      -- what the app needs for the download, once ready
      pack jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    -- Set for maps made for a watch: the route, or "area:" and its corners. They are not offered as offline areas.
    ALTER TABLE areas ADD COLUMN IF NOT EXISTS route_id text;
    CREATE TABLE IF NOT EXISTS watches (
      id text PRIMARY KEY,
      token_hash text NOT NULL UNIQUE,
      -- shown on the watch until someone enters it in their account
      code text UNIQUE,
      expires_at timestamptz NOT NULL,
      user_id text REFERENCES "user"(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      seen_at timestamptz
    );
    -- The last route each account sent to its watches.
    CREATE TABLE IF NOT EXISTS watch_sends (
      user_id text PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
      id text NOT NULL,
      route_id text NOT NULL,
      area_id text NOT NULL,
      delivered boolean NOT NULL DEFAULT false
    );`);
}

import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { getMigrations } from 'better-auth/db/migration';
import { admin, bearer } from 'better-auth/plugins';
import type { Pool } from 'pg';
import { NATIVE_ORIGINS, type Config } from './config.ts';
import { signupsOpen } from './settings.ts';

/** Would let an admin act as another user, which nothing here needs. */
const DISABLED = ['/admin/impersonate-user', '/admin/stop-impersonating', '/admin/list-user-sessions', '/admin/update-user'];

export function createAuth(pool: Pool, config: Config) {
  return betterAuth({
    database: pool,
    baseURL: config.appUrl,
    basePath: '/api/auth',
    secret: config.secret,
    trustedOrigins: [config.appUrl, ...NATIVE_ORIGINS],
    emailAndPassword: { enabled: true, minPasswordLength: 10 },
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
    CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value jsonb NOT NULL);
    -- Map sources added by admins, and changes to the ones built into the app.
    CREATE TABLE IF NOT EXISTS sources (
      id text PRIMARY KEY,
      role text NOT NULL,
      enabled boolean NOT NULL,
      -- null for a built-in source that is only switched off
      source jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );`);
}

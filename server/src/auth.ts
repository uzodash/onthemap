import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';
import { bearer } from 'better-auth/plugins';
import type { Pool } from 'pg';
import { NATIVE_ORIGINS, type Config } from './config.ts';

export function createAuth(pool: Pool, config: Config) {
  return betterAuth({
    database: pool,
    baseURL: config.appUrl,
    basePath: '/api/auth',
    secret: config.secret,
    trustedOrigins: [config.appUrl, ...NATIVE_ORIGINS],
    emailAndPassword: { enabled: true, minPasswordLength: 10, disableSignUp: !config.signups },
    session: { expiresIn: 60 * 60 * 24 * 90, updateAge: 60 * 60 * 24 },
    user: { deleteUser: { enabled: true } },
    // The apps can't use cookies, because their pages come from another origin.
    plugins: [bearer()],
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
    )`);
}

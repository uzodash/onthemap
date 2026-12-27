import type { Pool } from 'pg';
import type { Config } from './config.ts';

export async function signupsOpen(pool: Pool, config: Config): Promise<boolean> {
  const { rows } = await pool.query<{ value: boolean }>("SELECT value FROM settings WHERE key = 'signups'");
  return rows[0]?.value ?? config.signups;
}

export const setSignups = (pool: Pool, open: boolean) =>
  pool.query(
    "INSERT INTO settings VALUES ('signups', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    [JSON.stringify(open)],
  );

export interface Config {
  databaseUrl: string;
  /** Public address of the site, for example https://maps.example.org */
  appUrl: string;
  secret: string;
  /** Whether anyone may register, until an admin changes it in the admin panel. */
  signups: boolean;
  /** Folder with the built website, or undefined to serve only the API. */
  webDir?: string;
  /** Folder with offline packs, or undefined to offer none. */
  packsDir?: string;
}

/** Where pages inside the Android and iOS apps are served from. */
export const NATIVE_ORIGINS = ['https://localhost', 'capacitor://localhost'];

export function readConfig(env: NodeJS.ProcessEnv): Config {
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`Set ${name}. See server/README.md.`);
    return value;
  };
  const secret = need('AUTH_SECRET');
  if (secret.length < 32) throw new Error('AUTH_SECRET must be at least 32 characters');
  return {
    databaseUrl: need('DATABASE_URL'),
    appUrl: new URL(need('APP_URL')).origin,
    secret,
    signups: env.SIGNUPS !== 'closed',
    webDir: env.WEB_DIR,
    packsDir: env.PACKS_DIR,
  };
}

// Runs the API with a temporary database: node src/dev.ts. Everything is lost when it stops.
import { buildApp } from './app.ts';
import { buildInProcess } from './areas.ts';
import { startTestDatabase } from './test-db.ts';

const database = await startTestDatabase();
const app = await buildApp({
  databaseUrl: database.url,
  appUrl: process.env.APP_URL ?? 'http://localhost:5173',
  secret: 'development-only-secret-development',
  signups: true,
  webDir: process.env.WEB_DIR,
  areas: { dir: process.env.AREAS_DIR ?? 'node_modules/.cache/areas', build: buildInProcess },
  pathFinder: process.env.BROUTER_URL,
  // Shows the emails here instead of sending them.
  sendMail: async (mail) => console.log(`MAIL to ${mail.to}: ${mail.subject}\n${mail.text}`),
  packsDir: process.env.PACKS_DIR ?? '../public/packs',
}, { logger: true });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(database.stop).then(() => process.exit(0)));
}
// For src/make-admin.ts and database tools.
console.log(`DATABASE_URL=${database.url}`);
await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? 3000) });

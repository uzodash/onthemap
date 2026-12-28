import EmbeddedPostgres from 'embedded-postgres';
import { randomUUID } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';

const freePort = () => new Promise<number>((done) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address() as AddressInfo;
    server.close(() => done(port));
  });
});

/** A real Postgres that exists only while a test or development server runs. */
export async function startTestDatabase() {
  const port = await freePort();
  const postgres = new EmbeddedPostgres({
    // Not the system temp folder: Postgres fails there on Windows machines with unusual permissions.
    databaseDir: join(import.meta.dirname, '../node_modules/.cache', `test-db-${randomUUID()}`),
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
    // Without worker processes. On Windows one can outlive the database, and then the tests never end.
    postgresFlags: ['-c', 'io_method=sync'],
    port, user: 'postgres', password: 'test', persistent: false,
    onLog: () => {}, onError: () => {},
  });
  await postgres.initialise();
  await postgres.start();
  return { url: `postgres://postgres:test@127.0.0.1:${port}/postgres`, stop: () => postgres.stop() };
}

import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyRequest } from 'fastify';
import { resolve } from 'node:path';
import pg from 'pg';
import { MAX_TILES, areaRoutes } from './areas.ts';
import { createAuth, migrate } from './auth.ts';
import { NATIVE_ORIGINS, type Config } from './config.ts';
import { mapRoutes } from './maps.ts';
import { pathRoutes } from './paths.ts';
import { routeRoutes } from './routes.ts';
import { signupsOpen } from './settings.ts';
import { sourceRoutes } from './sources.ts';
import { watchRoutes } from './watch.ts';

export async function buildApp(config: Config, options: { logger?: boolean } = {}) {
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 4 * 1024 * 1024,
    // Believe the reverse proxy directly in front of the app about who the client is, and nobody further away.
    trustProxy: (_address: string, hop: number) => hop === 0,
  });
  // Without a listener, a dropped database connection would stop the server.
  pool.on('error', (error) => app.log.error(error, 'database connection lost'));
  app.addHook('onClose', () => pool.end());

  const auth = createAuth(pool, config, (error, message) => app.log.error(error, message));
  await migrate(auth, pool);

  await app.register(cors, {
    origin: NATIVE_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['content-type', 'authorization'],
    exposedHeaders: ['set-auth-token'],
  });
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute', allowList: (request) => !request.url.startsWith('/api/') });
  const secure = config.appUrl.startsWith('https:');
  app.addHook('onRequest', async (request, reply) => {
    // A tunnel passes on plain HTTP visits too. Send them to HTTPS before anyone types a password.
    if (secure && request.headers['x-forwarded-proto'] === 'http') {
      // Joined as text: new URL() would let a path like //other.site choose the host.
      return reply.redirect(config.appUrl + (request.url.startsWith('/') ? request.url : '/'), 308);
    }
  });
  app.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    if (secure) reply.header('strict-transport-security', 'max-age=31536000');
  });

  const authHeaders = (request: FastifyRequest) => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
    }
    // Overwrites anything the client sent under this name.
    headers.set('x-client-ip', request.ip);
    headers.delete('content-length');
    return headers;
  };

  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    async handler(request, reply) {
      const response = await auth.handler(new Request(new URL(request.url, config.appUrl), {
        method: request.method,
        headers: authHeaders(request),
        body: request.body === undefined || request.body === null ? undefined : JSON.stringify(request.body),
      }));
      reply.code(response.status);
      response.headers.forEach((value, name) => {
        if (name !== 'set-cookie' && !name.startsWith('access-control-')) reply.header(name, value);
      });
      for (const cookie of response.headers.getSetCookie()) reply.header('set-cookie', cookie);
      return reply.send(await response.text());
    },
  });

  const signedIn = async (request: FastifyRequest) => {
    const session = await auth.api.getSession({ headers: authHeaders(request) });
    if (!session) throw Object.assign(new Error('Sign in first'), { statusCode: 401 });
    return { id: session.user.id, admin: session.user.role === 'admin' };
  };
  mapRoutes(app, pool, signedIn);
  routeRoutes(app, pool, signedIn);
  sourceRoutes(app, pool, async (request) => {
    if (!(await signedIn(request)).admin) throw Object.assign(new Error('Only admins can do this'), { statusCode: 403 });
  });

  if (config.pathFinder) pathRoutes(app, config.pathFinder, signedIn);
  if (config.areas) {
    const build = await areaRoutes(app, pool, resolve(config.areas.dir), config.areas.build, signedIn);
    watchRoutes(app, pool, signedIn, build);
  }

  app.get('/api/info', async () => {
    return { signups: await signupsOpen(pool, config), passwordReset: !!config.sendMail, areas: config.areas ? { maxTiles: MAX_TILES } : undefined, watch: config.areas ? true : undefined, paths: config.pathFinder ? true : undefined };
  });

  const packDirs = [config.packsDir, config.areas?.dir].filter((dir) => dir !== undefined).map((dir) => resolve(dir));
  if (packDirs.length > 0) {
    await app.register(fastifyStatic, { root: packDirs, prefix: '/packs/', decorateReply: false });
  }
  if (config.webDir) {
    await app.register(fastifyStatic, {
      root: resolve(config.webDir),
      setHeaders(reply, path) {
        // Built files have a hash in their name, so they never change.
        if (/[\\/]assets[\\/]/.test(path)) reply.header('cache-control', 'public, max-age=31536000, immutable');
      },
    });
  }
  return app;
}

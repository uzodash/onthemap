import { buildApp } from './app.ts';
import { readConfig } from './config.ts';

const app = await buildApp(readConfig(process.env), { logger: true });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3000) });

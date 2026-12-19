import { buildApp } from './app';
import { integer } from './config';

const { app } = await buildApp();
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    void app.close();
  });
try {
  await app.listen({
    port: integer(process.env.PORT, 3000, 65535),
    host: process.env.HOST ?? '0.0.0.0',
  });
} catch (error) {
  app.log.error(error);
  await app.close();
  process.exitCode = 1;
}

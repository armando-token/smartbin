import { buildApiApp } from './app.js';

async function main(): Promise<void> {
  const { app, config } = await buildApiApp();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Shutting down VeriWaste API');
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during API shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ host: config.host, port: config.port });
  console.log(`[api] Listening on http://${config.host}:${config.port}`);
}

main().catch((err) => {
  console.error('[api] Fatal startup error:', err);
  process.exit(1);
});

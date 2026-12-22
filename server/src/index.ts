import { createServer } from 'node:http';
import { loadServerConfig } from './config.ts';
import { MemoryRepository } from './db/MemoryRepository.ts';
import { MySqlRepository } from './db/MySqlRepository.ts';
import type { PlayerRepository } from './db/repository.ts';
import { RateLimiter } from './http/rateLimit.ts';
import { createHttpRouter } from './http/router.ts';
import { RoomManager } from './rooms/RoomManager.ts';
import { WsServer } from './ws/WsServer.ts';

async function main(): Promise<void> {
  const config = loadServerConfig();

  const repo: PlayerRepository =
    config.dbDriver === 'mysql'
      ? new MySqlRepository({
          host: config.dbHost,
          port: config.dbPort,
          user: config.dbUser,
          password: config.dbPassword,
          database: config.dbName,
          allowPublicKeyRetrieval: config.dbAllowPublicKeyRetrieval,
        })
      : new MemoryRepository();

  await repo.init();
  console.log(`[db] Initialized driver="${config.dbDriver}"`);

  const rateLimiter = new RateLimiter({
    maxRequests: 60,
    windowMs: 60_000,
  });

  const roomManager = new RoomManager();

  const router = createHttpRouter({
    config,
    repo,
    rateLimiter,
    getActiveRoomsCount: () => roomManager.getActiveRoomCount(),
  });

  const server = createServer((req, res) => {
    void router(req, res);
  });

  const wsServer = new WsServer({
    server,
    repo,
    roomManager,
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  console.log(
    `[server] Rock n' Roll Racing backend listening on http://${config.host}:${config.port} (WS: /ws)`,
  );

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[server] Received ${signal}, starting graceful shutdown...`);

    const forceExitTimer = setTimeout(() => {
      console.error('[server] Graceful shutdown timed out, forcing exit.');
      process.exit(1);
    }, 4500);
    forceExitTimer.unref();

    try {
      await wsServer.shutdown();
      roomManager.shutdown();
      rateLimiter.dispose();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await repo.close();
      console.log('[server] Shutdown complete.');
      process.exit(0);
    } catch (err: unknown) {
      console.error('[server] Error during shutdown:', err);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

main().catch((err: unknown) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});

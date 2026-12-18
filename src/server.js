import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { connectToMongo } from './db.js';
import { connectToRedis } from './redis.js';

async function main() {
  const config = loadConfig();

  const { client: mongoClient, db, products } = await connectToMongo(
    config.mongoUri,
    config.mongoDb,
  );

  let redis;
  try {
    redis = await connectToRedis(config.redisUrl);
  } catch (error) {
    await mongoClient.close().catch(() => {});
    throw error;
  }

  const app = createApp({
    db,
    products,
    redis,
    cacheTtlSeconds: config.cacheTtlSeconds,
    dummyJsonUrl: config.dummyJsonUrl,
  });

  const server = app.listen(config.port, () => {
    console.log(`API démarrée sur http://localhost:${config.port}`);
    console.log(`MongoDB connecté (base "${config.mongoDb}") et Redis connecté.`);
  });

  let closing = false;

  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;

    console.log(`\n${signal} reçu, arrêt en cours...`);

    await new Promise((resolve) => server.close(resolve));
    if (redis.isOpen) await redis.quit().catch(() => {});
    await mongoClient.close().catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error(`Échec du démarrage : ${error.stack || error.message}`);
  process.exit(1);
});

import express from 'express';
import { createProductsCache } from './cache.js';
import { createProductsRouter } from './routes/products.js';
import { createSeedRouter } from './routes/seed.js';

export function createApp({
  db,
  products,
  redis = null,
  cacheTtlSeconds = 60,
  dummyJsonUrl = 'https://dummyjson.com/products',
  fetchImpl = globalThis.fetch,
  logger = console,
}) {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json());

  app.get('/health', async (req, res) => {
    let mongo = 'down';

    try {
      await db.command({ ping: 1 });
      mongo = 'up';
    } catch (error) {
      logger.warn(`[health] MongoDB indisponible : ${error.message}`);
    }

    const redisStatus = redis && redis.isReady ? 'up' : 'down';
    const status = mongo !== 'up' ? 'unavailable' : redisStatus === 'up' ? 'ok' : 'degraded';

    return res.status(mongo === 'up' ? 200 : 503).json({
      status,
      mongo,
      redis: redisStatus,
    });
  });

  app.use(
    '/seed/products',
    createSeedRouter({ products, redis, dummyJsonUrl, fetchImpl, logger }),
  );

  app.use(
    '/products',
    createProductsCache({ redis, ttlSeconds: cacheTtlSeconds, logger }),
    createProductsRouter({ products, redis, cacheTtlSeconds, logger }),
  );

  app.use((req, res) => {
    res.status(404).json({ error: 'Route introuvable' });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);

    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Corps de requête JSON invalide' });
    }

    logger.error(`[express] ${error.stack || error.message}`);
    return res.status(500).json({ error: 'Erreur interne du serveur' });
  });

  return app;
}

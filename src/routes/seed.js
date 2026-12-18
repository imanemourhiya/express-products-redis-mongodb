import { Router } from 'express';
import { invalidateProductsCache } from '../cache.js';
import { DummyJsonError } from '../services/dummyjson.js';
import { seedProductsFromDummyJson } from '../services/products.js';

export function createSeedRouter({
  products,
  redis = null,
  dummyJsonUrl,
  fetchImpl = globalThis.fetch,
  logger = console,
}) {
  const router = Router();

  const handleSeed = async (req, res) => {
    try {
      const result = await seedProductsFromDummyJson({
        productsCollection: products,
        dummyJsonUrl,
        fetchImpl,
      });

      const invalidated = await invalidateProductsCache(redis, logger);

      return res.status(200).json({
        message: 'Produits synchronisés depuis DummyJSON',
        ...result,
        cacheInvalidated: invalidated,
      });
    } catch (error) {
      if (error instanceof DummyJsonError) {
        logger.warn(`[seed] ${error.message}`);
        return res.status(502).json({
          error: 'Impossible de récupérer les produits depuis DummyJSON',
          details: error.message,
        });
      }

      logger.error(`[seed] ${error.stack || error.message}`);
      return res.status(500).json({ error: 'Erreur interne du serveur' });
    }
  };

  router.get('/', handleSeed);
  router.post('/', handleSeed);

  return router;
}

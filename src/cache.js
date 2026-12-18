import { performance } from 'node:perf_hooks';

const PRODUCTS_CACHE_PATTERN = '/products*';

export function elapsedMs(start) {
  return Number((performance.now() - start).toFixed(3));
}

export function sendProductsResponse(res, status, payload) {
  const duration = elapsedMs(res.locals.cacheStart ?? performance.now());

  return res.status(status).json({
    ...payload,
    cache: res.locals.cacheStatus ?? 'MISS',
    duration,
  });
}

/**
 * Cache Redis pour toutes les URL commençant par /products.
 * La clé Redis est l'URL complète, query string incluse (req.originalUrl).
 */
export function createProductsCache({ redis, ttlSeconds, logger = console }) {
  return async function productsCache(req, res, next) {
    res.locals.cacheStart = performance.now();
    res.locals.cacheStatus = 'MISS';

    if (req.method !== 'GET' || !redis || !redis.isReady) {
      return next();
    }

    const key = req.originalUrl;

    try {
      const cached = await redis.get(key);
      if (cached === null) return next();

      let payload;
      try {
        payload = JSON.parse(cached);
      } catch {
        await redis.del(key).catch(() => {});
        return next();
      }

      if (!payload || typeof payload !== 'object' || !Array.isArray(payload.products)) {
        await redis.del(key).catch(() => {});
        return next();
      }

      res.locals.cacheStatus = 'HIT';
      return res.status(200).json({
        ...payload,
        cache: 'HIT',
        duration: elapsedMs(res.locals.cacheStart),
      });
    } catch (error) {
      logger.warn(`[cache] Lecture Redis impossible pour ${key} : ${error.message}`);
      return next();
    }
  };
}

/**
 * Supprime les entrées /products* du cache après un seed.
 * SCAN est utilisé plutôt que KEYS pour ne pas bloquer Redis.
 */
export async function invalidateProductsCache(redis, logger = console) {
  if (!redis || !redis.isReady) return 0;

  let deleted = 0;

  try {
    for await (const keys of redis.scanIterator({
      MATCH: PRODUCTS_CACHE_PATTERN,
      COUNT: 100,
    })) {
      if (keys.length === 0) continue;
      deleted += await redis.del(keys);
    }
  } catch (error) {
    logger.warn(`[cache] Invalidation Redis impossible : ${error.message}`);
  }

  return deleted;
}

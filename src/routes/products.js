import { Router } from 'express';
import { sendProductsResponse } from '../cache.js';

export const DEFAULT_LIMIT = 30;
export const MAX_LIMIT = 200;
const INTEGER_PATTERN = /^\d+$/;

function parseIntegerParam(rawValue, { fallback, min, max, name }) {
  if (rawValue === undefined) return { value: fallback };

  if (typeof rawValue !== 'string' || !INTEGER_PATTERN.test(rawValue)) {
    return {
      error: `Le paramètre "${name}" doit être un entier compris entre ${min} et ${max}.`,
    };
  }

  const value = Number(rawValue);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    return {
      error: `Le paramètre "${name}" doit être un entier compris entre ${min} et ${max}.`,
    };
  }

  return { value };
}

export function parsePagination(query) {
  const limit = parseIntegerParam(query.limit, {
    fallback: DEFAULT_LIMIT,
    min: 1,
    max: MAX_LIMIT,
    name: 'limit',
  });
  if (limit.error) return { error: limit.error };

  const skip = parseIntegerParam(query.skip, {
    fallback: 0,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    name: 'skip',
  });
  if (skip.error) return { error: skip.error };

  return { limit: limit.value, skip: skip.value };
}

export function createProductsRouter({ products, redis, cacheTtlSeconds, logger = console }) {
  const router = Router();

  router.get('/', async (req, res) => {
    const pagination = parsePagination(req.query);

    if (pagination.error) {
      return sendProductsResponse(res, 400, { error: pagination.error });
    }

    const { limit, skip } = pagination;

    try {
      const [items, total] = await Promise.all([
        products
          .find({}, { projection: { _id: 0 } })
          .sort({ id: 1 })
          .skip(skip)
          .limit(limit)
          .toArray(),
        products.countDocuments({}),
      ]);

      const payload = { products: items, total, limit, skip };

      if (redis && redis.isReady) {
        try {
          await redis.set(req.originalUrl, JSON.stringify(payload), {
            expiration: { type: 'EX', value: cacheTtlSeconds },
          });
        } catch (error) {
          logger.warn(`[cache] Écriture Redis impossible pour ${req.originalUrl} : ${error.message}`);
        }
      }

      return sendProductsResponse(res, 200, payload);
    } catch (error) {
      logger.error(`[products] ${error.stack || error.message}`);
      return sendProductsResponse(res, 500, { error: 'Erreur interne du serveur' });
    }
  });

  return router;
}

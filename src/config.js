const parsePositiveInteger = (value, fallback, name) => {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`La variable d'environnement ${name} doit être un entier strictement positif.`);
  }
  return parsed;
};

export function loadConfig(env = process.env) {
  return {
    port: parsePositiveInteger(env.PORT, 3000, 'PORT'),
    mongoUri: env.MONGODB_URI || 'mongodb://127.0.0.1:27017',
    mongoDb: env.MONGODB_DB || 'products_api',
    redisUrl: env.REDIS_URL || 'redis://127.0.0.1:6379',
    cacheTtlSeconds: parsePositiveInteger(env.CACHE_TTL_SECONDS, 60, 'CACHE_TTL_SECONDS'),
    dummyJsonUrl: env.DUMMYJSON_URL || 'https://dummyjson.com/products',
  };
}

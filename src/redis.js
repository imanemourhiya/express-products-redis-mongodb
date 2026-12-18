import { createClient } from 'redis';

export async function connectToRedis(url, { logger = console } = {}) {
  const client = createClient({
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 5000,
      reconnectStrategy: (retries, cause) => {
        if (retries >= 10) {
          return new Error(`Redis injoignable : ${cause.message}`);
        }
        return Math.min(100 * 2 ** retries, 2000);
      },
    },
  });

  client.on('error', (error) => {
    logger.error(`[redis] ${error.message}`);
  });

  await client.connect();
  await client.ping();

  return client;
}

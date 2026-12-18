import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { connectToMongo } from '../src/db.js';
import { connectToRedis } from '../src/redis.js';

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const TEST_DB_NAME = process.env.MONGODB_TEST_DB || 'products_api_test';
const TEST_REDIS_URL = process.env.TEST_REDIS_URL || 'redis://127.0.0.1:6379/15';
const TEST_TTL_SECONDS = 45;

const silentLogger = {
  log() {},
  warn() {},
  error() {},
};

let mongo;
let redis;
let server;
let baseUrl;
let seededCount = 0;

async function getJson(path) {
  const response = await fetch(`${baseUrl}${path}`);
  return { response, body: await response.json() };
}

async function listProductsCacheKeys() {
  const keys = new Set();
  for await (const page of redis.scanIterator({ MATCH: '/products*', COUNT: 100 })) {
    for (const key of page) keys.add(key);
  }
  return [...keys];
}

before(async () => {
  mongo = await connectToMongo(MONGODB_URI, TEST_DB_NAME);
  await mongo.products.deleteMany({});

  redis = await connectToRedis(TEST_REDIS_URL, { logger: silentLogger });
  await redis.flushDb();

  const app = createApp({
    db: mongo.db,
    products: mongo.products,
    redis,
    cacheTtlSeconds: TEST_TTL_SECONDS,
    logger: silentLogger,
  });

  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
  if (redis?.isOpen) await redis.quit();
  if (mongo) {
    await mongo.products.deleteMany({});
    await mongo.client.close();
  }
});

test('GET /seed/products importe tous les produits DummyJSON dans MongoDB', async () => {
  const { response, body } = await getJson('/seed/products');

  assert.equal(response.status, 200);
  assert.ok(body.fetched > 0, 'au moins un produit doit être récupéré');
  assert.equal(body.inserted, body.fetched);
  assert.equal(body.skipped, 0);
  assert.equal(body.total, body.fetched);
  assert.equal(await mongo.products.countDocuments(), body.fetched);

  seededCount = body.fetched;
});

test('GET /products renvoie MISS au premier appel puis HIT depuis Redis', async () => {
  const path = '/products?limit=5&skip=2';

  const first = await getJson(path);
  assert.equal(first.response.status, 200);
  assert.equal(first.body.cache, 'MISS');
  assert.equal(typeof first.body.duration, 'number');
  assert.ok(Number.isFinite(first.body.duration) && first.body.duration >= 0);
  assert.equal(first.body.limit, 5);
  assert.equal(first.body.skip, 2);
  assert.equal(first.body.total, seededCount);
  assert.equal(first.body.products.length, 5);
  assert.ok(!('_id' in first.body.products[0]), 'le champ interne _id ne doit pas être exposé');

  assert.equal(await redis.exists(path), 1, 'la réponse doit être stockée sous la clé de l’URL');
  const ttl = await redis.ttl(path);
  assert.ok(ttl > 0 && ttl <= TEST_TTL_SECONDS, `TTL Redis inattendu : ${ttl}`);

  const second = await getJson(path);
  assert.equal(second.response.status, 200);
  assert.equal(second.body.cache, 'HIT');
  assert.equal(typeof second.body.duration, 'number');
  assert.ok(Number.isFinite(second.body.duration) && second.body.duration >= 0);
  assert.equal(second.body.limit, first.body.limit);
  assert.equal(second.body.skip, first.body.skip);
  assert.equal(second.body.total, first.body.total);
  assert.deepEqual(second.body.products, first.body.products);
});

test('GET /products applique limit=30 et skip=0 par défaut', async () => {
  const first = await getJson('/products');
  assert.equal(first.response.status, 200);
  assert.equal(first.body.cache, 'MISS');
  assert.equal(first.body.limit, 30);
  assert.equal(first.body.skip, 0);
  assert.equal(first.body.products.length, Math.min(30, seededCount));

  const ids = first.body.products.map((product) => product.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b), 'les produits doivent être triés par id');

  const second = await getJson('/products');
  assert.equal(second.body.cache, 'HIT');
  assert.deepEqual(second.body.products, first.body.products);
});

test('le cache est distinct pour chaque URL /products', async () => {
  const a = await getJson('/products?limit=2&skip=0');
  assert.equal(a.body.cache, 'MISS');

  const aAgain = await getJson('/products?limit=2&skip=0');
  assert.equal(aAgain.body.cache, 'HIT');

  const b = await getJson('/products?limit=2&skip=1');
  assert.equal(b.body.cache, 'MISS');
  assert.equal(b.body.skip, 1);
  assert.notDeepEqual(
    b.body.products.map((product) => product.id),
    a.body.products.map((product) => product.id),
  );

  const reordered = await getJson('/products?skip=0&limit=2');
  assert.equal(reordered.body.cache, 'MISS', 'l’ordre des paramètres fait partie de la clé de cache');

  const bAgain = await getJson('/products?limit=2&skip=1');
  assert.equal(bAgain.body.cache, 'HIT');
});

test('GET /products valide limit et skip et renvoie 400 sans mettre en cache', async () => {
  const invalidPaths = [
    '/products?limit=abc',
    '/products?limit=0',
    '/products?limit=201',
    '/products?limit=1&limit=2',
    '/products?limit=',
    '/products?skip=-1',
    '/products?skip=1.5',
    '/products?skip=abc',
  ];

  for (const path of invalidPaths) {
    const { response, body } = await getJson(path);
    assert.equal(response.status, 400, `${path} devrait renvoyer 400`);
    assert.equal(typeof body.error, 'string');
    assert.equal(body.cache, 'MISS');
    assert.equal(typeof body.duration, 'number');
    assert.equal(await redis.exists(path), 0, `${path} ne doit pas être mis en cache`);
  }
});

test('GET /products?skip au-delà du total renvoie une liste vide', async () => {
  const { response, body } = await getJson('/products?limit=10&skip=100000');
  assert.equal(response.status, 200);
  assert.equal(body.cache, 'MISS');
  assert.deepEqual(body.products, []);
  assert.equal(body.total, seededCount);
});

test('GET /seed/products est idempotent et invalide le cache /products', async () => {
  const keysBefore = await listProductsCacheKeys();
  assert.ok(keysBefore.length > 0, 'le cache doit contenir des entrées avant le second seed');
  assert.equal(await redis.exists('/products?limit=5&skip=2'), 1);

  const { response, body } = await getJson('/seed/products');
  assert.equal(response.status, 200);
  assert.equal(body.fetched, seededCount);
  assert.equal(body.inserted, 0, 'aucun doublon ne doit être inséré');
  assert.equal(body.skipped, seededCount);
  assert.equal(body.total, seededCount);
  assert.ok(body.cacheInvalidated > 0);
  assert.equal(await mongo.products.countDocuments(), seededCount);
  assert.equal((await listProductsCacheKeys()).length, 0, 'toutes les clés /products* doivent être supprimées');

  const afterSeed = await getJson('/products?limit=5&skip=2');
  assert.equal(afterSeed.body.cache, 'MISS', 'le cache doit être reconstruit après le seed');

  const hitAfterSeed = await getJson('/products?limit=5&skip=2');
  assert.equal(hitAfterSeed.body.cache, 'HIT');
});

test('GET /health indique l’état de MongoDB et Redis', async () => {
  const { response, body } = await getJson('/health');
  assert.equal(response.status, 200);
  assert.equal(body.status, 'ok');
  assert.equal(body.mongo, 'up');
  assert.equal(body.redis, 'up');
});

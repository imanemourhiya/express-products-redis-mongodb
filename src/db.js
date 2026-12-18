import { MongoClient } from 'mongodb';

export async function connectToMongo(uri, dbName) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();

  const db = client.db(dbName);
  await db.command({ ping: 1 });

  const products = db.collection('products');
  await products.createIndex(
    { id: 1 },
    { unique: true, name: 'uniq_product_id' },
  );

  return { client, db, products };
}

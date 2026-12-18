import { fetchAllDummyJsonProducts } from './dummyjson.js';

/**
 * Insère uniquement les produits absents de MongoDB.
 * $setOnInsert garantit qu'un produit déjà présent n'est jamais modifié.
 */
export async function seedProductsFromDummyJson({
  productsCollection,
  dummyJsonUrl,
  fetchImpl = globalThis.fetch,
}) {
  const items = await fetchAllDummyJsonProducts(dummyJsonUrl, { fetchImpl });

  if (items.length === 0) {
    return {
      fetched: 0,
      inserted: 0,
      skipped: 0,
      total: await productsCollection.countDocuments(),
    };
  }

  const operations = items.map((product) => {
    const { _id, ...document } = product;
    return {
      updateOne: {
        filter: { id: document.id },
        update: { $setOnInsert: document },
        upsert: true,
      },
    };
  });

  const result = await productsCollection.bulkWrite(operations, { ordered: false });

  return {
    fetched: items.length,
    inserted: result.upsertedCount,
    skipped: result.matchedCount,
    total: await productsCollection.countDocuments(),
  };
}

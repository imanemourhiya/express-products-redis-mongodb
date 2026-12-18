export class DummyJsonError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'DummyJsonError';
  }
}

/**
 * Récupère tous les produits DummyJSON page par page.
 * Le paramètre limit=0 n'est pas utilisé afin de ne pas dépendre de ce cas particulier.
 */
export async function fetchAllDummyJsonProducts(
  dummyJsonUrl,
  { fetchImpl = globalThis.fetch, pageSize = 100, timeoutMs = 15000 } = {},
) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('fetchImpl doit être une fonction');
  }

  const productsById = new Map();
  let skip = 0;
  let total = 0;
  let received = 0;

  do {
    const url = new URL(dummyJsonUrl);
    url.searchParams.set('limit', String(pageSize));
    url.searchParams.set('skip', String(skip));

    let response;
    try {
      response = await fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      throw new DummyJsonError(`Impossible de contacter DummyJSON : ${cause.message}`, { cause });
    }

    if (!response.ok) {
      throw new DummyJsonError(`DummyJSON a répondu avec le statut HTTP ${response.status}`);
    }

    let body;
    try {
      body = await response.json();
    } catch (cause) {
      throw new DummyJsonError('La réponse de DummyJSON n\'est pas un JSON valide', { cause });
    }

    if (!body || !Array.isArray(body.products)) {
      throw new DummyJsonError('Réponse DummyJSON invalide : le champ "products" est manquant');
    }

    if (Number.isInteger(body.total) && body.total >= 0) {
      total = body.total;
    } else {
      total = skip + body.products.length;
    }

    for (const product of body.products) {
      if (!product || product.id === undefined || product.id === null) {
        throw new DummyJsonError('Produit DummyJSON invalide : le champ "id" est manquant');
      }
      productsById.set(product.id, product);
    }

    received += body.products.length;

    if (body.products.length === 0) break;
    skip += body.products.length;
  } while (skip < total);

  if (received < total) {
    throw new DummyJsonError(
      `Réponse DummyJSON incomplète : ${received} produits reçus sur ${total} annoncés`,
    );
  }

  return [...productsById.values()];
}

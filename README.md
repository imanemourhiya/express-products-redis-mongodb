# API Produits - Express, MongoDB et Redis

Petite API Express qui importe les produits de [DummyJSON](https://dummyjson.com/products) dans MongoDB, les renvoie avec `limit` et `skip`, et met en cache les réponses de `/products` dans Redis.

## Installation et lancement

Prérequis : Node.js 20 ou plus, MongoDB sur `127.0.0.1:27017` et Redis sur `127.0.0.1:6379`.

```bash
npm install
npm start
```

L'API écoute sur `http://localhost:3000`. Variables facultatives : `PORT` (3000), `MONGODB_URI`, `MONGODB_DB` (`products_api`) et `REDIS_URL`.

## Exemples d'appels

### `GET /seed/products` : importer les produits

```bash
curl http://localhost:3000/seed/products
```

```json
{"message":"Produits importés depuis DummyJSON","total":194,"inserted":194,"skipped":0}
```

La route récupère tous les produits avec `https://dummyjson.com/products?limit=0`, garde ceux dont l'`id` n'existe pas encore dans MongoDB et les insère. Un deuxième appel renvoie `"inserted": 0` et `"skipped": 194` : aucun doublon n'est créé. Le cache de `/products` est vidé après l'import.

### `GET /products?limit=1&skip=0` : récupérer les produits

- `limit` : nombre de produits à renvoyer (`30` par défaut).
- `skip` : nombre de produits à ignorer (`0` par défaut).

```bash
curl "http://localhost:3000/products?limit=1&skip=0"
```

Premier appel (les données viennent de MongoDB) :

```json
{
  "products": [{ "id": 1, "title": "Essence Mascara Lash Princess", "category": "beauty", "price": 9.99 }],
  "total": 194,
  "limit": 1,
  "skip": 0,
  "cache": "MISS",
  "duration": 4
}
```

> Exemple simplifié : chaque produit contient aussi sa description, ses images, sa note, son stock, etc.

Second appel identique (les données viennent de Redis) : même réponse, avec `"cache": "HIT"` et une nouvelle valeur pour `"duration"`.

- `cache` : `"HIT"` si la réponse vient de Redis, `"MISS"` si elle vient de MongoDB.
- `duration` : durée de la requête en millisecondes (`Date.now() - start`).

## Explication du cache Redis

1. Un middleware s'exécute pour toutes les URL qui commencent par `/products`.
2. La clé Redis est l'URL complète : `/products`, `/products?limit=1&skip=0`, `/products?limit=10&skip=20`, etc. Chaque URL a donc sa propre entrée.
3. Si la clé existe, Redis renvoie la réponse : le middleware ajoute `cache: "HIT"` et `duration`, puis répond sans interroger MongoDB.
4. Si la clé n'existe pas, la route lit MongoDB, enregistre le résultat dans Redis pendant 60 secondes (`SET` avec expiration `EX 60`), puis répond avec `cache: "MISS"` et `duration`.
5. Après un seed, les clés `/products*` sont supprimées avec `KEYS /products*` puis `DEL` : le prochain appel relit MongoDB et remplit le cache.

Pour regarder le cache : `redis-cli KEYS '/products*'` et `redis-cli TTL '/products?limit=1&skip=0'`.

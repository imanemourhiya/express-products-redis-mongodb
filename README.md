# API Produits - Express, MongoDB et Redis

Petite API Express qui importe les produits de [DummyJSON](https://dummyjson.com/products) dans MongoDB, les renvoie avec une pagination `limit` / `skip` et met les réponses de `/products` en cache dans Redis.

## Prérequis

- Node.js 20 ou plus
- MongoDB lancé sur `127.0.0.1:27017`
- Redis lancé sur `127.0.0.1:6379`

## Installation

```bash
npm install
```

## Lancement

```bash
npm start
```

L'API écoute sur `http://localhost:3000`.

Variables d'environnement facultatives : `PORT` (3000), `MONGODB_URI` (`mongodb://127.0.0.1:27017`), `MONGODB_DB` (`products_api`) et `REDIS_URL` (`redis://127.0.0.1:6379`).

## Exemples d'appels

### 1. Importer les produits : `GET /seed/products`

```bash
curl http://localhost:3000/seed/products
```

```json
{
  "message": "Produits importés depuis DummyJSON",
  "total": 194,
  "inserted": 194,
  "skipped": 0
}
```

La route récupère tous les produits avec `https://dummyjson.com/products?limit=0`. Elle compare leurs `id` avec ceux déjà présents dans MongoDB et n'insère que les nouveaux. Un second appel donne `"inserted": 0` et `"skipped": 194` : aucun doublon n'est créé. Le cache de `/products` est vidé après l'import.

### 2. Récupérer les produits : `GET /products?limit=1&skip=0`

| Paramètre | Rôle | Valeur par défaut |
| --- | --- | --- |
| `limit` | Nombre de produits à renvoyer | `30` |
| `skip` | Nombre de produits à ignorer | `0` |

```bash
curl "http://localhost:3000/products?limit=1&skip=0"
```

Premier appel (les données viennent de MongoDB) :

```json
{
  "products": [
    {
      "id": 1,
      "title": "Essence Mascara Lash Princess",
      "category": "beauty",
      "price": 9.99
    }
  ],
  "total": 194,
  "limit": 1,
  "skip": 0,
  "cache": "MISS",
  "duration": 4
}
```

> Exemple simplifié : chaque produit contient aussi sa description, ses images, sa note, son stock, etc.

Second appel identique : la liste est la même, mais elle vient de Redis.

```json
{
  "products": ["... identiques au premier appel ..."],
  "total": 194,
  "limit": 1,
  "skip": 0,
  "cache": "HIT",
  "duration": 1
}
```

- `cache` vaut `"HIT"` si la réponse vient de Redis et `"MISS"` si elle vient de MongoDB.
- `duration` est la durée de la requête en millisecondes (`Date.now() - start`).

## Explication du cache Redis

1. Un middleware s'exécute pour toutes les URL qui commencent par `/products`.
2. La clé Redis est l'URL complète de la requête : `/products`, `/products?limit=1&skip=0`, `/products?limit=10&skip=20`, etc. Chaque URL a donc sa propre entrée.
3. Si la clé existe, Redis renvoie la réponse : le middleware ajoute `cache: "HIT"` et `duration`, puis répond sans interroger MongoDB.
4. Si la clé n'existe pas, la route `/products` lit MongoDB, enregistre la réponse dans Redis pendant 60 secondes (`SET` avec expiration `EX 60`), puis répond avec `cache: "MISS"` et `duration`.
5. Après un seed, les clés qui commencent par `/products` sont supprimées avec `KEYS /products*` puis `DEL`. Le prochain appel à `/products` relit donc MongoDB et remplit un nouveau cache.

Pour regarder le cache dans Redis :

```bash
redis-cli KEYS '/products*'
redis-cli TTL '/products?limit=1&skip=0'
```

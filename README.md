# API Produits — Express, MongoDB & Redis

API REST développée avec **Express** qui importe les produits de [DummyJSON](https://dummyjson.com/products) dans **MongoDB**, les expose via `GET /products` et met en cache les réponses dans **Redis** en se basant sur l'URL de la requête.

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Stack technique](#stack-technique)
- [Démarrage rapide](#démarrage-rapide)
- [Configuration](#configuration)
- [Endpoints](#endpoints)
- [Fonctionnement du cache Redis](#fonctionnement-du-cache-redis)
- [Tests](#tests)
- [Structure du projet](#structure-du-projet)
- [Choix techniques](#choix-techniques)
- [Limites et améliorations possibles](#limites-et-améliorations-possibles)

## Fonctionnalités

- `GET` ou `POST /seed/products` : récupère **tous** les produits de `https://dummyjson.com/products` (pagination automatique) et les insère dans MongoDB **uniquement s'ils n'existent pas déjà**.
- `GET /products?limit=&skip=` : retourne les produits stockés dans MongoDB, triés par `id`, avec pagination.
- **Cache Redis** pour toutes les URL commençant par `/products` : la clé Redis est l'URL complète de la requête, query string incluse.
- Chaque réponse de `/products` contient :
  - `cache` : `"HIT"` si la réponse provient de Redis, `"MISS"` si elle provient de MongoDB ;
  - `duration` : durée de la requête en **millisecondes** (nombre décimal).
- Invalidation automatique du cache `/products*` après chaque appel à `/seed/products`.
- Validation des paramètres `limit` et `skip` (réponse `400` explicite).
- Dépendance Redis non bloquante à l'exécution : si Redis tombe après le démarrage, l'API continue de répondre depuis MongoDB avec `cache: "MISS"`.
- `GET /health` pour vérifier l'état de MongoDB et Redis.
- Arrêt propre du serveur (fermeture HTTP, Redis, MongoDB).
- Exécution complète avec Docker Compose et suite de tests d'intégration.

## Stack technique

| Composant | Version |
| --- | --- |
| Node.js | ≥ 20.19 (testé avec Node 20.20 et l'image Docker `node:22-alpine`) |
| Express | 5.3 |
| Client Redis | 6.4 (`redis`) |
| Driver MongoDB | 7.10 (`mongodb`) |
| MongoDB | 7 (Docker) |
| Redis | 7 (Docker) |
| Tests | `node:test` intégré à Node.js |

## Démarrage rapide

### Prérequis

- [Node.js](https://nodejs.org/) ≥ 20.19 et npm ;
- [Docker](https://www.docker.com/) avec le plugin Docker Compose ;
- ou, à défaut, une instance MongoDB 7+ et une instance Redis 7+ accessibles.

### Option A — Tout lancer avec Docker Compose (recommandé)

```bash
git clone https://github.com/imanemourhiya/express-products-redis-mongodb.git
cd express-products-redis-mongodb
docker compose up -d --build
```

Cette commande démarre trois services : `mongo`, `redis` et `api` (port `3000`).

```bash
# Vérifier que l'API est prête
curl http://localhost:3000/health

# Importer les produits DummyJSON dans MongoDB
curl http://localhost:3000/seed/products

# Premier appel : cache MISS (lecture MongoDB)
curl "http://localhost:3000/products?limit=5&skip=0"

# Second appel identique : cache HIT (lecture Redis)
curl "http://localhost:3000/products?limit=5&skip=0"
```

Pour suivre les logs de l'API :

```bash
docker compose logs -f api
```

Pour arrêter les services :

```bash
docker compose down

# Pour arrêter et supprimer également les volumes MongoDB / Redis
docker compose down -v
```

### Option B — MongoDB et Redis dans Docker, API en local

```bash
# 1. Démarrer uniquement MongoDB et Redis
docker compose up -d mongo redis

# 2. Installer les dépendances
npm install

# 3. Créer le fichier .env (facultatif, des valeurs par défaut sont prévues)
cp .env.example .env          # Bash / macOS / Linux
Copy-Item .env.example .env   # PowerShell

# 4. Démarrer l'API (http://localhost:3000)
npm start
```

En développement, avec rechargement automatique :

```bash
npm run dev
```

> `npm start` et `npm run dev` chargent automatiquement `.env` s'il existe grâce à l'option Node.js `--env-file-if-exists=.env`.

## Configuration

Les variables d'environnement suivantes sont reconnues (voir `.env.example`) :

| Variable | Valeur par défaut | Description |
| --- | --- | --- |
| `PORT` | `3000` | Port HTTP de l'API |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017` | URI de connexion MongoDB |
| `MONGODB_DB` | `products_api` | Nom de la base de données |
| `REDIS_URL` | `redis://127.0.0.1:6379` | URL de connexion Redis |
| `CACHE_TTL_SECONDS` | `60` | Durée de vie des entrées de cache `/products` en secondes |
| `DUMMYJSON_URL` | `https://dummyjson.com/products` | Source des produits à importer |

Dans Docker Compose, le service `api` utilise `mongodb://mongo:27017` et `redis://redis:6379`.

## Endpoints

### 1. Importer les produits DummyJSON

```http
GET /seed/products
POST /seed/products
```

Le endpoint est disponible en `GET` (le plus simple à tester) et en `POST`.

Comportement :

1. Récupération de tous les produits DummyJSON par pages de 100 (`limit` / `skip`) jusqu'à obtenir l'intégralité des produits annoncés par `total`.
2. Insertion dans la collection MongoDB `products` avec `bulkWrite` + `updateOne` en `upsert`.
3. Filtre sur l'identifiant DummyJSON `id` et opérateur `$setOnInsert` : un produit déjà présent n'est **jamais modifié ni dupliqué**.
4. Un index unique sur `id` garantit l'unicité au niveau de MongoDB.
5. Les clés Redis commençant par `/products` sont supprimées pour éviter de servir des données obsolètes.

Exemple de premier appel :

```bash
curl http://localhost:3000/seed/products
```

```json
{
  "message": "Produits synchronisés depuis DummyJSON",
  "fetched": 194,
  "inserted": 194,
  "skipped": 0,
  "total": 194,
  "cacheInvalidated": 0
}
```

| Champ | Description |
| --- | --- |
| `fetched` | Nombre de produits récupérés depuis DummyJSON |
| `inserted` | Nombre de produits réellement insérés dans MongoDB |
| `skipped` | Nombre de produits déjà présents et donc ignorés |
| `total` | Nombre total de produits présents dans MongoDB après l'opération |
| `cacheInvalidated` | Nombre d'entrées `/products*` supprimées du cache Redis |

Exemple de second appel (idempotent) :

```json
{
  "message": "Produits synchronisés depuis DummyJSON",
  "fetched": 194,
  "inserted": 0,
  "skipped": 194,
  "total": 194,
  "cacheInvalidated": 1
}
```

En cas d'échec de récupération depuis DummyJSON (timeout, erreur réseau, statut HTTP en erreur, réponse invalide), l'API répond `502 Bad Gateway` :

```json
{
  "error": "Impossible de récupérer les produits depuis DummyJSON",
  "details": "Impossible de contacter DummyJSON : ..."
}
```

### 2. Lister les produits

```http
GET /products?limit=30&skip=0
```

| Paramètre | Obligatoire | Valeur par défaut | Contraintes |
| --- | --- | --- | --- |
| `limit` | Non | `30` | Entier entre `1` et `200` |
| `skip` | Non | `0` | Entier supérieur ou égal à `0` |

Règles de validation :

- seuls les entiers positifs ou nuls au format décimal sont acceptés (`abc`, `1.5`, `-1`, chaîne vide ou paramètre répété sont refusés) ;
- les produits sont triés par `id` croissant pour garantir une pagination stable ;
- le champ interne MongoDB `_id` n'est pas exposé ;
- une valeur invalide renvoie `400 Bad Request` avec `cache: "MISS"` et `duration`, sans mettre l'erreur en cache.

Exemple de premier appel (cache miss) :

```bash
curl "http://localhost:3000/products?limit=2&skip=0"
```

```json
{
  "products": [
    {
      "id": 1,
      "title": "Essence Mascara Lash Princess",
      "description": "The Essence Mascara Lash Princess is a popular mascara...",
      "category": "beauty",
      "price": 9.99,
      "rating": 2.56,
      "stock": 99,
      "brand": "Essence"
    },
    {
      "id": 2,
      "title": "Eyeshadow Palette with Mirror",
      "category": "beauty",
      "price": 19.99,
      "rating": 2.86,
      "stock": 34,
      "brand": "Glamour Beauty"
    }
  ],
  "total": 194,
  "limit": 2,
  "skip": 0,
  "cache": "MISS",
  "duration": 28.321
}
```

> Exemple volontairement tronqué : chaque produit contient l'ensemble des champs renvoyés par DummyJSON (`images`, `thumbnail`, `tags`, `reviews`, `meta`, etc.).

Second appel identique, servi depuis Redis :

```json
{
  "products": ["... même contenu que ci-dessus ..."],
  "total": 194,
  "limit": 2,
  "skip": 0,
  "cache": "HIT",
  "duration": 0.842
}
```

| Champ | Description |
| --- | --- |
| `products` | Tableau des produits de la page demandée |
| `total` | Nombre total de produits dans MongoDB |
| `limit` | Limite effectivement appliquée |
| `skip` | Décalage effectivement appliqué |
| `cache` | `"HIT"` si la réponse vient de Redis, `"MISS"` si elle vient de MongoDB |
| `duration` | Durée de la requête en millisecondes (nombre, arrondi à 3 décimales) |

Exemple de réponse `400` :

```json
{
  "error": "Le paramètre \"limit\" doit être un entier compris entre 1 et 200.",
  "cache": "MISS",
  "duration": 1.207
}
```

### 3. État de santé

```http
GET /health
```

```json
{
  "status": "ok",
  "mongo": "up",
  "redis": "up"
}
```

- `200` avec `status: "ok"` si MongoDB et Redis sont disponibles ;
- `200` avec `status: "degraded"` si MongoDB répond mais que Redis est indisponible (l'API continue de fonctionner sans cache) ;
- `503` avec `status: "unavailable"` si MongoDB est indisponible.

### Codes d'erreur

| Code | Cas |
| --- | --- |
| `400` | Paramètres `limit` / `skip` invalides ou JSON mal formé |
| `404` | Route inconnue |
| `500` | Erreur interne (MongoDB, etc.) |
| `502` | Impossible de récupérer les produits depuis DummyJSON |

## Fonctionnement du cache Redis

Le middleware de cache est monté sur `/products` et s'applique aux requêtes `GET`.

1. **Clé** : `req.originalUrl`, c'est-à-dire l'URL exacte reçue, query string comprise. Exemples de clés :
   - `/products`
   - `/products?limit=2&skip=0`
   - `/products?limit=10&skip=20`
2. **Lecture** : `GET <url>` dans Redis.
   - Si la clé existe : la réponse est renvoyée avec `cache: "HIT"`, sans interroger MongoDB.
   - Sinon : la requête continue vers MongoDB avec `cache: "MISS"`.
3. **Écriture** : après une réponse `200`, le corps métier `{ products, total, limit, skip }` est stocké en JSON avec `SET <url> <json> EX <CACHE_TTL_SECONDS>`.
   - Les champs `cache` et `duration` ne sont **pas** stockés : ils sont recalculés à chaque réponse.
4. **TTL** : `60` secondes par défaut, configurable via `CACHE_TTL_SECONDS`.
5. **Invalidation** : chaque appel à `/seed/products` supprime toutes les clés correspondant au motif `/products*` à l'aide de `SCAN` + `DEL` (et non `KEYS`, pour ne pas bloquer Redis).
6. **Portée** :
   - seules les réponses `200` sont mises en cache ; les erreurs `400` / `500` ne le sont pas ;
   - l'ordre des paramètres fait partie de la clé : `/products?limit=2&skip=0` et `/products?skip=0&limit=2` sont deux entrées distinctes ;
   - si Redis est indisponible au démarrage, l'API refuse de démarrer ; s'il devient indisponible en cours d'exécution, l'API bascule automatiquement en lecture MongoDB avec `cache: "MISS"` et se reconnecte lorsque Redis revient.

`duration` est mesurée avec `performance.now()` depuis le début du traitement de la requête jusqu'à la génération de la réponse JSON. Elle inclut donc la lecture Redis, la requête MongoDB en cas de `MISS`, et l'écriture Redis éventuelle.

Pour inspecter le cache Redis :

```bash
# Lister les clés /products*
docker compose exec redis redis-cli --scan --pattern '/products*'

# Lire une entrée et son TTL
docker compose exec redis redis-cli GET '/products?limit=2&skip=0'
docker compose exec redis redis-cli TTL '/products?limit=2&skip=0'
```

## Tests

La suite de tests d'intégration vérifie le seed, l'idempotence, les réponses `MISS` puis `HIT`, la séparation des clés par URL, la validation, l'invalidation du cache et `/health`.

Prérequis :

- MongoDB et Redis démarrés (`docker compose up -d mongo redis`) ;
- accès réseau à `https://dummyjson.com` pour le seed.

```bash
npm test
```

Les tests utilisent :

- la base MongoDB dédiée `products_api_test` (vidée avant et après la suite) ;
- la base Redis n° `15` (`redis://127.0.0.1:6379/15`), vidée avant et après la suite.

Ils sont donc exécutables sans toucher aux données de développement (`products_api` et base Redis `0`). Les variables `MONGODB_URI`, `MONGODB_TEST_DB` et `TEST_REDIS_URL` permettent de les adapter.

## Structure du projet

```text
.
├── compose.yaml              # MongoDB + Redis + API
├── Dockerfile                # Image de production de l'API
├── .dockerignore
├── .env.example              # Variables d'environnement locales
├── .gitignore
├── package.json
├── package-lock.json
├── README.md
├── src
│   ├── app.js                # Application Express (routes, /health, erreurs)
│   ├── cache.js              # Middleware cache Redis, HIT/MISS, duration, invalidation
│   ├── config.js             # Lecture et validation de la configuration
│   ├── db.js                 # Connexion MongoDB + index unique sur id
│   ├── redis.js              # Connexion Redis
│   ├── server.js             # Point d'entrée HTTP et arrêt propre
│   ├── routes
│   │   ├── products.js       # GET /products (pagination, validation, cache)
│   │   └── seed.js           # GET/POST /seed/products
│   └── services
│       ├── dummyjson.js      # Récupération paginée de tous les produits DummyJSON
│       └── products.js       # Insertion idempotente dans MongoDB
└── test
    └── api.test.js           # Tests d'intégration (node:test)
```

## Choix techniques

- **Modules ES (`"type": "module"`)** et Node.js natif : `fetch`, `AbortSignal.timeout`, `node:test`, `--env-file-if-exists`. Seuls `express`, `redis` et `mongodb` sont installés comme dépendances.
- **Import idempotent** : `$setOnInsert` combiné à un index unique sur `id` garantit qu'un produit existant n'est jamais écrasé et qu'aucun doublon n'est créé, même si le seed est rejoué.
- **Récupération complète** : DummyJSON est interrogé par pages de 100 avec `limit` et `skip`, puis contrôlé par rapport à `total` ; une réponse incomplète déclenche une erreur `502`.
- **Cache par URL** : la clé est directement l'URL `/products...`, ce qui rend le comportement immédiatement observable dans Redis et conforme à la demande.
- **Invalidation par `SCAN`** : évite le blocage de Redis par `KEYS` sur de grands espaces de clés.
- **Dégradation contrôlée** : une panne Redis en cours d'exécution ne fait pas échouer les requêtes `/products`.
- **Express 5** : gestion native des handlers asynchrones rejetés ; les erreurs métier sont tout de même interceptées pour renvoyer des réponses JSON maîtrisées.
- **Réponse cohérente** : `cache` et `duration` sont ajoutés à toutes les réponses de `/products` (succès comme erreurs `400` / `500`).
- **Tests d'intégration réels** : la suite utilise MongoDB, Redis et DummyJSON réels, sans mock.

## Limites et améliorations possibles

- Pas d'authentification sur `/seed/products` : à protéger (token, réseau privé) avant une mise en production.
- Pas de protection anti-*cache stampede* : plusieurs requêtes simultanées sur une clé absente peuvent toutes interroger MongoDB avant le remplissage du cache.
- Le seed est la seule invalidation du cache ; des mises à jour externes des produits seraient visibles après expiration du TTL.
- Pas d'endpoint de détail (`GET /products/:id`), de filtres par catégorie ni de documentation OpenAPI : hors du périmètre demandé.
- Les tests d'intégration dépendent du réseau et des services MongoDB / Redis locaux.

## Licence

[MIT](LICENSE) © 2026 Imane Mourhiya

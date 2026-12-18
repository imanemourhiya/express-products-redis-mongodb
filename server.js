// Packages nécessaires à l'API
import express from 'express';
import { MongoClient } from 'mongodb';
import { createClient } from 'redis';

// Configuration de l'application
const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const MONGODB_DB = process.env.MONGODB_DB || 'products_api';
const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const CACHE_TTL = 60; // Durée du cache en secondes

// Connexion à MongoDB
const mongoClient = new MongoClient(MONGODB_URI);
await mongoClient.connect();
const db = mongoClient.db(MONGODB_DB);
const productsCollection = db.collection('products');

// Index unique sur l'identifiant DummyJSON pour éviter les doublons
await productsCollection.createIndex({ id: 1 }, { unique: true });

// Connexion à Redis
const redisClient = createClient({ url: REDIS_URL });
redisClient.on('error', (error) => {
  console.log('Erreur Redis :', error.message);
});
await redisClient.connect();

// Création de l'application Express
const app = express();

// Route pour importer les produits de DummyJSON dans MongoDB
app.get('/seed/products', async (req, res) => {
  try {
    // Récupération de tous les produits (limit=0 veut dire sans limite)
    const response = await fetch('https://dummyjson.com/products?limit=0');
    const data = await response.json();
    const products = data.products;

    // Recherche des identifiants déjà présents dans MongoDB
    const existingIds = await productsCollection.distinct('id');

    // On garde uniquement les produits qui ne sont pas encore en base
    const newProducts = products.filter((product) => !existingIds.includes(product.id));

    // Insertion des nouveaux produits
    if (newProducts.length > 0) {
      await productsCollection.insertMany(newProducts);
    }

    // Suppression du cache des produits pour qu'il soit reconstruit
    const keys = await redisClient.keys('/products*');
    for (const key of keys) {
      await redisClient.del(key);
    }

    // Réponse avec le résumé de l'import
    res.json({
      message: 'Produits importés depuis DummyJSON',
      total: products.length,
      inserted: newProducts.length,
      skipped: products.length - newProducts.length,
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({ error: "Erreur lors de l'import des produits" });
  }
});

// Middleware de cache Redis pour toutes les routes qui commencent par /products
app.use('/products', async (req, res, next) => {
  const start = Date.now();

  // La clé Redis est l'URL complète de la requête (avec limit et skip)
  const cachedResponse = await redisClient.get(req.originalUrl);

  if (cachedResponse) {
    // La réponse est dans le cache : on ajoute les champs cache et duration
    const data = JSON.parse(cachedResponse);
    data.cache = 'HIT';
    data.duration = Date.now() - start;
    return res.json(data);
  }

  // Pas de cache : on garde l'heure de début et on passe à la route /products
  res.locals.start = start;
  next();
});

// Route pour récupérer les produits depuis MongoDB
app.get('/products', async (req, res) => {
  try {
    // Lecture des paramètres limit et skip (valeurs par défaut : 30 et 0)
    const limit = parseInt(req.query.limit) || 30;
    const skip = parseInt(req.query.skip) || 0;

    // Récupération des produits dans MongoDB
    const products = await productsCollection
      .find({}, { projection: { _id: 0 } })
      .sort({ id: 1 })
      .skip(skip)
      .limit(limit)
      .toArray();
    const total = await productsCollection.countDocuments();

    // Données à mettre en cache
    const result = { products, total, limit, skip };

    // Mise en cache de la réponse pendant 60 secondes
    await redisClient.set(req.originalUrl, JSON.stringify(result), {
      expiration: { type: 'EX', value: CACHE_TTL },
    });

    // Réponse venant de MongoDB
    res.json({
      ...result,
      cache: 'MISS',
      duration: Date.now() - res.locals.start,
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({
      error: 'Erreur lors de la récupération des produits',
      cache: 'MISS',
      duration: Date.now() - res.locals.start,
    });
  }
});

// Démarrage du serveur
app.listen(PORT, () => {
  console.log(`API démarrée sur http://localhost:${PORT}`);
});

import dotenv from "dotenv";

dotenv.config();

// 📁 backend/config/recrutbank.js
//
// Webhook RecrutBank : POST /api/candidats/postuler en multipart/form-data.
//
// postesParOffre : exceptions où l'intitulé RecrutBank diffère de celui de l'offre locale.
// Pour les autres offres, le titre local est transmis tel quel en attendant l'alignement.

export const RECRUTBANK = {
  apiUrl: (process.env.RECRUTBANK_API_URL || "https://backend1-1-lwnw.onrender.com/api").replace(/\/+$/, ""),
  apiKey: process.env.RECRUTBANK_API_KEY || "",
  // Seules les candidatures reçues à partir de cette date (mise en place de la clé API)
  // sont transférées ; les plus anciennes ne le sont jamais, même via le bouton de relance.
  depuis: new Date(process.env.RECRUTBANK_DEPUIS || "2026-12-08T00:00:00Z"),
  postesParOffre: {
    25: "Chef de Division MRC (Multinationale et Regionale Corporate)",
  },
  // Le portail est hébergé sur Render (offre gratuite) : le premier appel peut attendre
  // le réveil du serveur (jusqu'à une minute).
  delaiMs: 90_000,
  tailleMaxFichier: 15 * 1024 * 1024,
};


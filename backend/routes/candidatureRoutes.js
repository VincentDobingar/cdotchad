// 📁 routes/candidatureRoutes.js
import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { requireRole } from "../middlewares/requireRole.js";
import {
  getAllCandidatures,
  postCandidature,
  deleteCandidature,
  exportCandidaturesPDF,
  exportCandidaturesCSV,
  getCandidaturesStats,
  getMesCandidatures,
  updateStatutCandidature,
  envoyerEmailsCandidature,
  getMaCandidature,
  getSuiviParCode
} from "../controllers/candidatures.controller.js";
import {
  listeOffresPreselection,
  getClassementOffre,
  recalculerOffre,
  exporterExcelOffre,
  envoyerListePartenaire,
  getCandidatureAdmin,
  apercuConvocation,
  envoyerConvocation,
  transfererOffreRecrutbank,
} from "../controllers/preselection.controller.js";
import { enregistrerDecisions, apercuDecisions, finaliserDecisions, envoyerTestDecisions } from "../controllers/decisions.controller.js";

const router = express.Router();

// Création dossiers upload si besoin
["cv", "lettres", "diplomes"].forEach((folder) => {
  const dir = `uploads/${folder}`;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// ⚙️ Configuration Multer
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    if (file.fieldname === "cv") cb(null, "uploads/cv");
    else if (file.fieldname === "lettre") cb(null, "uploads/lettres");
    else if (file.fieldname === "diplome" || file.fieldname === "attestation[]") cb(null, "uploads/diplomes");
    else cb(new Error("Champ de fichier inconnu"), false);
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname);
    const uniqueName = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}-${file.fieldname.replace(/[^a-z0-9_-]/gi, "")}${ext}`;
    cb(null, uniqueName);
  },
});
const extensionsPermises = new Set([".pdf", ".doc", ".docx", ".txt"]);
const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024, files: 12 },
  fileFilter: (_req, file, cb) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!extensionsPermises.has(extension)) {
      const erreur = new Error("Format refusé. Utilisez PDF, DOC, DOCX ou TXT.");
      erreur.status = 400;
      return cb(erreur);
    }
    cb(null, true);
  },
});


// 📥 POSTULER : réservé aux comptes candidats, la candidature est toujours liée au compte
router.post(
  "/",
  requireRole("candidat"),
  upload.fields([
    { name: "cv", maxCount: 1 },
    { name: "lettre", maxCount: 1 },
    { name: "diplome", maxCount: 10 },
    { name: "attestation[]", maxCount: 10 },
  ]),
  postCandidature
);

// 📊 Statistiques
router.get("/stats", requireRole("admin", "superadmin"), getCandidaturesStats);

// 📩 Renvoi manuel des emails (optionnel)
router.post("/envoyer-mails", requireRole("admin", "superadmin"), envoyerEmailsCandidature);

// 🙋 Mes candidatures (candidat connecté)
router.get("/mes-candidatures", requireRole("candidat"), getMesCandidatures);

// 🔎 Détail d'une de MES candidatures (candidat connecté) — #2
router.get("/mes-candidatures/:id", requireRole("candidat"), getMaCandidature);

// 🌐 Suivi public d'une candidature par code (sans connexion) — #15
router.get("/suivi/:code", getSuiviParCode);

// 📄 Récupérer toutes les candidatures
router.get("/", requireRole("admin", "superadmin"), getAllCandidatures);

// 📤 Export PDF pour une offre donnée
router.get("/export/:offre_id", requireRole("admin", "superadmin"), exportCandidaturesPDF);

// 🧾 Export CSV global
router.get("/export-csv", requireRole("admin", "superadmin"), exportCandidaturesCSV);

// 🎯 Présélection automatique (classement selon la fiche de poste)
const admin = requireRole("admin", "superadmin");
router.get("/preselection/offres", admin, listeOffresPreselection);
router.get("/preselection/offres/:offreId", admin, getClassementOffre);
router.post("/preselection/offres/:offreId/recalculer", admin, recalculerOffre);
router.get("/preselection/offres/:offreId/export", admin, exporterExcelOffre);
router.post("/preselection/offres/:offreId/envoyer-partenaire", admin, envoyerListePartenaire);
router.post("/preselection/offres/:offreId/transferer-recrutbank", admin, transfererOffreRecrutbank);

// ✅ Décision finale du client : préparée par les admins, validée par le compte validateur
//    (contact@cdotchad.com par défaut) → statut visible par le candidat + message retenu / non retenu
router.patch("/preselection/offres/:offreId/decisions", admin, enregistrerDecisions);
router.post("/preselection/offres/:offreId/decisions/apercu", admin, apercuDecisions);
router.post("/preselection/offres/:offreId/decisions/finaliser", admin, finaliserDecisions);
router.post("/preselection/offres/:offreId/decisions/test", admin, envoyerTestDecisions);

// 📅 Convocation à un entretien (e-mail depuis infos@cdotchad.com)
router.post("/:id/convocation/apercu", admin, apercuConvocation);
router.post("/:id/convocation", admin, envoyerConvocation);

// 🔄 Changer le statut d'une candidature
router.patch("/:id/statut", requireRole("admin", "superadmin"), updateStatutCandidature);

// 🗑️ Supprimer une candidature
router.delete("/:id", requireRole("admin", "superadmin"), deleteCandidature);

// 🔎 Détail d'une candidature avec son analyse (admin) — en dernier : capte /:id
router.get("/:id", requireRole("admin", "superadmin"), getCandidatureAdmin);

export default router;

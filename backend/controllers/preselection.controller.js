// 📁 backend/controllers/preselection.controller.js
//
// Présélection automatique des candidatures (admin) :
//   - classement des candidatures d'une offre selon la fiche de poste ;
//   - détail d'une candidature avec son analyse ;
//   - convocation à un entretien (e-mail envoyé depuis infos@cdotchad.com) ;
//   - export Excel de la liste et envoi au partenaire.

import nodemailer from "nodemailer";
import { pool } from "../config/db.js";
import { transporter as transporterParDefaut } from "../services/email.service.js";
import { creerNotification } from "./notifications.controller.js";
import { evaluerCandidature } from "../services/preselection/scoring.js";
import { grillePourOffre, evaluerAvecGrille, empreinteEvaluation } from "../services/preselection/grilles.js";
import { extraireTexte } from "../services/preselection/extraction.js";
import { construireClasseur } from "../services/preselection/excel.js";
import {
  ADRESSE_RECRUTEMENT,
  construireConvocation,
  construireEnvoiPartenaire,
  adressesValides,
} from "../services/preselection/messages.js";
import { transfererCandidature, etatTransfertsOffre } from "../services/recrutbank.js";
import { peutValiderSelection, validateursSelection } from "../services/preselection/validation.js";

const baseUrl = () => (process.env.PUBLIC_BASE_URL || process.env.BASE_URL || "https://www.cdotchad.com").replace(/\/+$/, "");

// ------------------------------------------------------------------------------------
// Envoi des e-mails de recrutement depuis infos@cdotchad.com
// ------------------------------------------------------------------------------------
// Par défaut on passe par le compte SMTP du site (EMAIL_USER = infos@cdotchad.com).
// Pour utiliser une autre boîte dédiée au recrutement, définir RECRUTEMENT_EMAIL_USER et
// RECRUTEMENT_EMAIL_PASS dans le .env.
let transporterRecrutement = null;
function transporteurRecrutement() {
  if (process.env.RECRUTEMENT_EMAIL_USER && process.env.RECRUTEMENT_EMAIL_PASS) {
    if (!transporterRecrutement) {
      transporterRecrutement = nodemailer.createTransport({
        host: process.env.EMAIL_SMTP_HOST || "mail.cdotchad.com",
        port: parseInt(process.env.EMAIL_SMTP_PORT || "465", 10),
        secure: process.env.EMAIL_SMTP_SECURE !== "false",
        auth: { user: process.env.RECRUTEMENT_EMAIL_USER, pass: process.env.RECRUTEMENT_EMAIL_PASS },
        tls: { rejectUnauthorized: false },
      });
    }
    return transporterRecrutement;
  }
  return transporterParDefaut;
}

// Adresse affichée : EMAIL_FROM du .env (même réglage que l'accusé de réception),
// sinon la boîte dédiée RECRUTEMENT_EMAIL_USER, sinon l'adresse de recrutement par défaut.
function expediteur() {
  const adresse = process.env.EMAIL_FROM || process.env.RECRUTEMENT_EMAIL_USER || ADRESSE_RECRUTEMENT;
  return { name: "CDO Consulting Tchad – Recrutement", address: adresse };
}

export async function envoyerMail(options) {
  return transporteurRecrutement().sendMail({
    from: expediteur(),
    replyTo: process.env.EMAIL_REPLY_TO || process.env.EMAIL_FROM || ADRESSE_RECRUTEMENT,
    ...options,
  });
}

// ------------------------------------------------------------------------------------
// Évaluation
// ------------------------------------------------------------------------------------

const COLONNES_OFFRE = `id, titre, employeur, lieu, date_limite, date_publication, statut, partenaire_id,
  diplome, formation, experience, competences, logiciels, certifications, attributions, langue, description`;

export async function chargerOffre(offreId) {
  const { rows } = await pool.query(`SELECT ${COLONNES_OFFRE} FROM offres WHERE id = $1`, [offreId]);
  return rows[0] || null;
}

async function resumeProfil(userId) {
  if (!userId) return "";
  try {
    const { rows } = await pool.query("SELECT resume FROM profils_candidats WHERE user_id = $1", [userId]);
    return rows[0]?.resume || "";
  } catch {
    return ""; // table absente sur une base ancienne : sans incidence
  }
}

async function evaluerEtEnregistrer(candidature, offre) {
  const [cv, lettre, resume] = await Promise.all([
    extraireTexte(candidature.cv_path),
    extraireTexte(candidature.lettre_path),
    resumeProfil(candidature.user_id),
  ]);
  const dossier = {
    texteCv: cv.texte,
    cvLisible: cv.lisible,
    texteLettre: lettre.texte,
    texteComplementaire: [candidature.commentaire, resume].filter(Boolean).join("\n"),
  };
  // Grille du client quand l'offre en a une (grilles.js), sinon grille générique
  const grille = grillePourOffre(offre);
  const resultat = grille ? evaluerAvecGrille(grille, offre, dossier) : evaluerCandidature(offre, dossier);
  resultat.details.formats = { cv: cv.format, lettre: lettre.format };
  await pool.query(
    `INSERT INTO evaluations_candidatures (candidature_id, offre_id, score, niveau, details, empreinte, calcule_le)
     VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (candidature_id) DO UPDATE
       SET offre_id = EXCLUDED.offre_id, score = EXCLUDED.score, niveau = EXCLUDED.niveau,
           details = EXCLUDED.details, empreinte = EXCLUDED.empreinte, calcule_le = now()`,
    [candidature.id, offre.id, resultat.score, resultat.niveau, JSON.stringify(resultat.details), empreinteEvaluation(offre)]
  );
  return resultat;
}

// Exécute les évaluations par petits lots (lecture de PDF coûteuse)
async function parLots(elements, taille, fn) {
  for (let i = 0; i < elements.length; i += taille) {
    await Promise.all(elements.slice(i, i + taille).map(fn));
  }
}

/** Évalue une candidature (appelé en tâche de fond après le dépôt). Ne lève pas d'exception. */
export async function evaluerCandidatureParId(candidatureId) {
  try {
    const { rows } = await pool.query(
      "SELECT id, offre_id, user_id, cv_path, lettre_path, commentaire FROM candidatures WHERE id = $1",
      [candidatureId]
    );
    if (!rows.length) return null;
    const offre = await chargerOffre(rows[0].offre_id);
    if (!offre) return null;
    return await evaluerEtEnregistrer(rows[0], offre);
  } catch (err) {
    console.error("[présélection] Évaluation impossible pour la candidature", candidatureId, err?.message || err);
    return null;
  }
}

const LIBELLES_NIVEAU = {
  tres_bon: "Entretien prioritaire",
  bon: "Réserve",
  a_examiner: "À examiner",
  peu_adapte: "Peu adapté",
  manuel: "À examiner manuellement",
};

// Une offre n'aboutit jamais à une liste vide : si moins de MIN_PROPOSES candidats sont
// en « Entretien prioritaire », les meilleurs dossiers suivants sont proposés aussi
// (« meilleurs dossiers reçus »), hors CV illisibles et profils peu adaptés.
const MIN_PROPOSES = 3;
function marquerPropositions(candidats) {
  let proposes = candidats.filter((c) => c.niveau === "tres_bon").length;
  for (const c of candidats) {
    c.propose_entretien = c.niveau === "tres_bon";
    if (!c.propose_entretien && proposes < MIN_PROPOSES && ["bon", "a_examiner"].includes(c.niveau)) {
      c.propose_entretien = true;
      c.propose_relatif = true;
      proposes += 1;
    }
  }
  return candidats;
}

// Classement d'une offre : évalue ce qui manque (ou ce qui est périmé), puis trie.
async function classement(offre, { forcer = false } = {}) {
  const { rows } = await pool.query(
    `SELECT c.id, c.nom, c.email, c.telephone, c.lien, c.commentaire, c.statut, c.date_candidature,
            c.cv_path, c.lettre_path, c.diplome_path, c.user_id, c.code_suivi,
            c.decision_client, c.decision_le, c.decision_finalisee_le, c.email_decision_envoye_le, c.email_decision_erreur,
            e.score, e.niveau, e.details, e.empreinte, e.calcule_le,
            conv.derniere_convocation
       FROM candidatures c
       LEFT JOIN evaluations_candidatures e ON e.candidature_id = c.id
       LEFT JOIN LATERAL (
         SELECT json_build_object('id', v.id, 'date_entretien', v.date_entretien, 'heure_entretien', v.heure_entretien,
                                  'lieu', v.lieu, 'lien_visio', v.lien_visio, 'envoye_le', v.envoye_le) AS derniere_convocation
           FROM convocations_entretien v
          WHERE v.candidature_id = c.id AND v.statut_envoi = 'envoye'
          ORDER BY v.envoye_le DESC LIMIT 1
       ) conv ON true
      WHERE c.offre_id = $1`,
    [offre.id]
  );

  const empreinte = empreinteEvaluation(offre);
  const aEvaluer = rows.filter((r) => forcer || r.score === null || r.empreinte !== empreinte);
  await parLots(aEvaluer, 3, async (r) => {
    try {
      const res = await evaluerEtEnregistrer(r, offre);
      Object.assign(r, { score: res.score, niveau: res.niveau, details: res.details, calcule_le: new Date() });
    } catch (err) {
      console.error("[présélection] Échec évaluation candidature", r.id, err?.message || err);
    }
  });

  const candidats = rows
    .map((r) => ({
      id: r.id,
      nom: r.nom,
      email: r.email,
      telephone: r.telephone,
      lien: r.lien,
      statut: r.statut,
      date_candidature: r.date_candidature,
      cv_path: r.cv_path,
      lettre_path: r.lettre_path,
      diplome_path: r.diplome_path,
      code_suivi: r.code_suivi,
      score: r.score,
      niveau: r.niveau,
      niveau_label: LIBELLES_NIVEAU[r.niveau] || null,
      details: r.details,
      derniere_convocation: r.derniere_convocation,
      decision_client: r.decision_client || null,
      decision_le: r.decision_le || null,
      decision_finalisee_le: r.decision_finalisee_le || null,
      email_decision_envoye_le: r.email_decision_envoye_le || null,
      email_decision_erreur: r.email_decision_erreur || null,
    }))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || new Date(a.date_candidature) - new Date(b.date_candidature));
  return { candidats: marquerPropositions(candidats), recalcules: aEvaluer.length };
}

async function emailPartenaire(offre) {
  if (!offre.partenaire_id) return null;
  try {
    const { rows } = await pool.query(
      "SELECT u.email FROM partenaires p JOIN users u ON u.id = p.user_id WHERE p.id = $1",
      [offre.partenaire_id]
    );
    return rows[0]?.email || null;
  } catch {
    return null;
  }
}

const idValide = (v) => /^\d+$/.test(String(v || ""));

// ------------------------------------------------------------------------------------
// Routes
// ------------------------------------------------------------------------------------

// GET /candidatures/preselection/offres
export async function listeOffresPreselection(_req, res) {
  try {
    const { rows } = await pool.query(`
      SELECT o.id, o.titre, o.employeur, o.date_limite, o.date_publication,
             COUNT(c.id)::int AS nb_candidatures,
             COUNT(e.candidature_id)::int AS nb_evaluees,
             COUNT(c.id) FILTER (WHERE e.niveau = 'tres_bon')::int AS nb_tres_bons,
             COUNT(c.id) FILTER (WHERE c.statut = 'entretien')::int AS nb_entretiens
        FROM offres o
        LEFT JOIN candidatures c ON c.offre_id = o.id
        LEFT JOIN evaluations_candidatures e ON e.candidature_id = c.id
       GROUP BY o.id
       ORDER BY (COUNT(c.id) > 0) DESC, o.date_publication DESC NULLS LAST, o.id DESC`);
    res.json({ offres: rows });
  } catch (err) {
    console.error("[présélection] Liste des offres :", err);
    res.status(500).json({ error: "Erreur serveur" });
  }
}

// GET /candidatures/preselection/offres/:offreId
export async function getClassementOffre(req, res) {
  if (!idValide(req.params.offreId)) return res.status(400).json({ error: "Offre invalide" });
  try {
    const offre = await chargerOffre(req.params.offreId);
    if (!offre) return res.status(404).json({ error: "Offre introuvable" });
    const { candidats, recalcules } = await classement(offre);
    res.json({
      offre: { id: offre.id, titre: offre.titre, employeur: offre.employeur, lieu: offre.lieu, date_limite: offre.date_limite },
      email_partenaire: await emailPartenaire(offre),
      recrutbank: await etatTransfertsOffre(offre.id).catch(() => null),
      grille: grillePourOffre(offre) ? { libelle: grillePourOffre(offre).libelle, max: grillePourOffre(offre).max } : null,
      candidats,
      recalcules,
      validation: { peut_valider: peutValiderSelection(req.user), validateurs: validateursSelection() },
    });
  } catch (err) {
    console.error("[présélection] Classement :", err);
    res.status(500).json({ error: "Erreur lors du classement des candidatures" });
  }
}

// POST /candidatures/preselection/offres/:offreId/recalculer
export async function recalculerOffre(req, res) {
  if (!idValide(req.params.offreId)) return res.status(400).json({ error: "Offre invalide" });
  try {
    const offre = await chargerOffre(req.params.offreId);
    if (!offre) return res.status(404).json({ error: "Offre introuvable" });
    const { candidats, recalcules } = await classement(offre, { forcer: true });
    res.json({ candidats, recalcules });
  } catch (err) {
    console.error("[présélection] Recalcul :", err);
    res.status(500).json({ error: "Erreur lors du recalcul" });
  }
}

// Candidats retenus pour l'export : ceux cochés (ids) ou, à défaut, tous ceux de l'offre
async function candidatsPourExport(offre, ids) {
  const { candidats } = await classement(offre);
  const choisis = Array.isArray(ids) && ids.length ? candidats.filter((c) => ids.map(Number).includes(c.id)) : candidats;
  return choisis;
}

function nomFichier(offre) {
  const base = String(offre.titre || "offre")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 60);
  return `Preselection_${base}_${new Date().toISOString().slice(0, 10)}.xlsx`;
}

function idsDepuisRequete(valeur) {
  if (Array.isArray(valeur)) return valeur.filter(idValide).map(Number);
  if (typeof valeur === "string" && valeur.trim()) return valeur.split(",").filter(idValide).map(Number);
  return [];
}

// GET /candidatures/preselection/offres/:offreId/export?ids=1,2,3
export async function exporterExcelOffre(req, res) {
  if (!idValide(req.params.offreId)) return res.status(400).json({ error: "Offre invalide" });
  try {
    const offre = await chargerOffre(req.params.offreId);
    if (!offre) return res.status(404).json({ error: "Offre introuvable" });
    const candidats = await candidatsPourExport(offre, idsDepuisRequete(req.query.ids));
    const tampon = await construireClasseur({ offre, candidats, baseUrl: baseUrl() });
    const nom = nomFichier(offre);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${nom}"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.send(tampon);
  } catch (err) {
    console.error("[présélection] Export Excel :", err);
    res.status(500).json({ error: "Erreur lors de la génération du fichier Excel" });
  }
}

// POST /candidatures/preselection/offres/:offreId/envoyer-partenaire
// body : { destinataires: "a@x.com, b@y.com", message?: string, ids?: number[] }
export async function envoyerListePartenaire(req, res) {
  if (!idValide(req.params.offreId)) return res.status(400).json({ error: "Offre invalide" });
  const { destinataires, message, ids } = req.body || {};
  const { valides, invalides } = adressesValides(destinataires);
  if (!valides.length) return res.status(400).json({ error: "Indiquez au moins une adresse e-mail de destinataire." });
  if (invalides.length) return res.status(400).json({ error: `Adresse(s) invalide(s) : ${invalides.join(", ")}` });
  if (valides.length > 10) return res.status(400).json({ error: "10 destinataires au maximum." });
  try {
    const offre = await chargerOffre(req.params.offreId);
    if (!offre) return res.status(404).json({ error: "Offre introuvable" });
    const candidats = await candidatsPourExport(offre, idsDepuisRequete(ids));
    if (!candidats.length) return res.status(400).json({ error: "Aucune candidature à transmettre." });
    const tampon = await construireClasseur({ offre, candidats, baseUrl: baseUrl() });
    const { sujet, texte, html } = construireEnvoiPartenaire({
      poste: offre.titre,
      employeur: offre.employeur,
      nbCandidats: candidats.length,
      message: typeof message === "string" ? message.slice(0, 5000) : "",
    });
    await envoyerMail({
      to: valides,
      subject: sujet,
      text: texte,
      html,
      attachments: [{ filename: nomFichier(offre), content: tampon }],
    });
    await pool.query(
      `INSERT INTO envois_partenaires (offre_id, destinataires, nb_candidats, candidature_ids, envoye_par)
       VALUES ($1, $2, $3, $4, $5)`,
      [offre.id, valides.join(", "), candidats.length, candidats.map((c) => c.id), req.user?.id || null]
    );
    res.json({ message: `Liste de ${candidats.length} candidat(s) envoyée à ${valides.join(", ")}.` });
  } catch (err) {
    console.error("[présélection] Envoi partenaire :", err);
    res.status(502).json({ error: `L'e-mail n'a pas pu être envoyé : ${err?.message || "erreur SMTP"}` });
  }
}

// POST /candidatures/preselection/offres/:offreId/transferer-recrutbank
// Transfère vers RecrutBank les candidatures de l'offre pas encore transférées (ou en échec).
export async function transfererOffreRecrutbank(req, res) {
  if (!idValide(req.params.offreId)) return res.status(400).json({ error: "Offre invalide" });
  try {
    const etat = await etatTransfertsOffre(req.params.offreId);
    if (!etat) return res.status(400).json({ error: "Cette offre n'est pas rattachée au portail RecrutBank." });
    // Uniquement les candidatures reçues depuis la mise en place de l'API (config/recrutbank.js)
    const { rows } = await pool.query(
      "SELECT id FROM candidatures WHERE offre_id = $1 AND date_candidature >= $2 ORDER BY id",
      [req.params.offreId, etat.depuis]
    );
    const aEnvoyer = rows.map((r) => r.id).filter((id) => etat.transferts[id]?.statut !== "envoye");
    const bilan = { envoye: 0, echec: 0 };
    for (const id of aEnvoyer) {
      const r = await transfererCandidature(id);
      if (r.statut === "envoye") bilan.envoye += 1;
      else if (r.statut === "echec") bilan.echec += 1;
    }
    res.json({
      message: aEnvoyer.length
        ? `${bilan.envoye} candidature(s) transférée(s) vers RecrutBank${bilan.echec ? `, ${bilan.echec} en échec` : ""}.`
        : "Toutes les candidatures sont déjà transférées.",
      bilan,
      recrutbank: await etatTransfertsOffre(req.params.offreId),
    });
  } catch (err) {
    console.error("[RecrutBank] Transfert de l'offre :", err);
    res.status(500).json({ error: "Erreur lors du transfert vers RecrutBank" });
  }
}

// GET /candidatures/:id  (admin) — détail complet avec analyse et convocations
export async function getCandidatureAdmin(req, res) {
  if (!idValide(req.params.id)) return res.status(400).json({ error: "Candidature invalide" });
  try {
    const { rows } = await pool.query(
      `SELECT c.id, c.nom, c.email, c.telephone, c.lien, c.commentaire, c.statut, c.code_suivi,
              c.date_candidature, c.cv_path, c.lettre_path, c.diplome_path, c.user_id, c.offre_id,
              o.titre AS titre_offre, o.employeur, o.lieu AS lieu_offre, o.date_limite
         FROM candidatures c
         LEFT JOIN offres o ON o.id = c.offre_id
        WHERE c.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Candidature introuvable" });
    const candidature = rows[0];

    let evaluation = null;
    const offre = candidature.offre_id ? await chargerOffre(candidature.offre_id) : null;
    if (offre) {
      const { rows: ev } = await pool.query(
        "SELECT score, niveau, details, empreinte, calcule_le FROM evaluations_candidatures WHERE candidature_id = $1",
        [candidature.id]
      );
      if (ev.length && ev[0].empreinte === empreinteEvaluation(offre)) evaluation = ev[0];
      else {
        const r = await evaluerEtEnregistrer(candidature, offre);
        evaluation = { score: r.score, niveau: r.niveau, details: r.details, calcule_le: new Date() };
      }
      evaluation.niveau_label = LIBELLES_NIVEAU[evaluation.niveau] || null;
    }

    const { rows: convocations } = await pool.query(
      `SELECT id, poste, date_entretien, heure_entretien, lieu, lien_visio, message_complementaire,
              envoye_le, statut_envoi, erreur
         FROM convocations_entretien WHERE candidature_id = $1 ORDER BY envoye_le DESC`,
      [candidature.id]
    );
    delete candidature.user_id;
    res.json({ candidature, evaluation, convocations });
  } catch (err) {
    console.error("[présélection] Détail candidature :", err);
    res.status(500).json({ error: "Erreur serveur" });
  }
}

// ------------------------------------------------------------------------------------
// Convocation à un entretien
// ------------------------------------------------------------------------------------

function lireConvocation(body = {}) {
  const t = (v, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const d = {
    poste: t(body.poste, 255),
    nomCandidat: t(body.nom_candidat, 200),
    date: t(body.date, 10),
    heure: t(body.heure, 5),
    lieu: t(body.lieu, 300),
    lienVisio: t(body.lien_visio, 500),
    messageComplementaire: t(body.message_complementaire, 3000),
  };
  const erreurs = {};
  if (!d.poste) erreurs.poste = "Le titre du poste est requis.";
  if (!d.nomCandidat) erreurs.nom_candidat = "Le nom du candidat est requis.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || Number.isNaN(Date.parse(d.date))) erreurs.date = "Date invalide.";
  else if (d.date < new Date().toISOString().slice(0, 10)) erreurs.date = "La date de l'entretien est déjà passée.";
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(d.heure)) erreurs.heure = "Heure invalide (format HH:MM).";
  if (!d.lieu && !d.lienVisio) erreurs.lieu = "Indiquez le lieu de l'entretien ou un lien de visioconférence.";
  if (d.lienVisio && !/^https?:\/\/[^\s<>"]+$/i.test(d.lienVisio)) erreurs.lien_visio = "Le lien doit commencer par http:// ou https://";
  return { d, erreurs };
}

async function chargerCandidaturePourConvocation(id) {
  const { rows } = await pool.query(
    `SELECT c.id, c.nom, c.email, c.user_id, c.offre_id, o.titre AS titre_offre, o.employeur
       FROM candidatures c LEFT JOIN offres o ON o.id = c.offre_id WHERE c.id = $1`,
    [id]
  );
  return rows[0] || null;
}

// POST /candidatures/:id/convocation/apercu — renvoie le message tel qu'il sera envoyé
export async function apercuConvocation(req, res) {
  if (!idValide(req.params.id)) return res.status(400).json({ error: "Candidature invalide" });
  const cand = await chargerCandidaturePourConvocation(req.params.id).catch(() => null);
  if (!cand) return res.status(404).json({ error: "Candidature introuvable" });
  const { d, erreurs } = lireConvocation(req.body);
  if (Object.keys(erreurs).length) return res.status(400).json({ error: "Formulaire incomplet", erreurs });
  const message = construireConvocation({ ...d, employeur: cand.employeur });
  res.json({ destinataire: cand.email, expediteur: ADRESSE_RECRUTEMENT, ...message });
}

// POST /candidatures/:id/convocation
export async function envoyerConvocation(req, res) {
  if (!idValide(req.params.id)) return res.status(400).json({ error: "Candidature invalide" });
  try {
    const cand = await chargerCandidaturePourConvocation(req.params.id);
    if (!cand) return res.status(404).json({ error: "Candidature introuvable" });
    const { d, erreurs } = lireConvocation(req.body);
    if (Object.keys(erreurs).length) return res.status(400).json({ error: "Formulaire incomplet", erreurs });

    const { sujet, texte, html } = construireConvocation({ ...d, employeur: cand.employeur });
    let erreurEnvoi = null;
    try {
      await envoyerMail({ to: cand.email, subject: sujet, text: texte, html });
    } catch (err) {
      erreurEnvoi = err?.message || String(err);
    }

    const { rows } = await pool.query(
      `INSERT INTO convocations_entretien
         (candidature_id, offre_id, poste, nom_candidat, email_candidat, date_entretien, heure_entretien,
          lieu, lien_visio, message_complementaire, envoye_par, statut_envoi, erreur)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, date_entretien, heure_entretien, lieu, lien_visio, envoye_le, statut_envoi`,
      [
        cand.id, cand.offre_id, d.poste, d.nomCandidat, cand.email, d.date, d.heure,
        d.lieu || null, d.lienVisio || null, d.messageComplementaire || null,
        req.user?.id || null, erreurEnvoi ? "echec" : "envoye", erreurEnvoi,
      ]
    );

    if (erreurEnvoi) {
      console.error("[présélection] Convocation non envoyée :", erreurEnvoi);
      return res.status(502).json({ error: `La convocation n'a pas pu être envoyée : ${erreurEnvoi}` });
    }

    await pool.query("UPDATE candidatures SET statut = 'entretien' WHERE id = $1", [cand.id]);
    if (cand.user_id) {
      await creerNotification(
        cand.user_id,
        "statut_candidature",
        `Vous êtes convoqué(e) à un entretien pour « ${d.poste} » : consultez votre messagerie.`,
        "/mes-candidatures"
      ).catch(() => {});
    }
    res.json({ message: `Convocation envoyée à ${cand.email}.`, convocation: rows[0], statut: "entretien" });
  } catch (err) {
    console.error("[présélection] Convocation :", err);
    res.status(500).json({ error: "Erreur serveur lors de la convocation" });
  }
}

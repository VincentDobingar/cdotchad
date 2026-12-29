// 📁 backend/services/recrutbank.js
//
// Envoi d'une candidature reçue sur cdotchad.com vers le portail RecrutBank
// (POST {apiUrl}/candidats/postuler, multipart : prenom, nom, email, telephone, poste,
// cv, lettre, attestation[]). Chaque candidature n'est transférée qu'une fois ; un échec
// est journalisé et peut être relancé depuis la page Présélection.

import fs from "fs";
import path from "path";
import { pool } from "../config/db.js";
import { RECRUTBANK } from "../config/recrutbank.js";
import { cheminAbsolu } from "./preselection/extraction.js";
import { listerAttestationsSupplementaires } from "./candidatureAttestations.js";

const EXTENSIONS = new Set([".pdf", ".doc", ".docx", ".txt"]);
const TYPES = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".txt": "text/plain",
};

let tablePrete = false;
async function assurerTable() {
  if (tablePrete) return;
  // Même définition que sql/migrations/011_transferts_recrutbank.sql (rejouable)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS transferts_recrutbank (
      candidature_id integer PRIMARY KEY REFERENCES candidatures(id) ON DELETE CASCADE,
      offre_id integer,
      poste text NOT NULL,
      statut text NOT NULL CHECK (statut IN ('envoye', 'echec')),
      numero_dossier text,
      token_suivi text,
      erreur text,
      tentatives integer NOT NULL DEFAULT 1,
      envoye_le timestamp without time zone NOT NULL DEFAULT now()
    )`);
  tablePrete = true;
}

export const posteRecrutbank = (offreId, titreOffre = "") => {
  const configure = RECRUTBANK.postesParOffre[Number(offreId)];
  if (configure) return configure;
  const titre = String(titreOffre || "").trim();
  return titre || null;
};

// « Mahamat Abakar Saleh » → prénom « Mahamat Abakar », nom « Saleh » (dernier mot)
export function decouperNom(complet) {
  const mots = String(complet || "").trim().split(/\s+/).filter(Boolean);
  if (mots.length === 0) return { prenom: "", nom: "" };
  if (mots.length === 1) return { prenom: mots[0], nom: mots[0] };
  return { prenom: mots.slice(0, -1).join(" "), nom: mots[mots.length - 1] };
}

async function fichier(cheminRelatif, nomEnvoye) {
  const absolu = cheminAbsolu(cheminRelatif);
  if (!absolu) return null;
  const stat = await fs.promises.stat(absolu).catch(() => null);
  if (!stat || stat.size === 0 || stat.size > RECRUTBANK.tailleMaxFichier) return null;
  let ext = path.extname(absolu).toLowerCase();
  const tampon = await fs.promises.readFile(absolu);
  // Les pièces reprises du profil sont renommées .pdf : on se fie au contenu réel
  if (tampon.slice(0, 4).toString() === "%PDF") ext = ".pdf";
  else if (tampon[0] === 0x50 && tampon[1] === 0x4b) ext = ".docx";
  if (!EXTENSIONS.has(ext)) return null;
  return { blob: new Blob([tampon], { type: TYPES[ext] }), nom: `${nomEnvoye}${ext}` };
}

async function enregistrer(c, poste, statut, { numero = null, token = null, erreur = null } = {}) {
  await pool.query(
    `INSERT INTO transferts_recrutbank (candidature_id, offre_id, poste, statut, numero_dossier, token_suivi, erreur, envoye_le)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (candidature_id) DO UPDATE
       SET statut = EXCLUDED.statut, numero_dossier = EXCLUDED.numero_dossier, token_suivi = EXCLUDED.token_suivi,
           erreur = EXCLUDED.erreur, poste = EXCLUDED.poste, envoye_le = now(),
           tentatives = transferts_recrutbank.tentatives + 1`,
    [c.id, c.offre_id, poste, statut, numero, token, erreur]
  );
}

/**
 * Transfère une candidature vers RecrutBank si son offre y est rattachée.
 * Ne lève jamais d'exception. Renvoie { statut: 'envoye'|'echec'|'ignore'|'deja_envoye', ... }.
 */
export async function transfererCandidature(candidatureId, { fetchImpl = globalThis.fetch } = {}) {
  let c;
  let poste;
  try {
    await assurerTable();
    const { rows } = await pool.query(
      `SELECT c.id, c.offre_id, c.nom, c.email, c.telephone, c.cv_path, c.lettre_path, c.diplome_path, c.date_candidature,
              o.titre AS titre_offre,
              u.nom AS u_nom, u.prenom AS u_prenom, t.statut AS statut_transfert
         FROM candidatures c
         LEFT JOIN offres o ON o.id = c.offre_id
         LEFT JOIN users u ON u.id = c.user_id
         LEFT JOIN transferts_recrutbank t ON t.candidature_id = c.id
        WHERE c.id = $1`,
      [candidatureId]
    );
    c = rows[0];
    if (!c) return { statut: "ignore", raison: "candidature introuvable" };
    poste = posteRecrutbank(c.offre_id, c.titre_offre);
    if (!poste) return { statut: "ignore", raison: "offre non rattachée à RecrutBank" };
    if (c.statut_transfert === "envoye") return { statut: "deja_envoye" };
    if (!(new Date(c.date_candidature) >= RECRUTBANK.depuis)) {
      return { statut: "ignore", raison: "candidature antérieure à la mise en place de l'API RecrutBank" };
    }
    if (!RECRUTBANK.apiKey) {
      const erreur = "Clé API RecrutBank manquante (RECRUTBANK_API_KEY).";
      await enregistrer(c, poste, "echec", { erreur });
      return { statut: "echec", erreur };
    }

    const parties = decouperNom(c.nom);
    const prenom = (c.u_prenom || "").trim() || parties.prenom;
    const nom = (c.u_nom || "").trim() || parties.nom;
    const base = `${prenom}_${nom}`.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").slice(0, 40);

    const cv = await fichier(c.cv_path, `CV_${base}`);
    if (!cv) {
      await enregistrer(c, poste, "echec", { erreur: "CV absent, trop volumineux (> 15 Mo) ou dans un format non accepté (PDF, DOC, DOCX, TXT)." });
      return { statut: "echec", erreur: "CV non transférable" };
    }
    const fd = new FormData();
    fd.append("prenom", prenom);
    fd.append("nom", nom);
    fd.append("email", c.email);
    fd.append("telephone", c.telephone || "");
    fd.append("poste", poste);
    fd.append("cv", cv.blob, cv.nom);
    const lettre = await fichier(c.lettre_path, `Lettre_${base}`);
    if (!lettre) {
      const erreur = "Lettre obligatoire absente, trop volumineuse ou dans un format non accepté.";
      await enregistrer(c, poste, "echec", { erreur });
      return { statut: "echec", erreur };
    }
    fd.append("lettre", lettre.blob, lettre.nom);
    const cheminsAttestations = [c.diplome_path, ...(await listerAttestationsSupplementaires(c.id))].filter(Boolean);
    if (cheminsAttestations.length === 0) {
      const erreur = "Attestation obligatoire absente.";
      await enregistrer(c, poste, "echec", { erreur });
      return { statut: "echec", erreur };
    }
    for (const [index, chemin] of cheminsAttestations.entries()) {
      const attestation = await fichier(chemin, `Attestation_${index + 1}_${base}`);
      if (!attestation) {
        const erreur = `Attestation ${index + 1} illisible, trop volumineuse ou dans un format non accepté.`;
        await enregistrer(c, poste, "echec", { erreur });
        return { statut: "echec", erreur };
      }
      fd.append(cheminsAttestations.length === 1 ? "attestation" : "attestation[]", attestation.blob, attestation.nom);
    }

    const reponse = await fetchImpl(`${RECRUTBANK.apiUrl}/candidats/postuler`, {
      method: "POST",
      headers: { "X-API-KEY": RECRUTBANK.apiKey },
      body: fd,
      signal: AbortSignal.timeout(RECRUTBANK.delaiMs),
    });
    const corps = await reponse.json().catch(() => ({}));
    // 409 « déjà soumis » : RecrutBank a déjà ce candidat pour ce poste (envoi précédent
    // abouti malgré un délai dépassé, double dépôt, ou candidature faite directement sur
    // le portail). Le dossier est bien chez RecrutBank : on le compte comme transmis.
    const messageRecrutbank = String(corps.error || corps.message || "");
    if (reponse.status === 409 && /d[eé]j[aà]\s+soumis/i.test(messageRecrutbank.normalize("NFC"))) {
      await enregistrer(c, poste, "envoye", {
        erreur: "Déjà présente dans RecrutBank (même e-mail, même poste) : non dupliquée.",
      });
      return { statut: "envoye", deja_present: true };
    }
    if (!reponse.ok) {
      const erreur = `RecrutBank a refusé la candidature (HTTP ${reponse.status}) : ${corps.error || corps.message || "sans détail"}`;
      await enregistrer(c, poste, "echec", { erreur });
      return { statut: "echec", erreur };
    }
    await enregistrer(c, poste, "envoye", { numero: corps.numero_dossier || null, token: corps.token || null });
    return { statut: "envoye", numero_dossier: corps.numero_dossier || null };
  } catch (err) {
    const erreur = err?.name === "TimeoutError" ? "RecrutBank n'a pas répondu à temps." : err?.message || String(err);
    console.error("[RecrutBank] Transfert impossible pour la candidature", candidatureId, erreur);
    if (c && poste) await enregistrer(c, poste, "echec", { erreur }).catch(() => {});
    return { statut: "echec", erreur };
  }
}

/** État des transferts d'une offre : { poste, transferts: {candidature_id: {...}} } ou null. */
export async function etatTransfertsOffre(offreId) {
  const { rows: offres } = await pool.query("SELECT titre FROM offres WHERE id = $1", [offreId]);
  const poste = posteRecrutbank(offreId, offres[0]?.titre);
  if (!poste) return null;
  await assurerTable();
  const { rows } = await pool.query(
    `SELECT candidature_id, statut, numero_dossier, erreur, envoye_le, tentatives
       FROM transferts_recrutbank WHERE offre_id = $1`,
    [offreId]
  );
  return {
    poste,
    depuis: RECRUTBANK.depuis.toISOString(),
    transferts: Object.fromEntries(rows.map((r) => [r.candidature_id, r])),
  };
}

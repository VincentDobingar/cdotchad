// 📁 backend/services/preselection/extraction.js
//
// Extraction du texte des pièces de candidature (CV, lettre) pour la présélection.
// Formats lus : PDF (texte), Word .docx, .txt. Un PDF scanné (image) ne contient pas de
// texte : il est signalé « illisible » et la candidature part en examen manuel.
//
// Les bibliothèques (pdfjs-dist, mammoth) sont chargées à la demande : si elles ne sont
// pas installées sur le serveur, la présélection fonctionne quand même (dossier marqué
// illisible) au lieu de faire tomber le backend.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Racine du backend : les chemins enregistrés en base sont relatifs à elle (« uploads/cv/… »)
const RACINE_BACKEND = path.resolve(__dirname, "..", "..");
const TAILLE_MAX = 15 * 1024 * 1024;

let pdfjs;
let mammoth;

async function chargerPdfjs() {
  if (pdfjs === undefined) {
    try {
      pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    } catch {
      pdfjs = null;
      console.warn("[présélection] pdfjs-dist non installé : les CV PDF ne seront pas lus (npm install).");
    }
  }
  return pdfjs;
}

// Texte d'un PDF, page par page (15 pages au plus : un CV n'en a jamais autant)
async function texteDuPdf(lib, tampon) {
  const doc = await lib.getDocument({
    data: new Uint8Array(tampon),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  try {
    let texte = "";
    for (let i = 1; i <= Math.min(doc.numPages, 15); i++) {
      const page = await doc.getPage(i);
      const contenu = await page.getTextContent();
      for (const item of contenu.items) texte += (item.str || "") + (item.hasEOL ? "\n" : " ");
      texte += "\n";
    }
    return texte;
  } finally {
    await doc.destroy();
  }
}

async function chargerMammoth() {
  if (mammoth === undefined) {
    try {
      mammoth = (await import("mammoth")).default;
    } catch {
      mammoth = null;
      console.warn("[présélection] mammoth non installé : les CV Word ne seront pas lus (npm install).");
    }
  }
  return mammoth;
}

export function cheminAbsolu(cheminRelatif) {
  if (!cheminRelatif) return null;
  const propre = String(cheminRelatif).replace(/^\/?(backend|api)\//, "").replace(/^\/+/, "");
  const absolu = path.resolve(RACINE_BACKEND, propre);
  // Sécurité : on ne lit que sous le dossier du backend
  if (!absolu.startsWith(RACINE_BACKEND + path.sep)) return null;
  return absolu;
}

// Repère le type réel du fichier (les pièces reprises du profil candidat sont renommées en .pdf)
function typeFichier(tampon, nom) {
  if (tampon.slice(0, 4).toString() === "%PDF") return "pdf";
  if (tampon[0] === 0x50 && tampon[1] === 0x4b) return "docx"; // archive ZIP (docx)
  const ext = path.extname(nom || "").toLowerCase();
  if (ext === ".txt") return "txt";
  return "inconnu";
}

/**
 * Lit le texte d'une pièce. Ne lève jamais d'exception.
 * @returns {Promise<{texte:string, lisible:boolean, format:string, erreur?:string}>}
 */
export async function extraireTexte(cheminRelatif) {
  const absolu = cheminAbsolu(cheminRelatif);
  if (!absolu) return { texte: "", lisible: false, format: "absent", erreur: "Chemin invalide" };
  try {
    const stat = await fs.promises.stat(absolu);
    if (stat.size > TAILLE_MAX) return { texte: "", lisible: false, format: "trop_volumineux" };
    const tampon = await fs.promises.readFile(absolu);
    const format = typeFichier(tampon, absolu);
    let texte = "";
    if (format === "pdf") {
      const lib = await chargerPdfjs();
      if (lib) texte = await texteDuPdf(lib, tampon);
    } else if (format === "docx") {
      const lib = await chargerMammoth();
      if (lib) texte = (await lib.extractRawText({ buffer: tampon })).value || "";
    } else if (format === "txt") {
      texte = tampon.toString("utf8");
    }
    texte = texte.replace(/\u0000/g, "").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    // Certains PDF détachent les lettres accentuées (« Universit é », « f é vrier ») : on les recolle
    texte = texte
      .replace(/(\p{Ll}) ([àâäéèêëîïôöùûüç]) (?=\p{Ll})/gu, "$1$2")
      .replace(/(\p{Ll}) ([àâäéèêëîïôöùûüç])(?=[\s.,;:)]|$)/gu, "$1$2");
    const lisible = texte.replace(/\s/g, "").length >= 120;
    return { texte, lisible, format };
  } catch (err) {
    return { texte: "", lisible: false, format: "erreur", erreur: err?.message || String(err) };
  }
}

// 📁 backend/services/preselection/extraction.js
//
// Extraction du texte des pièces de candidature (CV, lettre) pour la présélection.
// Formats lus : PDF (texte), Word .docx, .txt. Un PDF scanné (image), ou dont la couche
// texte est elle-même une mauvaise reconnaissance, est relu par OCR (pdftoppm + tesseract)
// quand ces outils sont installés sur le serveur ; sinon il est signalé « illisible » et la
// candidature part en examen manuel.
//
// Les bibliothèques (pdfjs-dist, mammoth) sont chargées à la demande : si elles ne sont
// pas installées sur le serveur, la présélection fonctionne quand même (dossier marqué
// illisible) au lieu de faire tomber le backend.

import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";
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
      // Les morceaux d'une même ligne se suivent sans espace quand ils se touchent : on n'en
      // ajoute un que s'il y a un vrai blanc entre eux (sinon « amplitu de », « c onformité »).
      let prec = null;
      for (const item of contenu.items) {
        const s = item.str || "";
        const [, , , d = 0, x = 0, y = 0] = item.transform || [];
        const h = Math.abs(d) || item.height || 10;
        if (prec && !prec.eol) {
          const memeLigne = Math.abs(y - prec.y) < h * 0.5;
          if (!memeLigne) texte += " ";
          else if (x - prec.fin > h * 0.12 && !/\s$/.test(texte) && !/^\s/.test(s)) texte += " ";
        }
        texte += s;
        if (item.hasEOL) texte += "\n";
        if (s.length || item.hasEOL) prec = { y, fin: x + (item.width || 0), eol: !!item.hasEOL };
      }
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

// ------------------------------------------------------------------------------------
// OCR (facultatif) : pdftoppm (poppler) + tesseract (fra+eng), s'ils sont présents
// ------------------------------------------------------------------------------------
const OCR_PAGES_MAX = 3;
let ocrDisponible;
function executer(cmd, args, timeout) {
  return new Promise((ok, ko) => execFile(cmd, args, { timeout, maxBuffer: 20 * 1024 * 1024 }, (err, stdout) => (err ? ko(err) : ok(stdout))));
}
async function outilsOcr() {
  if (ocrDisponible === undefined) {
    if (process.env.PRESELECTION_OCR === "off") ocrDisponible = false;
    else {
      try {
        await executer("pdftoppm", ["-v"], 5000).catch((e) => { if (e.code === "ENOENT") throw e; });
        const langues = await executer("tesseract", ["--list-langs"], 5000);
        ocrDisponible = /\bfra\b/.test(langues) ? "fra+eng" : "eng";
      } catch {
        ocrDisponible = false;
      }
    }
  }
  return ocrDisponible;
}
async function texteOcr(absolu) {
  const langues = await outilsOcr();
  if (!langues) return null;
  const dossier = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ocr-cv-"));
  try {
    await executer("pdftoppm", ["-r", "200", "-png", "-l", String(OCR_PAGES_MAX), absolu, path.join(dossier, "p")], 60000);
    const images = (await fs.promises.readdir(dossier)).filter((f) => f.endsWith(".png")).sort();
    let texte = "";
    for (const img of images) texte += (await executer("tesseract", [path.join(dossier, img), "stdout", "-l", langues], 90000)) + "\n";
    return texte;
  } catch {
    return null;
  } finally {
    fs.promises.rm(dossier, { recursive: true, force: true }).catch(() => {});
  }
}
// Part des mots abîmés (« tl[]A », « t-inite,J ») : signe d'une couche texte issue d'une mauvaise OCR
function partMotsAbimes(texte) {
  const mots = texte.match(/\S+/g) || [];
  if (!mots.length) return 1;
  const abimes = mots.filter((w) => /\p{L}[\[\]{}|\\^~*<>@#$%&=!?;,.:"]\p{L}/u.test(w) || /\p{Ll}\p{Lu}+\p{Ll}/u.test(w)).length;
  return abimes / mots.length;
}
function nettoyer(texte) {
  return texte
    .replace(/\u0000/g, "").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim()
    // Certains PDF détachent les lettres accentuées (« Universit é », « f é vrier ») : on les recolle
    .replace(/(\p{Ll}) ([àâäéèêëîïôöùûüç]) (?=\p{Ll})/gu, "$1$2")
    .replace(/(\p{Ll}) ([àâäéèêëîïôöùûüç])(?=[\s.,;:)]|$)/gu, "$1$2");
}
const estLisible = (texte) => texte.replace(/\s/g, "").length >= 120;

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
    texte = nettoyer(texte);
    let ocr = false;
    // PDF scanné, ou couche texte abîmée : on tente l'OCR et on garde la meilleure lecture
    if (format === "pdf" && (!estLisible(texte) || partMotsAbimes(texte) > 0.035)) {
      const lu = await texteOcr(absolu);
      const propre = lu ? nettoyer(lu) : "";
      if (estLisible(propre) && (!estLisible(texte) || partMotsAbimes(propre) < partMotsAbimes(texte))) {
        texte = propre;
        ocr = true;
      }
    }
    return { texte, lisible: estLisible(texte), format, ocr };
  } catch (err) {
    return { texte: "", lisible: false, format: "erreur", erreur: err?.message || String(err) };
  }
}

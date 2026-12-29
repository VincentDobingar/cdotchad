// 📁 backend/services/preselection/commun.js
//
// Éléments partagés par toutes les grilles : analyse de la lettre de motivation,
// niveau d'anglais, et commentaire lisible (« synthèse ») qui oriente la lecture du
// recruteur. Le recruteur ouvre lui-même les dossiers : le commentaire dit ce qui a été
// repéré dans les POSTES du CV, et ce qu'il faut vérifier.

import { normaliser } from "./texte.js";

// ------------------------------------------------------------------------------------
// Lettre de motivation
// ------------------------------------------------------------------------------------

const VIDES = new Set("le la les de des du un une et ou a au aux en dans pour par sur avec que qui ce cette ces mon ma mes votre vos notre nos je vous il elle est sont etre avoir".split(" "));

function mots(texte) {
  return normaliser(texte).match(/[a-z0-9]+/g)?.filter((m) => m.length > 2 && !VIDES.has(m)) || [];
}
function trigrammes(liste) {
  const s = new Set();
  for (let i = 0; i + 2 < liste.length; i++) s.add(liste.slice(i, i + 3).join(" "));
  return s;
}

/**
 * Lettre : lisible ? personnalisée (cite le poste ou l'employeur) ? recopie de l'offre ?
 * « recopie » = part des trigrammes de la lettre présents mot pour mot dans l'offre.
 */
export function analyserLettre(texteLettre, offre = {}) {
  const t = String(texteLettre || "");
  const lisible = t.replace(/\s/g, "").length >= 300;
  if (!lisible) return { lisible: false, personnalisee: false, recopie: 0, enAnglais: false };
  const tn = normaliser(t);
  const motsTitre = mots(offre.titre).filter((m) => m.length > 3);
  const titreCite = motsTitre.length ? motsTitre.filter((m) => tn.includes(m)).length / motsTitre.length >= 0.5 : false;
  const employeur = mots(offre.employeur).filter((m) => m.length > 3 && m !== "tchad");
  const employeurCite = employeur.some((m) => tn.includes(m));
  const tl = trigrammes(mots(t));
  const to = trigrammes(mots([offre.description, offre.attributions, offre.competences, offre.experience, offre.formation].filter(Boolean).join(" ")));
  let communs = 0;
  for (const g of tl) if (to.has(g)) communs += 1;
  const recopie = tl.size ? Math.round((communs / tl.size) * 100) : 0;
  const anglaisMots = (tn.match(/\b(the|and|with|for|experience|bank|team|clients?)\b/g) || []).length;
  const francaisMots = (tn.match(/\b(les|des|pour|avec|dans|une)\b/g) || []).length;
  return {
    lisible: true,
    personnalisee: titreCite || employeurCite,
    titreCite,
    employeurCite,
    recopie, // en %
    enAnglais: anglaisMots > francaisMots,
  };
}

// ------------------------------------------------------------------------------------
// Anglais
// ------------------------------------------------------------------------------------

const PREUVE_ANGLAIS = /\b(toeic|toefl|ielts|cambridge|fce|cae|cpe|b2|c1|c2|bilingue|bilingual|courant|fluent|fluently|professionnel|professional|avance|advanced|native|maternelle|tres bon|excellent|lu,? ecrit,? parle|operationnel|business english)\b/;
const NIVEAU_FAIBLE = /\b(notions?|debutant|basique|elementaire|scolaire|a1|a2|faible|moyen|passable|en cours d'apprentissage|beginner|basic|intermediaire)\b/;

/** 2 = attesté (certification ou niveau courant), 1 = cité sans niveau, 0 = absent ou faible. */
export function niveauAnglais(texteNormalise) {
  const re = /\b(anglais|english)\b/g;
  let m;
  let meilleur = { niveau: 0, libelle: "non mentionné" };
  while ((m = re.exec(texteNormalise))) {
    const autour = texteNormalise.slice(Math.max(0, m.index - 25), m.index + 60).split(/[;|•\n]/).find((x) => x.includes(m[0])) || "";
    if (PREUVE_ANGLAIS.test(autour)) {
      let preuve = autour.match(PREUVE_ANGLAIS)[0];
      if (/^(b2|c1|c2|toeic|toefl|ielts|fce|cae|cpe)$/.test(preuve)) preuve = preuve.toUpperCase();
      return { niveau: 2, libelle: `attesté (${preuve})` };
    }
    if (NIVEAU_FAIBLE.test(autour)) meilleur = meilleur.niveau >= 1 ? meilleur : { niveau: 0, libelle: `faible (${autour.match(NIVEAU_FAIBLE)[0]})` };
    else meilleur = { niveau: 1, libelle: "cité, sans niveau précisé" };
  }
  // Certification citée seule (TOEIC 880…)
  if (meilleur.niveau < 2 && /\b(toeic|toefl|ielts)\b/.test(texteNormalise)) return { niveau: 2, libelle: "attesté (certification)" };
  return meilleur;
}

// ------------------------------------------------------------------------------------
// Commentaire lisible
// ------------------------------------------------------------------------------------

const NOMS = {
  "societe generale": "Société Générale", sgt: "Société Générale Tchad", "banque commerciale du chari": "Banque Commerciale du Chari",
  "commercial bank": "Commercial Bank", "banque agricole": "Banque Agricole", "bank of africa": "Bank of Africa",
  "credit du sahel": "Crédit du Sahel", "express union": "Express Union", "nsia banque": "NSIA Banque",
};
const SIGLES = new Set(["uba", "bsic", "cbt", "bcc", "sgt", "boa", "bgfi", "bicec", "nsia", "ucec", "emf", "lcb", "cca", "bhci", "kcb", "fbn", "beac", "bdeac", "bceao", "boad", "bidc", "absa", "scb"]);
export function nomPropre(n) {
  if (NOMS[n]) return NOMS[n];
  if (SIGLES.has(n) || n.length <= 3) return n.toUpperCase();
  return n.replace(/(^|[\s'-])([a-z])/g, (x, a, b) => a + b.toUpperCase());
}
const ans = (n) => `${String(n).replace(".", ",")} an${n >= 2 ? "s" : ""}`;

/** Phrase de synthèse du parcours, à lire avant d'ouvrir le CV. */
export function construireSynthese(parcours, { anglais, lettre } = {}) {
  const morceaux = [];
  if (parcours.nbPostes) {
    let exp = `${ans(parcours.anneesTotal)} d'expérience`;
    if (parcours.anneesBanque > 0) {
      exp += ` dont ${ans(parcours.anneesBanque)} en banque`;
      const noms = parcours.etablissements.filter((e) => !/microfinance|credit du sahel|express union|ucec|finadev/.test(e)).slice(0, 3).map(nomPropre);
      if (noms.length) exp += ` (${noms.join(", ")})`;
    } else if (parcours.anneesMicrofinance > 0) {
      exp += ` dont ${ans(parcours.anneesMicrofinance)} en microfinance`;
    } else {
      exp += ", aucune en banque détectée";
    }
    if (parcours.stages) exp += ` (+ ${parcours.stages} stage${parcours.stages > 1 ? "s" : ""})`;
    morceaux.push(exp);
    if (parcours.anneesCorporate > 0) morceaux.push(`${ans(parcours.anneesCorporate)} auprès de la clientèle entreprises`);
    if (parcours.anneesManagement > 0) {
      morceaux.push(
        parcours.tailleEquipeMax
          ? `encadrement : équipe de ${parcours.tailleEquipeMax} (${ans(parcours.anneesManagement)})`
          : `${ans(parcours.anneesManagement)} à des postes d'encadrement`
      );
    }
    if (parcours.produits.length) morceaux.push(parcours.produits.join(", ").toLowerCase() + " dans ses postes");
    if (parcours.realisationsChiffrees) morceaux.push(`${parcours.realisationsChiffrees} résultat(s) chiffré(s)`);
  } else {
    morceaux.push(parcours.stages ? `uniquement ${parcours.stages} stage(s) repéré(s)` : "postes et dates non repérés automatiquement");
  }
  if (anglais) morceaux.push(`anglais ${anglais.libelle}`);
  if (lettre) {
    if (!lettre.lisible) morceaux.push("lettre illisible ou absente");
    else if (lettre.recopie >= 25) morceaux.push(`lettre reprenant l'offre (${lettre.recopie} %)`);
    else morceaux.push(lettre.personnalisee ? "lettre personnalisée" : "lettre générique");
  }
  const phrase = morceaux.join(" · ");
  return phrase.charAt(0).toUpperCase() + phrase.slice(1) + ".";
}

/** Version compacte des postes pour l'affichage (sans le texte du CV). */
export function postesCompacts(parcours) {
  return parcours.postes.slice(0, 12).map((p) => ({
    intitule: p.intitule,
    duree_mois: p.mois,
    secteur: p.secteur,
    etablissement: p.nomEtablissement ? nomPropre(p.nomEtablissement) : null,
    corporate: p.corporate,
    management: p.management,
    equipe: p.tailleEquipe,
    stage: p.stage,
  }));
}

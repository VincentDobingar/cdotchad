// 📁 backend/services/preselection/parcours.js
//
// Lecture du parcours professionnel d'un CV (règles, sans IA) : découpe la rubrique
// « Expérience » en postes datés, puis, pour chaque poste, repère le secteur de
// l'employeur (banque, microfinance, autre), le segment de clientèle (entreprises /
// corporate ou particuliers), les responsabilités d'encadrement et les résultats chiffrés.
//
// But : distinguer ce que le candidat a FAIT (dans ses postes) de ce qu'il CITE.
// Module pur, testable isolément.

import { normaliser } from "./texte.js";

// ------------------------------------------------------------------------------------
// Référentiels (en minuscules, sans accents)
// ------------------------------------------------------------------------------------

// Banques et établissements financiers réglementés : Tchad, CEMAC, groupes panafricains
// et internationaux, institutions financières régionales.
const BANQUES = [
  "ecobank", "uba", "united bank for africa", "orabank", "oragroup", "societe generale", "sgt", "sgtchad", "sgci", "sgbci",
  "attijari", "attijariwafa", "bsic", "commercial bank", "cbt", "banque commerciale du chari", "bcc", "banque agricole",
  "banque sahelo", "afriland", "bgfi", "bicec", "bicis", "scb cameroun", "coris", "bank of africa", "boa", "standard bank",
  "stanbic", "access bank", "citibank", "citi", "bnp", "bnp paribas", "bicici", "nsia banque", "banque atlantique",
  "atlantic", "cbao", "cca bank", "credit du congo", "lcb", "la congolaise de banque", "ubc", "sgbc", "banque populaire",
  "bmce", "bank of commerce", "fbn", "first bank", "zenith", "gtbank", "guaranty trust", "afreximbank", "bdeac", "beac",
  "bceao", "banque centrale", "banque africaine de developpement", "african development bank", "bad", "boad", "bidc",
  "absa", "barclays", "equity bank", "kcb", "diamond bank", "ecobank transnational", "banque de l'habitat", "bhci",
  "union bancaire", "banque internationale", "banque", "bank", "bancaire", "etablissement de credit", "etablissement financier",
];
// Microfinance (établissements réglementés mais hors segment corporate)
const MICROFINANCE = [
  "microfinance", "micro-finance", "micro finance", "emf", "ucec", "finadev", "express union", "credit du sahel",
  "caisse d'epargne", "caisse populaire", "mutuelle d'epargne", "cooperative d'epargne", "coopec", "advans", "cofina",
  "pamecas", "fucec", "asusu", "acep",
];
const SEGMENT_CORPORATE = /\b(corporate|grandes? entreprises?|grands? comptes?|multinationales?|mnc|clientele entreprises?|entreprises? et institutionnels?|banque d'affaires|institutionnels?|key accounts?|large corporates?|\bge\b|pme ?\/ ?ge|clients? entreprises?)\b/;
const SEGMENT_RETAIL = /\b(particuliers?|retail|banque de detail|guichet|caissier|caissiere|clientele privee|grand public|teller)\b/;
const BACK_OFFICE = /\b(back[- ]office|operations? bancaires?|traitement des operations|saisie|archiv)/;
const TITRE_MANAGEMENT = /\b(chef|responsable|directeur|directrice|director|head|manager|superviseur|superviseure|coordinateur|coordinatrice|team lead(er)?|gerant|gerante|dg|dga|daf|drh|chef de division|chef de service|chef d'agence|chef de departement)\b/;
const VERBE_MANAGEMENT = /\b(encadre(ment|r|e)?|manage(ment|r|e)?|supervis(e|er|ion)|dirig(e|er|eant)|anim(e|er|ation) (d'une|de l'|l')? ?equipe|pilot(e|er|age) (d'une|de l'|l')? ?equipe|gestion d'(une )?equipe)\b/;
// « équipe de 6 », « team of 12 » ou « 8 chargés d'affaires » (jamais « 120 grands comptes »)
const TAILLE_EQUIPE = /\b(?:equipe|team|staff)\s+(?:de|of|d'environ|composee de)?\s*(\d{1,3})\b|\b(\d{1,3})\s+(?:collaborateurs?|personnes?|agents?|charges? d'affaires|charges? de clientele|etp|analystes?|commerciaux|conseillers?|gestionnaires?|membres?|subordonnes?)\b/g;
const STAGE = /\b(stage|stagiaire|intern(ship)?|apprenti|volontaire|benevole)\b/;
const CHIFFRE = /(\+\s?\d+[\d\s.,]*\s?%|\d+[\d\s.,]*\s?%|\d+[\d\s.,]*\s?(?:mds?|milliards?|millions?|m(?:\s|$)|k|fcfa|xaf|xof|usd|eur|€|\$)|\bnbi\b[^.\n]{0,30}\d)/g;

export const FAMILLES_PRODUITS = {
  "Trade finance": /\b(trade finance|credit documentaire|credits documentaires|lettres? de credit|\blc\b|remises? documentaires?|garanties? bancaires?|cautions?|operations? (avec l')?etranger|import[- ]export)\b/,
  "Cash management": /\b(cash management|gestion de tresorerie|solutions de tresorerie|tresorerie des entreprises|paiements? de masse|collecte de fonds)\b/,
  "Crédit corporate": /\b(credit d'investissement|credits d'investissement|financements? structures?|prets? syndiques?|syndication|credit corporate|analyse (de )?credit|lignes? de credit|lignes? de tresorerie|credit[- ]bail|leasing|affacturage|financement de projets?)\b/,
};

function contient(liste, t) {
  return liste.find((m) => new RegExp(`(^|[^a-z])${m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(t)) || null;
}

// ------------------------------------------------------------------------------------
// Découpage en postes
// ------------------------------------------------------------------------------------
// Les CV réels mélangent les formats de date (« Mars 2019 – à ce jour », « 12/12/2023 -
// 23/08/2025 », « 01 oct. 2023 – 15 juin 2024 », « Mars à Mai 2019 », « 2010_2011 »,
// « Depuis le 02 oct. 2024 ») et, en PDF à deux colonnes, l'ordre du texte est brouillé :
// le titre « Expérience » peut être loin de ses postes. On lit donc TOUTES les périodes
// du CV, et chacune est classée (poste / formation) d'après son propre contexte.

const MOIS = {
  jan: 1, janv: 1, janvier: 1, january: 1, fev: 2, fevr: 2, fevrier: 2, feb: 2, february: 2, mar: 3, mars: 3, march: 3,
  avr: 4, avril: 4, apr: 4, april: 4, mai: 5, may: 5, juin: 6, jun: 6, june: 6, juil: 7, juillet: 7, jul: 7, july: 7,
  aou: 8, aout: 8, aug: 8, august: 8, sep: 9, sept: 9, septembre: 9, september: 9, oct: 10, octobre: 10, october: 10,
  nov: 11, novembre: 11, november: 11, dec: 12, decembre: 12, december: 12,
};
const MOIS_RE = "janv(?:ier)?|jan(?:uary)?|fevr(?:ier)?|fev|feb(?:ruary)?|mars|mar(?:ch)?|avr(?:il)?|apr(?:il)?|mai|may|juin|june?|juil(?:let)?|july?|aout|aou|aug(?:ust)?|sept(?:embre|ember)?|sep|oct(?:obre|ober)?|nov(?:embre|ember)?|dec(?:embre|ember)?";
// Un jeton de date : 12/12/2023 · 09/2021 · 11 - 09 - 2025 · 2019 · [02] oct. [2024] · Décembre 2021
const RE_DATE = new RegExp(
  `(?:(\\d{1,2})\\s*[/.-]\\s*)?(?:(\\d{1,2})\\s*[/.-]\\s*)?((?:19|20)\\d{2})(?!\\d)|(?:(\\d{1,2})(?:er)?\\s+)?\\b(${MOIS_RE})\\.?(?:\\s+((?:19|20)\\d{2}))?(?![a-z])`,
  "g"
);
const RE_SEP = /^\s*(?:-+|_+|\/|a|au|to|until|jusqu'(?:a|au|en))\s*(?:le\s+)?$/;
const RE_EN_COURS = /^\s*(?:-+|_+|a|au|to|jusqu'a)?\s*(a ce jour|aujourd'hui|ce jour|present|presente?|actuellement|actuel|maintenant|now|en cours|current|date|nos jours)\b/;
const RE_NAISSANCE = /\b(nee?s? le|naissance|ne\(e\) le|date of birth|birth)\b/;

const MOTS_FORMATION = /\b(licence|master|masters|bac|baccalaureat|bts|dut|deug|doctorat|universite|university|ecole|institut|lycee|college|diplome|mba|primaire|secondaire|bepc|cep|cursus|etudiant|formation|certificat|certification|seminaire|atelier|cours en ligne|mooc)\b/;
const MOTS_POSTE = /\b(stage|stagiaire|charge|chargee|assistant|assistante|responsable|chef|agent|employe|employee|conseiller|conseillere|caissier|caissiere|comptable|gestionnaire|directeur|directrice|consultant|consultante|analyste|ingenieur|technicien|enseignant|secretaire|commercial|commerciale|auditeur|controleur|manager|coordinateur|coordinatrice|superviseur|operateur|officer|intern|volontaire|benevole|banque|bank|societe|entreprise|ong|ministere|cabinet|sarl|s\.a|sa\b|recrute|poste)\b/;
const MOTS_POSTE_METIER = /\b(stage|stagiaire|charge|chargee|assistant|assistante|responsable|chef|agent|employe|employee|conseiller|conseillere|caissier|caissiere|comptable|gestionnaire|directeur|directrice|consultant|consultante|analyste|ingenieur|technicien|enseignant|secretaire|commercial|commerciale|auditeur|controleur|manager|coordinateur|coordinatrice|superviseur|operateur|officer|intern|volontaire|benevole|recrute|poste)\b/;
const MOTS_SERVICE = /\b(service|departement|department|direction|operations|team member|desk|agence|succursale)\b/;
const TITRES_EXPERIENCE = /^(experiences?( professionnelles?)?|parcours professionnel|historique professionnel|emplois? occupes?|work experience|professional experience|employment( history)?|experience|carriere)\b/;
const TITRES_FORMATION = /^(formations?|education|etudes|diplomes?( obtenus)?|cursus|parcours academique|formation academique)\b/;
const TITRES_AUTRES = /^(competences|skills|langues|languages|centres? d'interets?|loisirs|references|informations? personnelles|profil|objectif|projets?|publications|distinctions)\b/;

function versMois(t, maintenant) {
  // Renvoie { abs, aAnnee } : mois absolu (année*12 + mois-1) ou null si pas d'année
  if (t.annee === null) return { abs: null, mois: t.mois };
  return { abs: t.annee * 12 + ((t.mois || 1) - 1), mois: t.mois };
}

function jetonsDate(ligne) {
  const res = [];
  RE_DATE.lastIndex = 0;
  let m;
  while ((m = RE_DATE.exec(ligne))) {
    if (m[3]) {
      // numérique : jj/mm/aaaa, mm/aaaa ou aaaa
      const mois = m[2] ? Number(m[2]) : m[1] ? Number(m[1]) : null;
      res.push({ debut: m.index, fin: m.index + m[0].length, annee: Number(m[3]), mois: mois && mois <= 12 ? mois : null });
    } else if (m[5]) {
      const cle = m[5].replace(".", "");
      const mois = MOIS[cle] || MOIS[cle.slice(0, 4)] || MOIS[cle.slice(0, 3)] || null;
      // « mai » isolé sans année ni jour est trop ambigu (verbe, prénom…) : ignoré
      if (!m[6] && !m[4] && cle === "mai") continue;
      res.push({ debut: m.index, fin: m.index + m[0].length, annee: m[6] ? Number(m[6]) : null, mois });
    }
  }
  return res;
}

/** Périodes trouvées dans une ligne : [{debutAbs, finAbs, enCours, approx}] */
function periodesDeLaLigne(ligne, maintenant) {
  if (RE_NAISSANCE.test(ligne)) return [];
  const j = jetonsDate(ligne);
  const out = [];
  const utilises = new Set();
  for (let k = 0; k < j.length; k++) {
    if (utilises.has(k)) continue;
    const a = j[k];
    const apres = ligne.slice(a.fin);
    // « depuis (le) <date> » ou « <date> à ce jour »
    const avant = ligne.slice(Math.max(0, a.debut - 12), a.debut);
    if (/depuis\s*(le\s*)?$/.test(avant) || RE_EN_COURS.test(apres)) {
      if (a.annee) out.push({ d: a.annee * 12 + ((a.mois || 1) - 1), f: maintenant, enCours: true });
      continue;
    }
    const b = j[k + 1];
    if (b && RE_SEP.test(ligne.slice(a.fin, b.debut))) {
      const anneeA = a.annee ?? b.annee;
      if (anneeA && b.annee) {
        const d = anneeA * 12 + ((a.mois || 1) - 1);
        const f = b.annee * 12 + ((b.mois || (a.mois && !a.annee ? 12 : 12)) - 1);
        out.push({ d, f: b.mois ? f : b.annee * 12 + 11, enCours: false });
        utilises.add(k + 1);
        continue;
      }
    }
  }
  return out;
}

/**
 * @returns {{postes: Array, rubriqueTrouvee: boolean}}
 */
export function decouperPostes(texteCv, aujourdHui = new Date()) {
  const maintenant = aujourdHui.getFullYear() * 12 + aujourdHui.getMonth();
  let lignes = normaliser(texteCv)
    // Chiffres coupés par certains PDF : « 12 - 09 - 20 24 », « 0 6 - 04 - 2026 »
    .replace(/(\d{1,2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*)(19|20) (\d{2})\b/g, "$1$2$3")
    .replace(/\b(\d) (\d)(\s*[-/.]\s*\d{1,2}\s*[-/.]\s*(?:19|20)\d{2})/g, "$1$2$3")
    // Année sur deux chiffres : « 01/11/21 », « 16/12/20 » (jour/mois/année) → 2021, 2020
    .replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{2})\b(?!\s*[/.]\d)/g, (m, j, mo, a) => (Number(mo) >= 1 && Number(mo) <= 12 ? `${j}/${mo}/${Number(a) <= 40 ? "20" : "19"}${a}` : m))
    // Plage de jours dans un même mois : « 18 – 25 juillet 2025 »
    .replace(new RegExp(`\\b(\\d{1,2})\\s*-\\s*(\\d{1,2})\\s+(${MOIS_RE})\\.?\\s+((?:19|20)\\d{2})`, "g"), "$1 $3 $4 - $2 $3 $4")
    .split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // Période coupée en fin de ligne : « 13 Juin 2022 à » / « ce jour », « 02 Février » / « 2017 au 30 » / « Janvier 2018 »
  const recollees = [];
  for (let i = 0; i < lignes.length; i++) {
    let l = lignes[i];
    let garde = 0;
    while (
      i + 1 < lignes.length && garde < 3 &&
      (/(?:^|\s)(?:a|au|-|du|depuis|to)$/.test(l) || /\b(?:au|a)\s+\d{1,2}$/.test(l) ||
        (jetonsDate(l).length && jetonsDate(l).every((t) => t.annee === null) && l.replace(RE_DATE, "").trim().length <= 3 && /^(?:19|20)\d{2}/.test(lignes[i + 1])))
    ) {
      l = `${l} ${lignes[i + 1]}`;
      i += 1;
      garde += 1;
    }
    recollees.push(l);
  }
  lignes = recollees;
  // Une période coupée en deux lignes (« 11 - 09 - 2025 » / « 31 - 07 - 2026 ») est recollée
  const fusion = [];
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i];
    const n = lignes[i + 1];
    const seuleDate = (x) => x && jetonsDate(x).length === 1 && x.replace(RE_DATE, "").replace(/[\s\-_–:|│/]+/g, "").length <= 3;
    if (seuleDate(l) && n && (seuleDate(n) || RE_EN_COURS.test(n)) && !periodesDeLaLigne(l, maintenant).length) {
      fusion.push(/^\s*[-–_]/.test(n) || /[-–_]\s*$/.test(l) ? `${l} ${n}` : `${l} - ${n}`);
      i += 1;
    } else fusion.push(l);
  }
  lignes = fusion;

  let rubrique = null;
  let rubriqueTrouvee = false;
  const reperes = []; // { index, d, f, enCours, rubrique }
  lignes.forEach((l, index) => {
    const court = l.replace(/[^a-z' ]/g, " ").replace(/\s+/g, " ").trim();
    if (l.length <= 45) {
      if (TITRES_EXPERIENCE.test(court)) { rubrique = "exp"; rubriqueTrouvee = true; }
      else if (TITRES_FORMATION.test(court)) rubrique = "formation";
      else if (TITRES_AUTRES.test(court)) rubrique = "autre";
    }
    for (const p of periodesDeLaLigne(l, maintenant)) reperes.push({ index, ...p, rubrique });
  });

  const postes = [];
  reperes.forEach((r, k) => {
    if (!(r.f >= r.d && r.f <= maintenant + 1 && r.f - r.d <= 45 * 12 && r.d >= 1970 * 12)) return;
    let finBloc = k + 1 < reperes.length ? Math.max(reperes[k + 1].index, r.index + 1) : Math.min(lignes.length, r.index + 12);
    // Les lignes courtes non à puces juste avant la période suivante sont son en-tête
    while (k + 1 < reperes.length && finBloc - 1 > r.index && lignes[finBloc - 1].length <= 90 && !/^[•\-–o▪►✓›*●■]\s/.test(lignes[finBloc - 1]) && reperes[k + 1].index - finBloc < 2) finBloc -= 1;
    const blocLignes = lignes.slice(r.index, Math.min(finBloc, r.index + 12));
    // Contexte de la période : sa ligne (dates ôtées), la précédente et la suivante
    const contexte = [lignes[r.index - 1] || "", lignes[r.index].replace(RE_DATE, " "), lignes[r.index + 1] || ""].join(" ");
    const ligneSeule = lignes[r.index].replace(RE_DATE, " ");
    // Un employeur connu (banque, microfinance) ou un service nommé autour des dates signe un poste,
    // même quand la mise en page à deux colonnes a mis la période sous un autre titre
    const employeurConnu = !MOTS_FORMATION.test(contexte) && (contient(BANQUES, contexte) || contient(MICROFINANCE, contexte) || MOTS_SERVICE.test(contexte));
    const estPoste = MOTS_POSTE.test(ligneSeule) || ((MOTS_POSTE.test(contexte) || employeurConnu) && !MOTS_FORMATION.test(ligneSeule));
    // « Master Banque », « Licence en techniques bancaires » : un diplôme, même s'il cite la banque
    const estFormation = MOTS_FORMATION.test(ligneSeule) && !MOTS_POSTE_METIER.test(ligneSeule);
    if (estFormation || (!estPoste && r.rubrique === "formation")) return;
    if (!estPoste && r.rubrique !== "exp") return;
    // En-tête au-dessus des dates (intitulé, employeur) : jusqu'à 2 lignes courtes, hors
    // puces de missions et hors lignes déjà rattachées à une autre période
    const entete = [];
    for (let j = r.index - 1; j >= Math.max(0, r.index - 2); j--) {
      const lj = lignes[j];
      if (!lj || lj.length > 90 || /^[•\-–o▪►✓›*●■]\s/.test(lj) || periodesDeLaLigne(lj, maintenant).length) break;
      if (k > 0 && j <= reperes[k - 1].index) break;
      entete.unshift(lj);
    }
    postes.push({
      debut: r.d,
      fin: r.f,
      mois: r.f - r.d + (r.enCours ? 0 : 1),
      lignes: [...entete, ...blocLignes],
      enteteTaille: entete.length,
    });
  });
  // Doublons (même période relevée deux fois) écartés
  const vus = new Set();
  const uniques = postes.filter((p) => { const c = `${p.debut}-${p.fin}`; if (vus.has(c)) return false; vus.add(c); return true; });
  return { postes: uniques.map((p) => analyserPoste(p)), rubriqueTrouvee };
}

function analyserPoste(p) {
  const texte = p.lignes.join("\n");
  const tete = p.lignes.slice(0, (p.enteteTaille || 0) + 2).join(" "); // en-tête, dates, ligne suivante
  const microfinance = contient(MICROFINANCE, texte);
  const banque = microfinance ? null : contient(BANQUES, tete) || contient(BANQUES.filter((b) => b.length > 4 && !["banque", "bancaire"].includes(b)), texte);
  const tailles = [];
  for (const m of texte.matchAll(TAILLE_EQUIPE)) {
    const n = Number(m[1] || m[2]);
    if (n >= 2 && n <= 500) tailles.push(n);
  }
  const titreManagement = TITRE_MANAGEMENT.test(tete) && !STAGE.test(tete);
  const verbeManagement = VERBE_MANAGEMENT.test(texte);
  const produits = Object.entries(FAMILLES_PRODUITS).filter(([, re]) => re.test(texte)).map(([n]) => n);
  return {
    debut: p.debut,
    fin: p.fin,
    mois: p.mois,
    intitule: p.lignes.slice(0, (p.enteteTaille || 0) + 1).join(" ").replace(RE_DATE, " ").replace(/\b(depuis le|depuis|a ce jour|aujourd'hui)\b/g, " ").replace(/[│|]/g, " ").replace(/\s*[-–_:]\s*(?=[-–_:]|$)/g, " ").replace(/\s+/g, " ").replace(/^[\s:–-]+/, "").trim().slice(0, 120),
    secteur: microfinance ? "microfinance" : banque ? "banque" : "autre",
    nomEtablissement: microfinance || (banque && !["banque", "bank", "bancaire", "etablissement de credit", "etablissement financier"].includes(banque) ? banque : null),
    corporate: SEGMENT_CORPORATE.test(texte),
    retail: SEGMENT_RETAIL.test(texte),
    backOffice: BACK_OFFICE.test(texte) && !SEGMENT_CORPORATE.test(texte),
    stage: STAGE.test(tete),
    management: titreManagement || verbeManagement || tailles.length > 0,
    tailleEquipe: tailles.length ? Math.max(...tailles) : null,
    produits,
    chiffres: (texte.match(CHIFFRE) || []).filter((c) => !/^(19|20)\d{2}$/.test(c.trim())).length,
    texte, // texte normalisé du poste, pour les grilles (jamais enregistré)
  };
}

// ------------------------------------------------------------------------------------
// Synthèse du parcours
// ------------------------------------------------------------------------------------

const ans = (mois) => Math.round((mois / 12) * 10) / 10;

// Durée couverte par une liste de postes, sans compter deux fois les chevauchements
function moisCouverts(postes) {
  const p = postes.map((x) => [x.debut, x.debut + x.mois]).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cur = null;
  for (const [d, f] of p) {
    if (!cur || d > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [d, f]; }
    else cur[1] = Math.max(cur[1], f);
  }
  if (cur) total += cur[1] - cur[0];
  return total;
}

/** Années couvertes par les postes qui vérifient `filtre` (chevauchements comptés une fois). */
export function anneesPostes(postes, filtre = () => true) {
  return ans(moisCouverts(postes.filter((p) => !p.stage && filtre(p))));
}

export function analyserParcours(texteCv, aujourdHui = new Date()) {
  const { postes, rubriqueTrouvee } = decouperPostes(texteCv, aujourdHui);
  // Poste sans employeur nommé, inclus dans la période d'un poste en banque ou en microfinance
  // (« UBA Tchad — depuis 2019 » puis « Team Member, Trade Operations — 2022-2024 ») : même employeur
  for (const x of postes) {
    if (x.secteur !== "autre" || x.nomEtablissement) continue;
    const parent = postes.find((y) => y !== x && y.secteur !== "autre" && y.debut <= x.debut && y.fin >= x.fin);
    if (parent) { x.secteur = parent.secteur; x.nomEtablissement = parent.nomEtablissement; x.herite = true; }
  }
  const pro = postes.filter((p) => !p.stage);
  const banque = pro.filter((p) => p.secteur === "banque");
  const micro = pro.filter((p) => p.secteur === "microfinance");
  const corporate = banque.filter((p) => p.corporate);
  const management = pro.filter((p) => p.management);
  const managementBanque = management.filter((p) => p.secteur !== "autre");

  // Trous de plus de 12 mois entre deux postes consécutifs
  const tries = [...pro].sort((a, b) => a.debut - b.debut);
  let trous = 0;
  let finMax = null;
  for (const p of tries) {
    if (finMax !== null && p.debut - finMax > 12) trous += 1;
    finMax = finMax === null ? p.fin : Math.max(finMax, p.fin);
  }
  // Progression : un poste d'encadrement après des postes sans encadrement
  const premierMgmt = tries.findIndex((p) => p.management);
  const progression = premierMgmt > 0;

  const produits = [...new Set(pro.flatMap((p) => p.produits))];
  const etablissements = [...new Set(pro.filter((p) => p.nomEtablissement).map((p) => p.nomEtablissement))];

  return {
    nbPostes: pro.length,
    rubriqueTrouvee,
    anneesTotal: ans(moisCouverts(pro)),
    anneesBanque: ans(moisCouverts(banque)),
    anneesMicrofinance: ans(moisCouverts(micro)),
    anneesCorporate: ans(moisCouverts(corporate)),
    anneesManagement: ans(moisCouverts(management)),
    anneesManagementBanque: ans(moisCouverts(managementBanque)),
    tailleEquipeMax: Math.max(0, ...pro.map((p) => p.tailleEquipe || 0)) || null,
    produits,
    etablissements,
    realisationsChiffrees: pro.reduce((s, p) => s + p.chiffres, 0),
    postesCourts: pro.filter((p) => p.mois < 12 && p.fin - p.debut < 12).length,
    trous,
    progression,
    retailExclusif: banque.length + micro.length > 0 && corporate.length === 0 && pro.filter((p) => p.secteur !== "autre").every((p) => p.retail || p.backOffice || p.secteur === "microfinance"),
    stages: postes.filter((p) => p.stage).length,
    postes,
  };
}

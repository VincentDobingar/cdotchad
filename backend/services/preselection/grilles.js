// 📁 backend/services/preselection/grilles.js
//
// Grilles de présélection propres à une offre, définies par le client.
// Une offre absente de GRILLES_PAR_OFFRE utilise la grille générique (scoring.js).
//
// Principe retenu avec le client (déc. 2026) : la grille ORDONNE et EXPLIQUE ; elle
// n'écarte personne. Les critères éliminatoires du client deviennent des « points
// bloquants à vérifier », affichés avec le commentaire, et le recruteur tranche.

import crypto from "crypto";
import { normaliser } from "./texte.js";
import { analyserParcours, anneesPostes, FAMILLES_PRODUITS } from "./parcours.js";
import { analyserLettre, niveauAnglais, construireSynthese, postesCompacts, nomPropre as nomAffiche } from "./commun.js";
import { empreinteCriteres, niveauCandidat, niveauExige } from "./scoring.js";

const SEGMENT_CORPORATE = /\b(corporate|grandes? entreprises?|grands? comptes?|multinationales?|mnc|clientele entreprises?)\b/;
const fr = (n) => String(n).replace(".", ",");

// ------------------------------------------------------------------------------------
// Critères communs (cohérence du parcours, qualité du CV, lettre, diplôme)
// ------------------------------------------------------------------------------------
function critereProgression(p, seuilAnnees, anneesMetier) {
  let pts = 0;
  if (p.realisationsChiffrees >= 2) pts += 1;
  if ((p.progression || anneesMetier >= seuilAnnees) && p.trous === 0 && p.postesCourts <= 1) pts += 1;
  return {
    label: "Cohérence et progression du parcours",
    max: 2,
    points: pts,
    detecte: [
      `${p.realisationsChiffrees} résultat(s) chiffré(s)`,
      p.progression ? "progression vers l'encadrement" : null,
      p.trous ? `${p.trous} interruption(s) de plus d'un an` : null,
      p.postesCourts > 1 ? `${p.postesCourts} postes de moins d'un an` : null,
    ].filter(Boolean).join(", "),
  };
}
function critereQualite(p) {
  const pts = p.nbPostes >= 2 && p.realisationsChiffrees >= 1 ? 1 : 0;
  return { label: "Qualité et clarté du CV", max: 1, points: pts, detecte: pts ? "postes datés, résultats chiffrés" : "missions sans résultats chiffrés ou postes non datés" };
}
function critereLettre(lettre) {
  return {
    label: "Lettre de motivation",
    max: 1,
    points: lettre.lisible && lettre.personnalisee && lettre.recopie < 25 ? 1 : 0,
    detecte: !lettre.lisible ? "illisible ou absente" : lettre.recopie >= 25 ? `reprend le texte de l'offre (${lettre.recopie} %)` : lettre.personnalisee ? "personnalisée" : "générique (poste et employeur non cités)",
  };
}
function alertesParcours(p, lettre) {
  const a = [];
  if (p.trous) a.push(`${p.trous} interruption(s) de plus d'un an dans le parcours.`);
  if (p.postesCourts > 1) a.push(`${p.postesCourts} postes de moins d'un an.`);
  if (lettre.lisible && lettre.recopie >= 25) a.push(`Lettre reprenant le texte de l'offre (${lettre.recopie} % de passages identiques).`);
  return a;
}
const LIB_NIVEAU = { 2: "Bac+2", 3: "Bac+3", 4: "Bac+4", 5: "Bac+5", 8: "Doctorat" };
function controleDiplome(offre, tnTout) {
  const exige = niveauExige(offre.diplome, offre.formation);
  const detecte = niveauCandidat(tnTout);
  if (exige === null) return null;
  if (detecte === null) return "Niveau de diplôme non identifié : à vérifier.";
  if (detecte < exige) return `Diplôme ${LIB_NIVEAU[detecte] || "Bac+" + detecte} pour ${LIB_NIVEAU[exige] || "Bac+" + exige} exigé.`;
  return null;
}
const SEUILS_14 = [
  { code: "tres_bon", min: 11 },
  { code: "bon", min: 9 },
  { code: "a_examiner", min: 7 },
  { code: "peu_adapte", min: 0 },
];

// ------------------------------------------------------------------------------------
// Grille MRC — Annexe C du client (barème sur 14)
// ------------------------------------------------------------------------------------
export const GRILLE_MRC = {
  id: "mrc-annexe-c",
  version: "2026-12-v1",
  libelle: "Grille du client — Chef de Division MRC (Annexe C)",
  max: 14,
  // Seuils du client : 11–14 entretien prioritaire, 9–10 vivier de réserve. En dessous,
  // « À examiner » (7–8) laisse au recruteur les dossiers proches du seuil.
  seuils: [
    { code: "tres_bon", min: 11 },
    { code: "bon", min: 9 },
    { code: "a_examiner", min: 7 },
    { code: "peu_adapte", min: 0 },
  ],
  anneesBanqueMin: 6,

  evaluer({ parcours, tnCv, anglais, lettre }) {
    const p = parcours;
    const lignes = {};
    const bloquants = [];
    const aVerifier = [];

    // 1. Portefeuille Corporate / Multinationales / Grandes Entreprises (0–3)
    let pts = 0;
    if (p.anneesCorporate >= 5) pts = 3;
    else if (p.anneesCorporate >= 2) pts = 2;
    else if (p.anneesCorporate > 0) pts = 1;
    else if (p.anneesBanque > 0 && SEGMENT_CORPORATE.test(tnCv)) pts = 1;
    lignes.portefeuille = {
      label: "Portefeuille Corporate / Grandes Entreprises",
      max: 3,
      points: pts,
      detecte: p.anneesCorporate > 0 ? `${fr(p.anneesCorporate)} an(s) en clientèle entreprises (banque)` : pts ? "segment entreprises cité, durée non établie" : "non détecté",
    };
    if (!pts) bloquants.push("Aucune gestion de clientèle entreprises / grands comptes repérée dans les postes.");

    // 2. Management d'une équipe commerciale (0–3)
    pts = 0;
    if (p.anneesManagementBanque >= 3) pts = 3;
    else if (p.anneesManagementBanque > 0) pts = 2;
    else if (p.anneesManagement > 0) pts = 1;
    lignes.management = {
      label: "Management d'équipe commerciale",
      max: 3,
      points: pts,
      detecte: p.anneesManagement > 0
        ? `${fr(p.anneesManagement)} an(s) d'encadrement${p.anneesManagementBanque > 0 ? ` dont ${fr(p.anneesManagementBanque)} en banque` : " (hors banque)"}${p.tailleEquipeMax ? `, équipe jusqu'à ${p.tailleEquipeMax}` : ""}`
        : "non détecté",
    };
    if (!pts) bloquants.push("Aucun poste d'encadrement repéré (chef de division : management attendu).");

    // 3. Produits corporate (0–2)
    const citesCv = Object.entries(FAMILLES_PRODUITS).filter(([, re]) => re.test(tnCv)).map(([n]) => n);
    pts = p.produits.length >= 2 ? 2 : p.produits.length === 1 ? 1 : citesCv.length && p.anneesBanque > 0 ? 1 : 0;
    lignes.produits = {
      label: "Produits corporate",
      max: 2,
      points: pts,
      trouves: p.produits.length ? p.produits : citesCv.map((c) => `${c} (cité hors postes)`),
      manquants: Object.keys(FAMILLES_PRODUITS).filter((f) => !p.produits.includes(f) && !citesCv.includes(f)),
    };
    if (!pts) bloquants.push("Produits corporate (trade finance, cash management, crédit) non repérés.");

    // 4. Cohérence et progression du parcours (0–2)
    pts = 0;
    if (p.realisationsChiffrees >= 2) pts += 1;
    if ((p.progression || p.anneesBanque >= this.anneesBanqueMin) && p.trous === 0 && p.postesCourts <= 1) pts += 1;
    lignes.progression = {
      label: "Cohérence et progression du parcours",
      max: 2,
      points: pts,
      detecte: [
        `${p.realisationsChiffrees} résultat(s) chiffré(s)`,
        p.progression ? "progression vers l'encadrement" : null,
        p.trous ? `${p.trous} interruption(s) de plus d'un an` : null,
        p.postesCourts > 1 ? `${p.postesCourts} postes de moins d'un an` : null,
      ].filter(Boolean).join(", "),
    };
    if (p.trous) aVerifier.push(`${p.trous} interruption(s) de plus d'un an dans le parcours.`);
    if (p.postesCourts > 1) aVerifier.push(`${p.postesCourts} postes de moins d'un an.`);

    // 5. Anglais attesté (0–2)
    lignes.anglais = { label: "Anglais attesté", max: 2, points: anglais.niveau, detecte: anglais.libelle };
    if (anglais.niveau === 0) bloquants.push(`Anglais ${anglais.libelle} : maîtrise exigée pour le poste.`);
    else if (anglais.niveau === 1) aVerifier.push("Anglais cité sans niveau ni certification.");

    // 6. Qualité et clarté du CV (0–1)
    pts = p.nbPostes >= 2 && p.realisationsChiffrees >= 1 ? 1 : 0;
    lignes.qualite = { label: "Qualité et clarté du CV", max: 1, points: pts, detecte: pts ? "postes datés, résultats chiffrés" : "missions sans résultats chiffrés ou postes non datés" };

    // 7. Lettre de motivation (0–1)
    pts = lettre.lisible && lettre.personnalisee && lettre.recopie < 25 ? 1 : 0;
    lignes.lettre = {
      label: "Lettre de motivation",
      max: 1,
      points: pts,
      detecte: !lettre.lisible ? "illisible ou absente" : lettre.recopie >= 25 ? `reprend le texte de l'offre (${lettre.recopie} %)` : lettre.personnalisee ? "personnalisée" : "générique (poste et employeur non cités)",
    };
    if (lettre.lisible && lettre.recopie >= 25) aVerifier.push(`Lettre reprenant le texte de l'offre (${lettre.recopie} % de passages identiques).`);

    // Points bloquants issus des critères éliminatoires du client
    if (p.anneesBanque === 0 && p.anneesMicrofinance === 0) bloquants.unshift("Aucune expérience en banque repérée dans les postes.");
    else if (p.anneesBanque < this.anneesBanqueMin) bloquants.unshift(`${fr(p.anneesBanque)} an(s) en banque repéré(s) pour ${this.anneesBanqueMin} exigés.`);
    if (p.retailExclusif || (p.anneesMicrofinance > 0 && p.anneesBanque === 0)) bloquants.push("Parcours retail, microfinance ou back-office sans exposition corporate repérée.");

    return { lignes, bloquants: [...new Set(bloquants)], aVerifier };
  },
};

// ------------------------------------------------------------------------------------
// Grille Chargé de Trade Finance — proposée par DBS Africa sur le modèle de l'Annexe C,
// à partir de la fiche de poste (à valider par le client)
// ------------------------------------------------------------------------------------
const RE_TRADE = /\b(trade finance|credits? documentaires?|credoc|lettres? de credit|\blc\b|remises? documentaires?|garanties? (bancaires?|internationales?)|cautions?|stand[- ]by|transferts? internationaux|operations? (avec l')?(etranger|internationales?)|domiciliations?|apurements?|import[- ]?export|commerce international|swift|mt ?(700|760|103|202))\b/;
const FAMILLES_TRADE = {
  "Crédits documentaires": /\b(credits? documentaires?|credoc|lettres? de credit|\blc\b|mt ?700)\b/,
  "Remises documentaires": /\b(remises? documentaires?|encaissements? documentaires?)\b/,
  "Garanties et cautions": /\b(garanties? (bancaires?|internationales?)|cautions?|stand[- ]by|bid bond|performance bond|mt ?760)\b/,
  "Transferts / SWIFT": /\b(transferts? internationaux|swift|mt ?103|mt ?202|virements? internationaux)\b/,
  "Domiciliation et apurement": /\b(domiciliations?|apurements?|reglementation des changes|titres? d'importation)\b/,
  "Règles ICC (UCP 600, URDG, Incoterms)": /\b(ucp ?600|ruu ?600|rucc|urdg ?758|urdg|rug ?758|urc ?522|rue ?522|isp ?98|incoterms?|chambre de commerce internationale|\bicc\b)\b/,
};
export const GRILLE_TRADE_FINANCE = {
  id: "trade-finance-dbsa",
  version: "2026-12-v1",
  libelle: "Grille Chargé de Trade Finance — proposée par DBS Africa (modèle Annexe C, à valider par le client)",
  max: 14,
  seuils: SEUILS_14,
  evaluer({ parcours: p, tnCv, tnTout, lettre, offre }) {
    const lignes = {};
    const bloquants = [];
    const aTrade = anneesPostes(p.postes, (x) => x.secteur === "banque" && RE_TRADE.test(x.texte));
    const stageTrade = p.postes.some((x) => x.stage && RE_TRADE.test(x.texte));
    let pts = aTrade >= 4 ? 3 : aTrade >= 2 ? 2 : aTrade > 0 || stageTrade ? 1 : 0;
    lignes.trade = { label: "Expérience trade finance en banque", max: 3, points: pts, detecte: aTrade > 0 ? `${fr(aTrade)} an(s)` : stageTrade ? "stage uniquement" : "non détectée" };
    const noms = p.etablissements.slice(0, 3).map(nomAffiche);
    this._resume = [
      `${fr(p.anneesTotal)} an(s) d'expérience dont ${fr(p.anneesBanque)} en banque${noms.length ? ` (${noms.join(", ")})` : ""}` +
        (aTrade > 0 ? `, ${fr(aTrade)} en trade finance` : stageTrade ? ", trade finance en stage" : ", trade finance non repéré dans les postes"),
    ];
    if (aTrade < 2) bloquants.push(aTrade > 0 ? `${fr(aTrade)} an(s) de trade finance en banque pour 2 exigés.` : stageTrade ? "Trade finance pratiqué en stage uniquement (2 ans exigés)." : "Aucune expérience trade finance en banque repérée (2 ans exigés).");

    const stageBanque = p.postes.some((x) => x.stage && x.secteur === "banque");
    pts = p.anneesBanque >= 5 ? 3 : p.anneesBanque >= 2 ? 2 : p.anneesBanque > 0 || stageBanque || p.anneesMicrofinance > 0 ? 1 : 0;
    lignes.banque = { label: "Expérience bancaire", max: 3, points: pts, detecte: p.anneesBanque > 0 ? `${fr(p.anneesBanque)} an(s) en banque` : p.anneesMicrofinance > 0 ? `${fr(p.anneesMicrofinance)} an(s) en microfinance` : stageBanque ? "stage en banque uniquement" : "non détectée" };

    const familles = Object.entries(FAMILLES_TRADE).filter(([, re]) => re.test(tnCv)).map(([n]) => n);
    pts = familles.length >= 4 ? 2 : familles.length >= 2 ? 1 : 0;
    lignes.produits = { label: "Produits et règles du trade finance", max: 2, points: pts, trouves: familles, manquants: Object.keys(FAMILLES_TRADE).filter((f) => !familles.includes(f)) };
    if (familles.length) this._resume.push(familles.join(", ").toLowerCase());

    const lcb = /\b(lcb[- /]?ft|lbc[- /]?ft|kyc|blanchiment|conformite|compliance|aml|due diligence|sanctions et embargos)\b/.test(tnCv);
    const changes = /\b(reglementation des changes|beac|cemac|cobac|domiciliations?)\b/.test(tnCv);
    if (lcb || changes) this._resume.push([lcb && "LCB-FT / KYC", changes && "changes CEMAC / BEAC"].filter(Boolean).join(" et "));
    lignes.conformite = { label: "Conformité et réglementation", max: 2, points: (lcb ? 1 : 0) + (changes ? 1 : 0), trouves: [lcb && "LCB-FT / KYC", changes && "Changes CEMAC / BEAC"].filter(Boolean), manquants: [!lcb && "LCB-FT / KYC", !changes && "Changes CEMAC / BEAC"].filter(Boolean) };

    lignes.progression = critereProgression(p, 3, p.anneesBanque);
    lignes.qualite = critereQualite(p);
    lignes.lettre = critereLettre(lettre);

    if (p.anneesBanque === 0 && p.anneesMicrofinance === 0) bloquants.push(stageBanque ? "Expérience bancaire limitée à des stages." : "Aucune expérience en banque repérée dans les postes.");
    const dip = controleDiplome(offre, tnTout);
    if (dip) bloquants.push(dip);
    return { lignes, bloquants, aVerifier: alertesParcours(p, lettre) };
  },
};

// ------------------------------------------------------------------------------------
// Grille Assistant(e) de manager – chef(fe) de cabinet — proposée par DBS Africa sur le
// modèle de l'Annexe C, à partir de la fiche de poste (à valider par le client)
// ------------------------------------------------------------------------------------
const RE_ASSISTANAT = /\b(assistante?s? (de |du |d'|au |aux )?(direction|directeur|directrice|dg|dga|pdg|ministre|president|presidente|cabinet|manager|executif|executive|administrateur|coordonnateur|coordinateur|representant)|secretaires? (de direction|particulier|particuliere|general|generale|executif|executive|du (dg|directeur|ministre))|chef(fe)? de cabinet|charge(e)? de mission|attache(e)? de (direction|cabinet)|office manager|executive assistant|personal assistant|assistante? personnelle?|assistante? executi(f|ve))\b/;
const RE_SECTEUR_SOUHAITE = /\b(banque|bank|bancaire|assurances?|finance|microfinance|ministere|presidence|primature|assemblee nationale|ambassade|consulat|nations unies|\bonu\b|pnud|unicef|unhcr|hcr|oms|pam|fao|unfpa|ocha|banque mondiale|union europeenne|union africaine|cemac|ceeac|beac|organisation internationale|institutions? (publiques?|internationales?|financieres?|de la republique|etatiques?)|ong internationale|cooperation (allemande|francaise|suisse|internationale)|giz|usaid|\bafd\b|union bancaire|assureurs?)\b/;
const FAMILLES_GOUVERNANCE = {
  "Instances (CA, comité de direction)": /\b(conseil d'administration|comite de direction|codir|comite executif|assemblee generale|organes? sociaux|instances?)\b/,
  "PV et comptes rendus": /\b(proces[- ]verbaux|proces[- ]verbal|\bpv\b|comptes? rendus?|releves? de decisions)\b/,
  "Notes et correspondances": /\b(notes? de synthese|notes? (techniques?|de service)|correspondances?|discours|redaction (de|des) (courriers?|lettres?|notes?))\b/,
  "Agenda et déplacements": /\b(agenda|rendez[- ]vous|deplacements?|ordres? de mission|missions? officielles?|voyages?)\b/,
  "Courrier et archivage": /\b(courriers?|archivage|archives?|classement|ged|gestion electronique des documents)\b/,
  "Protocole et accueil": /\b(protocole|accueil des (personnalites|delegations|visiteurs)|evenements?|ceremonies?|receptions?)\b/,
};
export const GRILLE_ASSISTANT_DIRECTION = {
  id: "assistant-direction-dbsa",
  version: "2026-12-v1",
  libelle: "Grille Assistant(e) de manager – chef(fe) de cabinet — proposée par DBS Africa (modèle Annexe C, à valider par le client)",
  max: 14,
  seuils: SEUILS_14,
  evaluer({ parcours: p, tnCv, tnTout, lettre, offre }) {
    const lignes = {};
    const bloquants = [];
    const enTete = (x) => x.texte.split("\n").slice(0, 4).join(" ");
    const aDir = anneesPostes(p.postes, (x) => RE_ASSISTANAT.test(enTete(x)));
    const postesDir = p.postes.filter((x) => !x.stage && RE_ASSISTANAT.test(enTete(x)));
    let pts = aDir >= 3 ? 3 : aDir >= 1.5 ? 2 : aDir > 0 ? 1 : 0;
    lignes.direction = { label: "Assistance de haute direction", max: 3, points: pts, detecte: aDir > 0 ? `${fr(aDir)} an(s) auprès d'un dirigeant` : "non détectée" };
    this._resume = [
      `${fr(p.anneesTotal)} an(s) d'expérience` + (aDir > 0 ? ` dont ${fr(aDir)} auprès d'un dirigeant (${postesDir.length} poste${postesDir.length > 1 ? "s" : ""})` : ", aucune en assistance de direction repérée"),
    ];
    if (aDir < 3) bloquants.push(aDir > 0 ? `${fr(aDir)} an(s) auprès d'un haut dirigeant pour 3 exigés.` : "Aucun poste d'assistance de direction repéré (3 ans exigés).");

    pts = p.anneesTotal >= 5 ? 3 : p.anneesTotal >= 3 ? 2 : p.anneesTotal >= 1 ? 1 : 0;
    lignes.experience = { label: "Expérience professionnelle", max: 3, points: pts, detecte: `${fr(p.anneesTotal)} an(s)` };
    if (p.anneesTotal < 5) bloquants.push(`${fr(p.anneesTotal)} an(s) d'expérience pour 5 exigés.`);

    const aSecteur = anneesPostes(p.postes, (x) => x.secteur !== "autre" || RE_SECTEUR_SOUHAITE.test(x.texte));
    pts = aSecteur >= 2 ? 2 : aSecteur > 0 ? 1 : 0;
    lignes.secteur = { label: "Secteur (banque, assurance, institution, organisation internationale)", max: 2, points: pts, detecte: aSecteur > 0 ? `${fr(aSecteur)} an(s)` : "non détecté" };
    if (aSecteur > 0) this._resume.push(`${fr(aSecteur)} an(s) dans le secteur souhaité`);

    const familles = Object.entries(FAMILLES_GOUVERNANCE).filter(([, re]) => re.test(tnCv)).map(([n]) => n);
    pts = familles.length >= 4 ? 2 : familles.length >= 2 ? 1 : 0;
    lignes.gouvernance = { label: "Gouvernance, rédaction et organisation", max: 2, points: pts, trouves: familles, manquants: Object.keys(FAMILLES_GOUVERNANCE).filter((f) => !familles.includes(f)) };
    if (familles.length) this._resume.push(familles.map((f) => f.split(" (")[0].toLowerCase()).join(", "));

    lignes.progression = critereProgression(p, 5, p.anneesTotal);
    lignes.qualite = critereQualite(p);
    lignes.lettre = critereLettre(lettre);
    const dip = controleDiplome(offre, tnTout);
    if (dip) bloquants.push(dip);
    return { lignes, bloquants, aVerifier: alertesParcours(p, lettre) };
  },
};

// id d'offre → grille. Les autres offres utilisent la grille générique.
export const GRILLES_PAR_OFFRE = {
  25: GRILLE_MRC,
  26: GRILLE_ASSISTANT_DIRECTION,
  27: GRILLE_TRADE_FINANCE,
};

export function grillePourOffre(offre) {
  return GRILLES_PAR_OFFRE[Number(offre?.id)] || null;
}

/** Empreinte des critères appliqués : change si l'offre ou sa grille change. */
export function empreinteEvaluation(offre) {
  const g = grillePourOffre(offre);
  if (!g) return empreinteCriteres(offre);
  return crypto.createHash("sha1").update(`${g.id}|${g.version}|${empreinteCriteres(offre)}`).digest("hex");
}

function syntheseGrille(resume, parcours, lettre) {
  const m = [...resume];
  if (parcours.anneesManagement > 0) m.push(parcours.tailleEquipeMax ? `encadrement d'une équipe de ${parcours.tailleEquipeMax}` : `${fr(parcours.anneesManagement)} an(s) d'encadrement`);
  if (parcours.realisationsChiffrees) m.push(`${parcours.realisationsChiffrees} résultat(s) chiffré(s)`);
  if (parcours.stages) m.push(`${parcours.stages} stage(s)`);
  m.push(!lettre.lisible ? "lettre illisible ou absente" : lettre.recopie >= 25 ? `lettre reprenant l'offre (${lettre.recopie} %)` : lettre.personnalisee ? "lettre personnalisée" : "lettre générique");
  const phrase = m.join(" · ");
  return phrase.charAt(0).toUpperCase() + phrase.slice(1) + ".";
}

const LIBELLES = {
  tres_bon: "Entretien prioritaire",
  bon: "Réserve",
  a_examiner: "À examiner",
  peu_adapte: "Peu adapté",
  manuel: "À examiner manuellement",
};

/** Évaluation par la grille du client : même forme de résultat que la grille générique. */
export function evaluerAvecGrille(grille, offre, dossier, { aujourdHui = new Date() } = {}) {
  const texteCv = dossier.texteCv || "";
  const tnCv = normaliser([texteCv, dossier.texteComplementaire].filter(Boolean).join("\n"));
  const tnTout = normaliser([texteCv, dossier.texteLettre, dossier.texteComplementaire].filter(Boolean).join("\n"));
  const parcours = analyserParcours(texteCv, aujourdHui);
  const anglais = niveauAnglais(tnTout);
  const lettre = analyserLettre(dossier.texteLettre, offre);
  grille._resume = null;
  const { lignes, bloquants, aVerifier } = grille.evaluer({ parcours, tnCv, tnTout, anglais, lettre, offre });

  const note = Object.values(lignes).reduce((s, l) => s + l.points, 0);
  let niveau = grille.seuils.find((s) => note >= s.min).code;
  const cvLisible = dossier.cvLisible !== false && normaliser(texteCv).replace(/\s/g, "").length >= 120;
  const alertes = [...aVerifier];
  if (!cvLisible) {
    alertes.unshift("CV illisible automatiquement (document scanné, protégé ou format non pris en charge) : à lire manuellement.");
    niveau = "manuel";
  } else if (!parcours.nbPostes) {
    alertes.unshift("Postes et dates non repérés dans le CV : note probablement sous-estimée, à lire.");
  }

  return {
    score: Math.round((note / grille.max) * 100),
    niveau,
    niveau_label: LIBELLES[niveau],
    details: {
      version: `${grille.id}@${grille.version}`,
      grille: grille.libelle,
      bareme: { note, max: grille.max },
      criteres: lignes,
      eliminatoires: cvLisible ? bloquants : [],
      alertes,
      synthese: !cvLisible
        ? "CV non lisible automatiquement."
        : grille._resume
          ? syntheseGrille(grille._resume, parcours, lettre)
          : construireSynthese(parcours, { anglais: lignes.anglais ? anglais : null, lettre }),
      parcours: { ...Object.fromEntries(Object.entries(parcours).filter(([k]) => k !== "postes")), postes: postesCompacts(parcours) },
      lettre,
      cv_lisible: cvLisible,
      longueur_texte: texteCv.length,
    },
  };
}

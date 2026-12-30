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
// ------------------------------------------------------------------------------------
// Grille Chargé de Trade Finance — grille officielle du client (Annexe C, CDO Consulting
// Tchad pour Ecobank Tchad) : 7 critères sur 14, seuils 11 / 7.
// Principe : on note ce que le candidat a PRATIQUÉ dans ses postes (et non les mots cités),
// on écarte les phrases négatives (« aucune expérience en crédit documentaire »), la lettre
// ne sert qu'au critère qualité, et les stages ne comptent pas comme expérience.
// ------------------------------------------------------------------------------------
const NEGATION = /\b(aucune?|pas (de|d'|encore|eu|du)|sans|jamais|manque|lacunes?|a acquerir|souhaite (apprendre|decouvrir|me former|acquerir|approfondir)|desireux|n'ai|ne (maitrise|connais|possede))\b/;
// Lignes et phrases sans négation : « je n'ai pas encore traité de crédit documentaire » ne compte pas
function sansNegations(tn) {
  return String(tn || "")
    .split(/\n|(?<=[.;!?])\s+/)
    .filter((l) => !NEGATION.test(l))
    .join("\n");
}
const INSTRUMENTS_TF = {
  "Crédits documentaires": /\b(credits? documentaires?|credoc|lettres? de credit|\blc\b|letters? of credit|mt ?7\d\d)\b/,
  "Remises documentaires": /\b(remises? documentaires?|remdoc|encaissements? documentaires?|documentary collections?)\b/,
  "Garanties bancaires": /\b(garanties? (bancaires?|internationales?|a premiere demande)|cautions? (bancaires?|de soumission|de bonne execution|d'avance|de restitution)|stand[- ]?by|sblc|bid bonds?|performance bonds?|mt ?760|bank guarantees?)\b/,
};
const REGLES_TF = {
  "UCP 600": /\b(ucp ?600|ruu ?600|rucc ?600|rucc)\b/,
  "URDG 758": /\b(urdg ?758|urdg|rug ?758)\b/,
  "ISP 98": /\bisp ?98\b/,
  "Incoterms": /\bincoterms?\b/,
  "URC 522": /\b(urc ?522|rue ?522)\b/,
};
const RE_LCB = /\b(lcb[- /]?ft|lbc[- /]?ft|kyc|blanchiment|aml|conformite|compliance|due diligence|sanctions et embargos|cft)\b/;
const RE_CHANGES = /\b(risques? de change|positions? (de|en) devises|reglementation des changes|changes? (beac|cemac)|apurements?|domiciliations?|dfx ?\d*|allocations? (de devises|hebdomadaires?)|titres? d'importation|retrocessions?|operations? de change|foreign exchange|\bfx\b|clearance|controle des changes)\b/;
const RE_SWIFT_TRADE = /\b(mt ?7(\d\d|xx)|mt ?760|mt ?4(\d\d|xx)|mtn98|mt ?n98|mt ?799)\b/;
const RE_SWIFT_OUTILS = /\b(swift|mt ?103|mt ?202|transferts? internationaux|wire transfers?|virements? internationaux|e-?transfer|etransfer|amplitude|flex ?cube|t24|temenos|sygma|ibps|omni|core banking|delta bank)\b/;
const RE_CLIENT_ENTREPRISE = /\b(clientele (des )?entreprises?|entreprises? clientes?|corporate|grandes? entreprises?|pme|importateurs?|exportateurs?|operateurs? economiques|societes? (commerciales|clientes|du secteur)|clients? (corporate|entreprises?|professionnels)|entreprises? du secteur|dossiers? des entreprises)\b/;
const RE_ACCOMPAGNEMENT = /\b(conseil(ler|s)?|accompagn\w*|relation client\w*|portefeuille|charge(e)? de clientele|conseiller(e)? clientele|gestionnaire de comptes?|constitution (des |de )?dossiers?|montage (des |de )?dossiers?|assist(er|ance) (les|des) clients?)\b/;
// « Notions de… », « initiation à… » : une connaissance déclarée superficielle vaut moins qu'une maîtrise
const RE_NOTIONS = /\b(notions?|initiation|sensibilisation|connaissances? (de base|theoriques?|generales?)|familiarise)\b/;
const lignesSansNotions = (t) => t.split("\n").filter((l) => !RE_NOTIONS.test(l)).join("\n");
// Pratique générale des opérations internationales (sans instrument nommé)
const RE_OPERATIONS_TRADE = /\b(trade finance|trade (foreign )?operations?|operations? internationales?|commerce international|operations? documentaires?|import[- ]?export)\b/;
const RE_METIER_HORS_BANQUE = /\b(informaticien\w*|informatique|systemes? et reseaux|administrateur (systemes?|reseaux)|developpeur|developer|support it|helpdesk|technicien (informatique|reseau)|\bit\b)\b/;

function postesFinanciers(p) {
  return p.postes.filter((x) => !x.stage && (x.secteur === "banque" || x.secteur === "microfinance") && !RE_METIER_HORS_BANQUE.test(x.texte.split("\n").slice(0, 4).join(" ")));
}
function trouves(familles, t) {
  return Object.entries(familles).filter(([, re]) => re.test(t)).map(([n]) => n);
}

export const GRILLE_TRADE_FINANCE = {
  id: "trade-finance-client",
  version: "2027-01-v1",
  libelle: "Grille Chargé de Trade Finance — grille du client (Annexe C, CDO Consulting Tchad / Ecobank Tchad)",
  max: 14,
  seuils: SEUILS_14,
  evaluer({ parcours: p, tnCv, tnTout, lettre, offre }) {
    const lignes = {};
    const bloquants = [];
    const cv = sansNegations(tnCv);
    const roles = postesFinanciers(p);
    const textePostes = sansNegations(roles.map((x) => x.texte).join("\n"));
    const texteStages = sansNegations(p.postes.filter((x) => x.stage).map((x) => x.texte).join("\n"));
    const anneesFin = anneesPostes(roles);

    // 1. Instruments (0-3) : pratiqués dans un poste financier, sinon seulement cités
    const pratique = trouves(INSTRUMENTS_TF, textePostes);
    const cites = trouves(INSTRUMENTS_TF, cv);
    const enStage = trouves(INSTRUMENTS_TF, texteStages);
    const operationsTrade = RE_OPERATIONS_TRADE.test(textePostes);
    const niveauPratique = pratique.length + (operationsTrade && pratique.length < 2 ? 1 : 0);
    let pts = niveauPratique >= 2 ? 3 : niveauPratique === 1 ? 2 : cites.length || enStage.length ? 1 : 0;
    // Sans au moins un an en poste dans le secteur financier, la connaissance déclarée vaut au plus 1
    const junior = anneesFin < 1;
    if (junior) pts = Math.min(pts, 1);
    lignes.instruments = {
      label: "Maîtrise des instruments (crédits documentaires, remises, garanties)", max: 3, points: pts,
      detecte: pratique.length ? `pratiqués en poste : ${pratique.join(", ").toLowerCase()}${operationsTrade ? " (opérations internationales)" : ""}` : operationsTrade ? "opérations internationales / trade finance en poste, instruments non détaillés" : cites.length ? `cités sans pratique repérée en poste : ${cites.join(", ").toLowerCase()}` : enStage.length ? "vus en stage uniquement" : "non repérés",
    };

    // 2. Règles et usances internationales (0-2)
    const regles = trouves(REGLES_TF, cv);
    const reglesMaitrisees = trouves(REGLES_TF, lignesSansNotions(cv));
    lignes.regles = { label: "Règles et usances internationales (UCP 600, URDG 758, ISP 98, Incoterms)", max: 2, points: reglesMaitrisees.length >= 2 && !junior ? 2 : regles.length ? 1 : 0, trouves: regles, detecte: regles.length && reglesMaitrisees.length < 2 && reglesMaitrisees.length < regles.length ? "citées comme notions" : undefined };

    // 3. Conformité (0-2) : LCB-FT / KYC + réglementation des changes (pas le seul nom de la BEAC)
    const lcb = RE_LCB.test(cv);
    const changes = RE_CHANGES.test(cv);
    lignes.conformite = { label: "Conformité : changes CEMAC/BEAC et LCB-FT / KYC", max: 2, points: junior ? Math.min(1, (lcb ? 1 : 0) + (changes ? 1 : 0)) : (lcb ? 1 : 0) + (changes ? 1 : 0), trouves: [lcb && "LCB-FT / KYC", changes && "Réglementation des changes"].filter(Boolean) };

    // 4. SWIFT et applications de trade (0-2) : messages de trade = 2, virements / outils seuls = 1
    const swiftTrade = RE_SWIFT_TRADE.test(lignesSansNotions(cv));
    const swiftPoste = RE_SWIFT_OUTILS.test(textePostes) || RE_SWIFT_TRADE.test(textePostes);
    const swiftOutils = RE_SWIFT_OUTILS.test(cv) || RE_SWIFT_TRADE.test(cv);
    lignes.swift = { label: "Outils SWIFT (MT 700, MT 760, MT 103) et applications bancaires", max: 2, points: (swiftTrade || swiftPoste) && !junior ? 2 : swiftOutils ? 1 : 0, detecte: swiftTrade ? "messages de trade (MT 7xx)" : swiftPoste ? "SWIFT / applications bancaires utilisés en poste" : swiftOutils ? "SWIFT / applications bancaires cités" : "non repéré" };

    // 5. Relation clientèle entreprises (0-2)
    const entreprisesPoste = RE_CLIENT_ENTREPRISE.test(textePostes);
    const accompPoste = RE_ACCOMPAGNEMENT.test(textePostes);
    const tousPostes = sansNegations(p.postes.filter((x) => !x.stage).map((x) => x.texte).join("\n"));
    pts = entreprisesPoste && accompPoste ? 2 : entreprisesPoste || RE_CLIENT_ENTREPRISE.test(cv) || RE_ACCOMPAGNEMENT.test(tousPostes) ? 1 : 0;
    lignes.clientele = { label: "Relation clientèle entreprises", max: 2, points: pts, detecte: pts === 2 ? "accompagnement d'entreprises en poste" : pts ? "contact avec la clientèle entreprises" : "non repérée" };

    // 6. Cohérence et progression du parcours (0-2) : années en poste financier, stages exclus
    const stagesFinance = p.postes.some((x) => x.stage && (x.secteur === "banque" || x.secteur === "microfinance"));
    // 2 points : au moins 3 ans en poste ET un parcours tourné vers les opérations internationales
    const parcoursTrade = niveauPratique > 0 || swiftTrade;
    pts = anneesFin >= 3 && parcoursTrade ? 2 : anneesFin >= 1.5 ? 1 : p.anneesTotal >= 1 || stagesFinance ? 1 : 0;
    if (pts < 2 && anneesFin >= 1.5 && p.anneesManagement > 0 && parcoursTrade) pts += 1;
    lignes.parcours = { label: "Cohérence et progression du parcours", max: 2, points: pts, detecte: anneesFin > 0 ? `${fr(anneesFin)} an(s) en poste dans le secteur financier (hors stages)` : "aucun poste financier hors stage" };

    // 7. Qualité du CV et de la lettre (0-1)
    pts = p.realisationsChiffrees >= 1 ? 1 : 0;
    lignes.qualite = { label: "Qualité du CV (résultats chiffrés) et de la lettre", max: 1, points: pts, detecte: pts ? `${p.realisationsChiffrees} résultat(s) chiffré(s)` : "missions décrites sans résultats chiffrés" };

    const noms = p.etablissements.slice(0, 3).map(nomAffiche);
    this._resume = [
      `${fr(p.anneesTotal)} an(s) d'expérience dont ${fr(anneesFin)} en poste dans le secteur financier${noms.length ? ` (${noms.join(", ")})` : ""}`,
    ];
    if (pratique.length) this._resume.push(`pratique : ${pratique.join(", ").toLowerCase()}`);
    else if (cites.length) this._resume.push(`instruments cités sans pratique repérée`);
    if (regles.length) this._resume.push(regles.join(", "));
    if (swiftTrade) this._resume.push("SWIFT MT 7xx");

    // Critères éliminatoires du client : signalés, jamais appliqués automatiquement
    if (anneesFin < 2) bloquants.push(anneesFin > 0 ? `${fr(anneesFin)} an(s) d'expérience en poste dans le secteur financier pour 2 exigés (stages exclus).` : "Aucune expérience en poste dans le secteur bancaire ou financier (stages exclus).");
    if (!cites.length) bloquants.push("Aucune connaissance des instruments documentaires repérée.");
    if (!lcb && !changes) bloquants.push("Aucune exposition à la réglementation des changes ni à la LCB-FT repérée.");
    if (!swiftTrade && !swiftOutils) bloquants.push("Aucune familiarité avec SWIFT ou les applications bancaires repérée.");
    const dip = controleDiplome(offre, tnTout);
    if (dip) bloquants.push(dip);
    const aVerifier = alertesParcours(p, lettre);
    if (p.postes.some((x) => !x.stage && x.secteur === "banque" && RE_METIER_HORS_BANQUE.test(x.texte.split("\n").slice(0, 4).join(" ")))) aVerifier.push("Poste en banque sur un métier non bancaire (informatique) : non compté comme expérience du métier.");
    return { lignes, bloquants, aVerifier };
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

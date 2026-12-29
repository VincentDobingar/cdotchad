// 📁 backend/services/preselection/scoring.js
//
// Présélection automatique : évalue l'adéquation d'une candidature avec la fiche de poste.
//
// Principe (grille RH, total sur 100 points) :
//   - Diplôme ............ 20 pts  (niveau exigé 14 pts + domaine de formation 6 pts)
//   - Expérience ......... 25 pts  (années d'expérience professionnelle vs minimum exigé)
//   - Compétences ........ 30 pts  (compétences, outils et logiciels de la fiche retrouvés)
//   - Missions ........... 10 pts  (attributions du poste déjà exercées)
//   - Langues ............ 10 pts  (langues exigées)
//   - Intitulé du poste ..  5 pts  (proximité du parcours avec l'intitulé)
//
// Un critère que la fiche ne renseigne pas (ex. aucune langue exigée) est neutralisé :
// ses points sont retirés du total et le score est ramené sur 100.
//
// Le résultat est une AIDE au tri : aucune candidature n'est rejetée automatiquement.
// Les critères éliminatoires (diplôme insuffisant, expérience très inférieure au minimum,
// langue obligatoire absente) sont signalés et plafonnent le niveau à « À examiner ».
//
// Module pur (aucun accès base de données ni fichier) : testable isolément.

import crypto from "crypto";

export const VERSION_GRILLE = "2026-12-v2";

export const POIDS = {
  diplome: 20,
  experience: 25,
  competences: 30,
  missions: 10,
  langues: 10,
  intitule: 5,
};

export const NIVEAUX = [
  { code: "tres_bon", label: "Entretien prioritaire", min: 70 },
  { code: "bon", label: "Réserve", min: 55 },
  { code: "a_examiner", label: "À examiner", min: 40 },
  { code: "peu_adapte", label: "Peu adapté", min: 0 },
];
export const NIVEAU_MANUEL = { code: "manuel", label: "À examiner manuellement" };

// ----------------------------------------------------------------------------------------
// Normalisation du texte
// ----------------------------------------------------------------------------------------

import { normaliser } from "./texte.js";
import { analyserParcours } from "./parcours.js";
import { analyserLettre, niveauAnglais, construireSynthese, postesCompacts } from "./commun.js";
export { normaliser };

const MOTS_VIDES = new Set(
  `a au aux avec ce ces cet cette dans de des du elle en et etre il ils je la le les leur leurs
  ma mais me meme mes moi mon ne nos notre nous on ou par pas pour qu que qui sa se ses son sur ta
  te tes toi ton tu un une vos votre vous y d l s c j m n t sans sous entre vers chez dont tout tous
  toute toutes plus moins tres bien bon bonne bonnes bons afin ainsi autre autres cas etc lors selon
  avoir faire fait capacite capable aptitude savoir sens esprit niveau haut haute bonne maitrise
  maitriser connaissance connaissances experience experiences an ans annee annees minimum moins
  equivalent equivalente atout apprecie appreciee souhaite souhaitee souhaitable obligatoire exige
  exigee requis requise indispensable fort forte forts fortes grand grande grands grandes
  the and or of to in for with on at by an as is are be from this that your our
  assurer mettre oeuvre realiser participer contribuer garantir veiller produire developper`
    .split(/\s+/)
    .filter(Boolean)
);

// Racine courte d'un mot : rapproche « finance / financement / financier », « gestion / gestionnaire ».
function racine(mot) {
  let m = mot;
  if (m.length > 4) m = m.replace(/(s|x)$/, "");
  return m.length > 6 ? m.slice(0, 6) : m;
}

// Mots significatifs d'un texte (racines), sigles et termes techniques compris (T24, CRM, KPI…).
export function motsCles(texte) {
  const brut = String(texte || "");
  const resultat = [];
  const vus = new Set();
  const tokens = normaliser(brut).match(/[a-z0-9][a-z0-9+#.&/-]*[a-z0-9+#]|[a-z0-9]/g) || [];
  for (const tok of tokens) {
    for (const t of tok.split(/[/.-]/)) {
      if (!t) continue;
      const aChiffre = /\d/.test(t);
      if (MOTS_VIDES.has(t)) continue;
      if (!aChiffre && t.length < 3) continue;
      if (/^\d+$/.test(t)) continue;
      const r = aChiffre ? t : racine(t);
      if (!vus.has(r)) {
        vus.add(r);
        resultat.push(r);
      }
    }
  }
  return resultat;
}

// Index des racines présentes dans le texte du candidat.
export function indexerTexte(texte) {
  return new Set(motsCles(texte));
}

// ----------------------------------------------------------------------------------------
// Découpage de la fiche de poste en éléments à rechercher
// ----------------------------------------------------------------------------------------

function nettoyerLigne(l) {
  return String(l || "")
    .replace(/^[\s\-•*·▪►✓✔→>]+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Une ligne « Trade Finance : LC, remises, garanties » donne l'élément « Trade Finance »
// avec les variantes « LC », « remises », « garanties ». Une ligne courte à virgules
// (« Word, Excel, PowerPoint ») est éclatée en plusieurs éléments.
export function elementsDepuisTexte(texte) {
  const elements = [];
  const lignes = String(texte || "").split(/\r?\n|;/).map(nettoyerLigne).filter(Boolean);
  for (const ligne of lignes) {
    // Ligne-titre de rubrique (« Analyse & Reporting : » sans contenu après les deux-points)
    if (/:\s*$/.test(ligne)) continue;
    const [tete, ...reste] = ligne.split(/\s:\s|:\s/);
    const queue = reste.join(" : ");
    if (queue) {
      const variantes = queue.split(/,|\bet\b|\bou\b/).map(nettoyerLigne).filter((v) => motsCles(v).length);
      if (motsCles(tete).length) elements.push({ libelle: ligne, termes: [tete, ...variantes] });
      continue;
    }
    const parties = ligne.split(",").map(nettoyerLigne).filter(Boolean);
    const courtes = parties.length > 1 && parties.every((p) => p.split(" ").length <= 4);
    if (courtes) {
      for (const p of parties) if (motsCles(p).length) elements.push({ libelle: p, termes: [p] });
    } else if (motsCles(ligne).length) {
      elements.push({ libelle: ligne, termes: [ligne] });
    }
  }
  return elements;
}

// Lignes de la description placées sous une rubrique « Compétences … : »
export function competencesDepuisDescription(description) {
  const lignes = String(description || "").split(/\r?\n/);
  const retenues = [];
  let dansRubrique = false;
  for (const brute of lignes) {
    const l = nettoyerLigne(brute);
    if (!l) {
      if (dansRubrique && retenues.length) dansRubrique = false;
      continue;
    }
    if (/:\s*$/.test(l)) {
      dansRubrique = /competenc|outil|logiciel|savoir/i.test(normaliser(l));
      continue;
    }
    if (dansRubrique) retenues.push(l);
  }
  return retenues.join("\n");
}

// Un élément est trouvé si l'une de ses variantes est suffisamment présente dans le texte.
function elementTrouve(element, index, seuil) {
  for (const terme of element.termes) {
    const mots = motsCles(terme);
    if (!mots.length) continue;
    const presents = mots.filter((m) => index.has(m)).length;
    const requis = mots.length === 1 ? 1 : Math.max(1, Math.ceil(mots.length * seuil));
    if (presents >= requis) return true;
  }
  return false;
}

// ----------------------------------------------------------------------------------------
// Diplôme
// ----------------------------------------------------------------------------------------

const LIBELLE_NIVEAU = { 2: "Bac+2", 3: "Bac+3", 4: "Bac+4", 5: "Bac+5", 8: "Doctorat" };

const MOTIFS_NIVEAU = [
  [8, /\b(doctorat|docteur en|ph\.?\s?d|doctorate)\b/],
  [5, /\b(bac\s*\+\s*5|master\s*(2|ii)|mba|dess|dea|msc|m\.sc|mastere|magistere|diplome d'ingenieur|ingenieur (d'etat|en|de conception|financier|commercial|informaticien|statisticien)|grande ecole|dscg|dec\b|expert[- ]comptable)\b/],
  [5, /(?<!scrum )\bmasters?\b(?!\s*(1|i)\b)(?!\s*class)/],
  [4, /\b(bac\s*\+\s*4|maitrise|master\s*(1|i)\b|dcg)\b/],
  [3, /\b(bac\s*\+\s*3|licence|license|bachelor|bachelier)\b/],
  [2, /\b(bac\s*\+\s*2|bts|dut|deug|dts|hnd|brevet de technicien superieur)\b/],
];

export function niveauExige(...textes) {
  const t = normaliser(textes.filter(Boolean).join(" "));
  if (!t.trim()) return null;
  const m = t.match(/bac\s*\+\s*(\d)/);
  if (m) return Number(m[1]);
  if (/doctorat|ph\.?\s?d/.test(t)) return 8;
  if (/\bmaster|\bmba\b|ingenieur|bac\s*\+\s*5/.test(t)) return 5;
  if (/maitrise/.test(t)) return 4;
  if (/licence|bachelor/.test(t)) return 3;
  if (/\bbts\b|\bdut\b|\bdeug\b/.test(t)) return 2;
  return null;
}

export function niveauCandidat(texteNormalise) {
  for (const [niveau, motif] of MOTIFS_NIVEAU) {
    if (motif.test(texteNormalise)) return niveau;
  }
  return null;
}

// Domaines de formation demandés (« Banque, Finance, Gestion ou équivalent » → 3 domaines)
export function domainesExiges(...textes) {
  const t = textes
    .filter(Boolean)
    .join(", ")
    .replace(/bac\s*\+\s*\d(\s*[/à-]\s*\d)?/gi, " ")
    .replace(/\b(en|ou|et|de|du|des|domaine|domaines|connexe|connexes|similaire|similaires|equivalent|équivalent|diplôme|diplome|master|licence|maîtrise|maitrise|doctorat|bachelor|niveau|minimum|formation|supérieure|superieure|universitaire)\b/gi, " ");
  const parties = t.split(/[,;/\n]|\s{2,}/).map((p) => p.trim()).filter((p) => motsCles(p).length);
  const vus = new Set();
  return parties.filter((p) => {
    const k = motsCles(p).join(" ");
    if (vus.has(k)) return false;
    vus.add(k);
    return true;
  });
}

// ----------------------------------------------------------------------------------------
// Expérience
// ----------------------------------------------------------------------------------------

export function experienceExigee(texte) {
  const t = normaliser(texte);
  if (!t.trim()) return null;
  let m = t.match(/(\d{1,2})\s*(?:a|-|\/)\s*(\d{1,2})\s*(?:ans|annees|years)/);
  if (m) return Number(m[1]);
  m = t.match(/(?:minimum|au moins|plus de)\s*(?:de\s*)?(\d{1,2})\s*(?:ans|annees|years)/);
  if (m) return Number(m[1]);
  m = t.match(/(\d{1,2})\s*\+?\s*(?:ans|annees|years)/);
  if (m) return Number(m[1]);
  return null;
}

const MOIS = {
  jan: 1, janv: 1, janvier: 1, january: 1, fev: 2, fevr: 2, fevrier: 2, feb: 2, february: 2, mar: 3, mars: 3, march: 3,
  avr: 4, avril: 4, apr: 4, april: 4, mai: 5, may: 5, juin: 6, jun: 6, june: 6, juil: 7, juillet: 7, jul: 7, july: 7,
  aou: 8, aout: 8, aug: 8, august: 8, sep: 9, sept: 9, septembre: 9, september: 9, oct: 10, octobre: 10, october: 10,
  nov: 11, novembre: 11, november: 11, dec: 12, decembre: 12, december: 12,
};
const MOTIF_MOIS = "(?:janv(?:ier)?|jan(?:uary)?|fevr(?:ier)?|fev|feb(?:ruary)?|mars|mar(?:ch)?|avr(?:il)?|apr(?:il)?|mai|may|juin|june?|juil(?:let)?|july?|aout|aou|aug(?:ust)?|sept(?:embre|ember)?|sep|oct(?:obre|ober)?|nov(?:embre|ember)?|dec(?:embre|ember)?)\\.?";
const MOTIF_DATE = `(?:(${MOTIF_MOIS})\\s+|(\\d{1,2})\\s*[/.-]\\s*)?((?:19|20)\\d{2})`;
const MOTIF_FIN = `(?:${MOTIF_DATE}|(a ce jour|aujourd'hui|ce jour|present|actuellement|actuel|maintenant|now|en cours|current|date|nos jours))`;
const RE_PERIODE = new RegExp(`${MOTIF_DATE}\\s*(?:-|a|au|to|until|jusqu'a|jusqu'en)\\s*${MOTIF_FIN}`, "g");

function enMois(nomMois, numMois, annee) {
  let mois = 1;
  if (nomMois) mois = MOIS[nomMois.replace(".", "")] || MOIS[nomMois.slice(0, 4)] || MOIS[nomMois.slice(0, 3)] || 1;
  else if (numMois) mois = Math.min(12, Math.max(1, Number(numMois)));
  return Number(annee) * 12 + (mois - 1);
}

const TITRES_EXPERIENCE = /^(experiences?( professionnelles?)?|parcours professionnel|historique professionnel|emplois? occupes?|work experience|professional experience|employment( history)?|experience)\b/;
const TITRES_AUTRES = /^(formations?|education|etudes|diplomes?|cursus|parcours academique|competences|skills|langues|languages|centres? d'interets?|loisirs|references|certifications?|informations? personnelles|profil|objectif|projets?|publications|stages? de formation)\b/;
const MOTS_FORMATION = /\b(licence|master|bac\b|baccalaureat|universite|university|ecole|institut|lycee|diplome|bts|dut|doctorat|etudiant|formation)\b/;

// Années d'expérience déclarées ou calculées à partir des périodes d'emploi du CV.
export function experienceCandidat(texte, aujourdHui = new Date()) {
  const t = normaliser(texte);
  const maintenant = aujourdHui.getFullYear() * 12 + aujourdHui.getMonth();

  // 1) Durée déclarée (« 7 ans d'expérience », « 10 years of experience »)
  let declaree = null;
  const reDecl = /(\d{1,2})\s*\+?\s*(?:ans|annees|years)\s*(?:d'|de |of )\s*(?:solide |riche |forte )?(?:experience|pratique)/g;
  let m;
  while ((m = reDecl.exec(t))) {
    const n = Number(m[1]);
    if (n <= 45) declaree = Math.max(declaree ?? 0, n);
  }

  // 2) Périodes d'emploi : on privilégie la rubrique « Expérience » du CV si on la repère.
  const lignes = t.split(/\r?\n/);
  let rubrique = null;
  const lignesExperience = [];
  const lignesHorsFormation = [];
  for (const brute of lignes) {
    const l = brute.trim().replace(/[:\s]+$/, "");
    if (l && l.length <= 45) {
      if (TITRES_EXPERIENCE.test(l)) {
        rubrique = "experience";
        continue;
      }
      if (TITRES_AUTRES.test(l)) {
        rubrique = "autre";
        continue;
      }
    }
    if (rubrique === "experience") lignesExperience.push(brute);
    if (!MOTS_FORMATION.test(brute)) lignesHorsFormation.push(brute);
  }
  const source = lignesExperience.length ? lignesExperience.join("\n") : lignesHorsFormation.join("\n");

  const periodes = [];
  RE_PERIODE.lastIndex = 0;
  while ((m = RE_PERIODE.exec(source))) {
    const debut = enMois(m[1], m[2], m[3]);
    const fin = m[7] ? maintenant : enMois(m[4], m[5], m[6]);
    if (fin >= debut && fin <= maintenant + 1 && fin - debut <= 45 * 12 && debut >= 1970 * 12) {
      periodes.push([debut, fin]);
    }
  }
  periodes.sort((a, b) => a[0] - b[0]);
  let totalMois = 0;
  let courant = null;
  for (const [d, f] of periodes) {
    if (!courant || d > courant[1]) {
      if (courant) totalMois += courant[1] - courant[0];
      courant = [d, f];
    } else courant[1] = Math.max(courant[1], f);
  }
  if (courant) totalMois += courant[1] - courant[0];
  const calculee = periodes.length ? Math.round((totalMois / 12) * 10) / 10 : null;

  const annees = Math.max(declaree ?? 0, calculee ?? 0);
  return {
    annees: declaree === null && calculee === null ? null : annees,
    declaree,
    calculee,
    nbPeriodes: periodes.length,
    rubriqueTrouvee: lignesExperience.length > 0,
  };
}

// ----------------------------------------------------------------------------------------
// Langues
// ----------------------------------------------------------------------------------------

const LANGUES = {
  francais: { label: "Français", motifs: /\b(francais|french)\b/ },
  anglais: { label: "Anglais", motifs: /\b(anglais|english|toeic|toefl|ielts|bilingue)\b/ },
  arabe: { label: "Arabe", motifs: /\b(arabe|arabic)\b/ },
  espagnol: { label: "Espagnol", motifs: /\b(espagnol|spanish)\b/ },
  allemand: { label: "Allemand", motifs: /\b(allemand|german)\b/ },
  portugais: { label: "Portugais", motifs: /\b(portugais|portuguese)\b/ },
  chinois: { label: "Chinois", motifs: /\b(chinois|mandarin|chinese)\b/ },
  italien: { label: "Italien", motifs: /\b(italien|italian)\b/ },
  sango: { label: "Sango", motifs: /\bsango\b/ },
  haoussa: { label: "Haoussa", motifs: /\b(haoussa|hausa)\b/ },
};

export function languesExigees(...textes) {
  const t = normaliser(textes.filter(Boolean).join("\n"));
  const res = [];
  for (const [code, { label, motifs }] of Object.entries(LANGUES)) {
    if (code === "anglais" && !/\b(anglais|english)\b/.test(t)) continue;
    const m = motifs.exec(t);
    if (!m) continue;
    // Contexte autour de la mention pour savoir si la langue est obligatoire ou un atout
    const contexte = t.slice(Math.max(0, m.index - 60), m.index + 90);
    const atout = /\b(atout|apprecie|souhait|plus|avantage|serait un)\b/.test(contexte) &&
      !/\b(obligatoire|exige|indispensable|requis|imperati)/.test(contexte);
    res.push({ code, label, obligatoire: !atout });
  }
  return res;
}

// Renvoie 1 (langue pratiquée), 0.5 (niveau déclaré faible) ou 0 (non mentionnée).
const NIVEAU_FAIBLE = /\b(notions?|debutant|basique|elementaire|scolaire|a1|a2|faible|en cours d'apprentissage|beginner|basic)\b/;
function langueMaitrisee(code, texteNormalise) {
  const motifs = new RegExp(LANGUES[code].motifs.source, "g");
  let m;
  let trouvee = false;
  while ((m = motifs.exec(texteNormalise))) {
    trouvee = true;
    // Niveau précisé juste après le nom de la langue, avant la langue suivante
    const apres = texteNormalise.slice(m.index, m.index + 45).split(/[,;\n|•/]/)[0];
    if (!NIVEAU_FAIBLE.test(apres)) return 1;
  }
  if (trouvee) return 0.5;
  if (code === "francais") {
    // CV rédigé en français : la langue est de fait pratiquée
    const frequents = (texteNormalise.match(/\b(les|des|et|pour|dans|avec|une)\b/g) || []).length;
    return frequents >= 15 ? 1 : 0;
  }
  return 0;
}

// ----------------------------------------------------------------------------------------
// Fiche de poste → critères
// ----------------------------------------------------------------------------------------

export function criteresDepuisOffre(offre = {}) {
  const competencesTexte = [offre.competences, offre.logiciels, competencesDepuisDescription(offre.description)]
    .filter(Boolean)
    .join("\n");
  const criteres = {
    titre: offre.titre || "",
    niveauDiplome: niveauExige(offre.diplome, offre.formation),
    domaines: domainesExiges(offre.diplome, offre.formation),
    experienceMin: experienceExigee(offre.experience),
    competences: elementsDepuisTexte(competencesTexte),
    certifications: elementsDepuisTexte(offre.certifications),
    missions: elementsDepuisTexte(offre.attributions),
    langues: languesExigees(offre.langue, offre.experience, offre.competences, offre.formation),
  };
  return criteres;
}

export function empreinteCriteres(offre = {}) {
  const champs = ["titre", "diplome", "formation", "experience", "competences", "logiciels", "certifications", "attributions", "langue", "description"];
  const brut = VERSION_GRILLE + "|" + champs.map((c) => offre[c] || "").join("|");
  return crypto.createHash("sha1").update(brut).digest("hex");
}

// ----------------------------------------------------------------------------------------
// Évaluation
// ----------------------------------------------------------------------------------------

const arrondi = (n) => Math.round(n * 10) / 10;

/**
 * @param {object} offre   ligne de la table offres
 * @param {object} dossier { texteCv, texteLettre, texteComplementaire, cvLisible }
 * @returns {{score:number, niveau:string, niveau_label:string, details:object}}
 */
export function evaluerCandidature(offre, dossier, { aujourdHui = new Date() } = {}) {
  const criteres = criteresDepuisOffre(offre);
  const texteCv = dossier.texteCv || "";
  const texteComplet = [texteCv, dossier.texteLettre, dossier.texteComplementaire].filter(Boolean).join("\n");
  const tn = normaliser(texteComplet);
  // Compétences, missions, domaine et intitulé sont cherchés dans le CV (et le message du
  // candidat), pas dans la lettre : une lettre qui recopie l'offre ne gonfle plus le score.
  const texteCvSeul = [texteCv, dossier.texteComplementaire].filter(Boolean).join("\n");
  const index = indexerTexte(texteCvSeul || texteComplet);
  const parcours = analyserParcours(texteCv, aujourdHui);
  const lettre = analyserLettre(dossier.texteLettre, offre);
  const anglais = niveauAnglais(tn);

  const lignes = {};
  const alertes = [];
  const eliminatoires = [];

  // Diplôme
  const niveauDetecte = niveauCandidat(tn);
  const domainesTrouves = criteres.domaines.filter((d) => elementTrouve({ termes: [d] }, index, 1));
  if (criteres.niveauDiplome !== null || criteres.domaines.length) {
    let ptsNiveau = 0;
    let ptsDomaine = 0;
    const maxNiveau = criteres.niveauDiplome !== null ? 14 : 0;
    const maxDomaine = criteres.domaines.length ? (criteres.niveauDiplome !== null ? 6 : 20) : 0;
    if (criteres.niveauDiplome !== null) {
      if (niveauDetecte === null) alertes.push("Niveau de diplôme non identifié dans le dossier.");
      else if (niveauDetecte >= criteres.niveauDiplome) ptsNiveau = maxNiveau;
      else if (niveauDetecte === criteres.niveauDiplome - 1) {
        ptsNiveau = maxNiveau * 0.5;
        alertes.push(`Diplôme détecté (${LIBELLE_NIVEAU[niveauDetecte] || "Bac+" + niveauDetecte}) un niveau en dessous de l'exigence.`);
      } else {
        eliminatoires.push(`Diplôme insuffisant : ${LIBELLE_NIVEAU[niveauDetecte] || "Bac+" + niveauDetecte} détecté pour ${LIBELLE_NIVEAU[criteres.niveauDiplome] || "Bac+" + criteres.niveauDiplome} exigé.`);
      }
    }
    if (criteres.domaines.length) {
      ptsDomaine = domainesTrouves.length ? maxDomaine * (0.6 + (0.4 * domainesTrouves.length) / criteres.domaines.length) : 0;
      if (!domainesTrouves.length) alertes.push("Domaine de formation demandé non retrouvé dans le dossier.");
    }
    lignes.diplome = {
      label: "Diplôme",
      max: POIDS.diplome,
      points: arrondi(ptsNiveau + ptsDomaine),
      exige: criteres.niveauDiplome !== null ? LIBELLE_NIVEAU[criteres.niveauDiplome] || `Bac+${criteres.niveauDiplome}` : null,
      detecte: niveauDetecte !== null ? LIBELLE_NIVEAU[niveauDetecte] || `Bac+${niveauDetecte}` : null,
      domaines_exiges: criteres.domaines,
      domaines_trouves: domainesTrouves,
    };
  }

  // Compétences, missions, intitulé
  const evaluerListe = (cle, label, elements, seuil) => {
    if (!elements.length) return;
    const trouves = [];
    const manquants = [];
    for (const e of elements) (elementTrouve(e, index, seuil) ? trouves : manquants).push(e.libelle);
    lignes[cle] = {
      label,
      max: POIDS[cle],
      points: arrondi((POIDS[cle] * trouves.length) / elements.length),
      trouves,
      manquants,
    };
  };
  evaluerListe("competences", "Compétences et outils", criteres.competences, 0.5);
  evaluerListe("missions", "Missions du poste", criteres.missions, 0.4);

  const motsTitre = motsCles(criteres.titre).filter((m) => !/^\d+$/.test(m));
  if (motsTitre.length) {
    const presents = motsTitre.filter((m) => index.has(m));
    lignes.intitule = {
      label: "Intitulé du poste",
      max: POIDS.intitule,
      points: arrondi((POIDS.intitule * presents.length) / motsTitre.length),
    };
  }

  // Pertinence du parcours (0 à 1) à partir des compétences et missions retrouvées
  const ratios = ["competences", "missions"].filter((k) => lignes[k]).map((k) => lignes[k].points / lignes[k].max);
  const pertinence = ratios.length ? Math.min(1, ratios.reduce((a, b) => a + b, 0) / ratios.length / 0.6) : 1;

  // Expérience
  const exp = experienceCandidat(texteCv || texteComplet, aujourdHui);
  if (parcours.nbPostes) {
    exp.calculee = parcours.anneesTotal;
    exp.nbPeriodes = parcours.nbPostes;
    exp.annees = Math.max(exp.declaree ?? 0, parcours.anneesTotal);
  }
  if (criteres.experienceMin !== null) {
    let pts = 0;
    if (exp.annees === null) {
      alertes.push("Durée d'expérience non déterminée : à vérifier dans le CV.");
    } else {
      const ratio = criteres.experienceMin > 0 ? Math.min(1, exp.annees / criteres.experienceMin) : 1;
      // Des années hors du métier comptent moitié : la pertinence est mesurée par les
      // compétences et missions du poste retrouvées dans le parcours (60 % suffit).
      pts = POIDS.experience * ratio * (0.5 + 0.5 * pertinence);
      if (criteres.experienceMin > 0 && exp.annees < criteres.experienceMin * 0.5) {
        eliminatoires.push(`Expérience estimée à ${exp.annees} an(s) pour ${criteres.experienceMin} an(s) minimum exigé(s).`);
      } else if (exp.annees < criteres.experienceMin) {
        alertes.push(`Expérience estimée (${exp.annees} an(s)) inférieure au minimum de ${criteres.experienceMin} an(s).`);
      }
    }
    lignes.experience = {
      label: "Expérience",
      max: POIDS.experience,
      points: arrondi(pts),
      exige: `${criteres.experienceMin} an(s) minimum`,
      detecte: exp.annees !== null ? `${exp.annees} an(s)` : null,
      annees: exp.annees,
      pertinence: Math.round(pertinence * 100),
      methode: exp.declaree !== null && exp.declaree >= (exp.calculee ?? 0) ? "déclarée dans le dossier" : exp.calculee !== null ? `calculée sur ${exp.nbPeriodes} période(s) d'emploi` : null,
    };
  }

  // Langues
  if (criteres.langues.length) {
    const maitrisees = [];
    const absentes = [];
    let poidsOk = 0;
    for (const l of criteres.langues) {
      const niveauLangue = langueMaitrisee(l.code, tn);
      const poids = l.obligatoire ? 2 : 1;
      poidsOk += poids * niveauLangue;
      if (niveauLangue === 1) maitrisees.push(l);
      else if (niveauLangue === 0.5) {
        maitrisees.push({ ...l, label: `${l.label} (niveau faible)` });
        if (l.obligatoire) alertes.push(`${l.label} : niveau déclaré faible alors que la langue est exigée.`);
      } else absentes.push(l);
    }
    const poidsTotal = criteres.langues.reduce((s, l) => s + (l.obligatoire ? 2 : 1), 0);
    for (const l of absentes) {
      if (l.obligatoire) eliminatoires.push(`Langue obligatoire non mentionnée : ${l.label}.`);
    }
    lignes.langues = {
      label: "Langues",
      max: POIDS.langues,
      points: arrondi((POIDS.langues * poidsOk) / poidsTotal),
      trouves: maitrisees.map((l) => l.label),
      manquants: absentes.map((l) => l.label + (l.obligatoire ? " (obligatoire)" : "")),
    };
  }

  // Certifications : bonus informatif (pas de points, mais signalé au recruteur)
  const certifsTrouvees = criteres.certifications.filter((e) => elementTrouve(e, index, 0.6)).map((e) => e.libelle);

  const maxTotal = Object.values(lignes).reduce((s, l) => s + l.max, 0);
  const brut = Object.values(lignes).reduce((s, l) => s + l.points, 0);
  let score = maxTotal > 0 ? Math.round((brut / maxTotal) * 100) : 0;
  score = Math.max(0, Math.min(100, score));

  let niveau = NIVEAUX.find((n) => score >= n.min);
  if (eliminatoires.length && (niveau.code === "tres_bon" || niveau.code === "bon")) {
    niveau = NIVEAUX.find((n) => n.code === "a_examiner");
  }
  const cvLisible = dossier.cvLisible !== false && normaliser(texteCv).replace(/\s/g, "").length >= 120;
  if (lettre.lisible && lettre.recopie >= 25) alertes.push(`Lettre reprenant le texte de l'offre (${lettre.recopie} % de passages identiques).`);
  if (!cvLisible) {
    alertes.unshift("CV illisible automatiquement (document scanné, protégé ou format non pris en charge) : à lire manuellement.");
    // Sans texte exploitable, on ne peut rien conclure : pas de critère éliminatoire.
    eliminatoires.length = 0;
    niveau = NIVEAU_MANUEL;
  }

  return {
    score,
    niveau: niveau.code,
    niveau_label: niveau.label,
    details: {
      version: VERSION_GRILLE,
      criteres: lignes,
      eliminatoires,
      alertes,
      certifications_trouvees: certifsTrouvees,
      synthese: cvLisible ? construireSynthese(parcours, { anglais: criteres.langues.some((l) => l.code === "anglais") ? anglais : null, lettre }) : "CV non lisible automatiquement.",
      parcours: { ...Object.fromEntries(Object.entries(parcours).filter(([k]) => k !== "postes")), postes: postesCompacts(parcours) },
      lettre,
      cv_lisible: cvLisible,
      longueur_texte: texteComplet.length,
    },
  };
}

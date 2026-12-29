// 📁 backend/services/preselection/excel.js
//
// Classeur Excel de la présélection d'une offre, à transmettre au partenaire :
//   - feuille « Présélection » : candidats classés par score, coordonnées, appréciation,
//     points forts / points d'attention, statut, convocation, liens vers les pièces ;
//   - feuille « Méthode » : grille d'évaluation utilisée.

import { POIDS } from "./scoring.js";

const LIBELLES_STATUT = {
  recue: "Reçue",
  en_cours: "En cours d'examen",
  entretien: "Convoqué(e) en entretien",
  acceptee: "Retenue",
  refusee: "Non retenue",
};

const COULEURS_NIVEAU = {
  tres_bon: "FFD1FAE5",
  bon: "FFE0F2FE",
  a_examiner: "FFFEF3C7",
  peu_adapte: "FFFEE2E2",
  manuel: "FFF3F4F6",
};

function dateFr(valeur) {
  if (!valeur) return "";
  const d = new Date(valeur);
  if (Number.isNaN(d.getTime())) return String(valeur);
  return d.toLocaleDateString("fr-FR", { timeZone: "Africa/Ndjamena" });
}

function pointsForts(details) {
  if (details?.synthese) return details.synthese;
  const c = details?.criteres || {};
  const forts = [];
  if (c.diplome?.detecte) forts.push(`Diplôme : ${c.diplome.detecte}`);
  if (c.experience?.detecte) forts.push(`Expérience : ${c.experience.detecte}`);
  if (c.competences) forts.push(`Compétences : ${c.competences.trouves.length}/${c.competences.trouves.length + c.competences.manquants.length}`);
  if (c.langues?.trouves?.length) forts.push(`Langues : ${c.langues.trouves.join(", ")}`);
  if (details?.certifications_trouvees?.length) forts.push(`Certifications : ${details.certifications_trouvees.join(", ")}`);
  return forts.join(" · ");
}

function pointsAttention(details) {
  return [...(details?.eliminatoires || []), ...(details?.alertes || [])].join("\n");
}

/**
 * @param {{offre:object, candidats:Array, baseUrl:string}} p
 *   candidats : lignes déjà triées (id, nom, email, telephone, statut, date_candidature,
 *   cv_path, lettre_path, diplome_path, score, niveau_label, niveau, details, derniere_convocation)
 * @returns {Promise<Buffer>}
 */
export async function construireClasseur({ offre, candidats, baseUrl }) {
  const ExcelJS = (await import("exceljs")).default;
  const classeur = new ExcelJS.Workbook();
  classeur.creator = "CDO Consulting Tchad";
  classeur.created = new Date();

  const f = classeur.addWorksheet("Présélection", {
    views: [{ state: "frozen", ySplit: 6 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });

  const colonnes = [
    { titre: "Rang", largeur: 6 },
    { titre: "Nom et prénom", largeur: 26 },
    { titre: "E-mail", largeur: 30 },
    { titre: "Téléphone", largeur: 16 },
    { titre: "Note", largeur: 10 },
    { titre: "Appréciation", largeur: 22 },
    { titre: "Synthèse du parcours", largeur: 55 },
    { titre: "Points à vérifier", largeur: 50 },
    { titre: "Statut", largeur: 22 },
    { titre: "Convocation", largeur: 22 },
    { titre: "Candidature reçue le", largeur: 14 },
    { titre: "CV", largeur: 10 },
    { titre: "Lettre", largeur: 10 },
    { titre: "Diplôme", largeur: 10 },
  ];
  colonnes.forEach((c, i) => (f.getColumn(i + 1).width = c.largeur));

  f.mergeCells(1, 1, 1, colonnes.length);
  f.getCell(1, 1).value = `Présélection des candidatures – ${offre.titre}`;
  f.getCell(1, 1).font = { bold: true, size: 14, color: { argb: "FF991B1B" } };
  f.mergeCells(2, 1, 2, colonnes.length);
  f.getCell(2, 1).value = [
    offre.employeur ? `Employeur : ${offre.employeur}` : null,
    offre.lieu ? `Lieu : ${offre.lieu}` : null,
    offre.date_limite ? `Date limite : ${dateFr(offre.date_limite)}` : null,
    `Candidats listés : ${candidats.length}`,
  ]
    .filter(Boolean)
    .join("   ·   ");
  f.mergeCells(3, 1, 3, colonnes.length);
  f.getCell(3, 1).value = `Document établi par CDO Consulting Tchad le ${dateFr(new Date())}. Classement automatique indicatif, établi d'après la fiche de poste : il ne remplace pas l'appréciation du recruteur.`;
  f.getCell(3, 1).font = { italic: true, size: 9, color: { argb: "FF6B7280" } };

  const entete = f.getRow(6);
  colonnes.forEach((c, i) => {
    const cell = entete.getCell(i + 1);
    cell.value = c.titre;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2937" } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  entete.height = 30;

  const lien = (chemin, texte) =>
    chemin ? { text: texte, hyperlink: `${baseUrl}/backend/${String(chemin).replace(/^\/+/, "")}` } : "";

  candidats.forEach((c, i) => {
    const conv = c.derniere_convocation;
    const ligne = f.addRow([
      i + 1,
      c.nom,
      c.email,
      c.telephone,
      c.details?.bareme ? `${c.details.bareme.note} / ${c.details.bareme.max}` : c.score ?? "",
      (c.niveau_label || "") + (c.propose_relatif ? " — proposé (meilleurs dossiers)" : ""),
      pointsForts(c.details),
      pointsAttention(c.details),
      LIBELLES_STATUT[c.statut] || c.statut || "",
      conv ? `${dateFr(conv.date_entretien)} à ${conv.heure_entretien}` : "",
      dateFr(c.date_candidature),
      lien(c.cv_path, "CV"),
      lien(c.lettre_path, "Lettre"),
      lien(c.diplome_path, "Diplôme"),
    ]);
    ligne.alignment = { vertical: "top", wrapText: true };
    ligne.getCell(5).alignment = { vertical: "top", horizontal: "center" };
    ligne.getCell(5).font = { bold: true };
    const couleur = COULEURS_NIVEAU[c.niveau];
    if (couleur) ligne.getCell(6).fill = { type: "pattern", pattern: "solid", fgColor: { argb: couleur } };
    for (const col of [12, 13, 14]) {
      if (ligne.getCell(col).value) ligne.getCell(col).font = { color: { argb: "FF1D4ED8" }, underline: true };
    }
    ligne.eachCell((cell) => {
      cell.border = { bottom: { style: "thin", color: { argb: "FFE5E7EB" } } };
    });
  });
  f.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6, column: colonnes.length } };

  // Feuille « Méthode »
  const m = classeur.addWorksheet("Méthode");
  const avecBareme = candidats.find((c) => c.details?.bareme);
  if (avecBareme) {
    m.getColumn(1).width = 46;
    m.getColumn(2).width = 12;
    m.getColumn(3).width = 80;
    m.addRow([avecBareme.details.grille || "Grille du client"]).font = { bold: true, size: 13 };
    m.addRow([]);
    m.addRow(["Critère", "Points", ""]).font = { bold: true };
    for (const l of Object.values(avecBareme.details.criteres || {})) m.addRow([l.label, `0 – ${l.max}`, ""]);
    m.addRow(["Total", `/ ${avecBareme.details.bareme.max}`, ""]).font = { bold: true };
    m.addRow([]);
    m.addRow(["Appréciation", "Note", ""]).font = { bold: true };
    m.addRow(["Entretien prioritaire", "11 à 14", ""]);
    m.addRow(["Réserve", "9 à 10", ""]);
    m.addRow(["À examiner", "7 à 8", "Dossiers proches du seuil, laissés à l'appréciation du recruteur."]);
    m.addRow(["Peu adapté", "moins de 7", ""]);
    m.addRow(["À examiner manuellement", "—", "CV non lisible automatiquement (document scanné ou protégé)."]);
    m.addRow([]);
    m.addRow(["", "", "Les critères éliminatoires du client sont présentés comme « points à vérifier » : aucune candidature n'est écartée automatiquement. Si moins de 3 candidats atteignent « Entretien prioritaire », les meilleurs dossiers suivants sont proposés."]).alignment = { wrapText: true };
    return Buffer.from(await classeur.xlsx.writeBuffer());
  }
  m.getColumn(1).width = 28;
  m.getColumn(2).width = 12;
  m.getColumn(3).width = 90;
  m.addRow(["Grille d'évaluation de la présélection"]).font = { bold: true, size: 13 };
  m.addRow([]);
  m.addRow(["Critère", "Points", "Ce qui est vérifié dans le dossier"]).font = { bold: true };
  const explications = {
    diplome: "Niveau de diplôme exigé par la fiche de poste et domaine de formation demandé.",
    experience: "Années d'expérience professionnelle (déclarées ou calculées à partir des périodes d'emploi du CV), pondérées par la pertinence du parcours pour le poste.",
    competences: "Compétences, outils et logiciels de la fiche de poste retrouvés dans le CV (la lettre est évaluée à part).",
    missions: "Missions et attributions du poste déjà exercées par le candidat.",
    langues: "Langues exigées (une langue obligatoire non mentionnée est un point d'attention).",
    intitule: "Proximité du parcours avec l'intitulé du poste.",
  };
  const noms = { diplome: "Diplôme", experience: "Expérience", competences: "Compétences et outils", missions: "Missions du poste", langues: "Langues", intitule: "Intitulé du poste" };
  for (const [cle, pts] of Object.entries(POIDS)) m.addRow([noms[cle], pts, explications[cle]]).alignment = { wrapText: true, vertical: "top" };
  m.addRow([]);
  m.addRow(["Appréciation", "Score", ""]).font = { bold: true };
  m.addRow(["Entretien prioritaire", "70 et plus", ""]);
  m.addRow(["Réserve", "55 à 69", ""]);
  m.addRow(["À examiner", "40 à 54", "Ou profil présentant un point bloquant (diplôme, expérience, langue)."]);
  m.addRow(["Peu adapté", "moins de 40", ""]);
  m.addRow(["À examiner manuellement", "—", "CV non lisible automatiquement (document scanné ou protégé)."]);
  m.addRow([]);
  m.addRow(["", "", "Un critère non renseigné dans la fiche de poste est neutralisé et le score est ramené sur 100. Aucune candidature n'est écartée automatiquement."]).alignment = { wrapText: true };

  return Buffer.from(await classeur.xlsx.writeBuffer());
}

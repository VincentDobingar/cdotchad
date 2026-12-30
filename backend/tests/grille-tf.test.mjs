// Grille Trade Finance (grille du client, Annexe C) : cas fictifs représentatifs des écarts constatés.
import assert from "assert";
const B = "../services/preselection/";
const { evaluerAvecGrille, grillePourOffre } = await import(B + "grilles.js");
const offre = { id: 27, titre: "Chargé de Trade Finance", employeur: "Ecobank Tchad", diplome: "Bac+3" };
const g = grillePourOffre(offre);
assert.equal(g.id, "trade-finance-client");
const ev = (cv, lettre = "") => evaluerAvecGrille(g, offre, { texteCv: cv, texteLettre: lettre }, { aujourdHui: new Date("2026-12-20") }).details;
const pts = (d) => Object.fromEntries(Object.entries(d.criteres).map(([k, v]) => [k, v.points]));

// 1. Technicien pointu, carrière courte (cas « Bilal ») : ne doit plus être pénalisé par la durée
let d = ev(`EXPÉRIENCE PROFESSIONNELLE
Chargé des opérations Trade Finance — Société Générale Sénégal
Novembre 2024 – Décembre 2026
Traitement des crédits documentaires import/export (ouverture, notification, réalisation) et des remises documentaires.
Émission et suivi des garanties bancaires et stand-by. Application des règles UCP 600 et URDG 758.
Émission des messages SWIFT MT700, MT760, MT103. Contrôles KYC / LCB-FT et réglementation des changes.
Accompagnement de la clientèle entreprises importatrices dans la constitution des dossiers.
Résultats : +25 % de productivité, délai de traitement réduit de 2 jours.`);
assert.ok(d.bareme.note >= 11, `technicien : ${d.bareme.note} ${JSON.stringify(pts(d))}`);

// 2. Informaticien à la BEAC (cas « Tarde ») : la banque n'est pas une expérience du métier
d = ev(`EXPÉRIENCE PROFESSIONNELLE
10/2019 - à ce jour BEAC Moundou
Informaticien IT, administrateur systèmes et réseaux
Support informatique des agences, maintenance du parc et des serveurs.`);
assert.ok(d.bareme.note <= 3, `informaticien : ${d.bareme.note} ${JSON.stringify(pts(d))}`);
assert.equal(pts(d).instruments, 0);
assert.ok(d.alertes.some((a) => /informatique/.test(a)));

// 3. Négations : « aucune expérience en crédit documentaire » ne rapporte rien
d = ev(`EXPÉRIENCE PROFESSIONNELLE
Chef de guichet — Express Union Tchad
Janvier 2020 - Décembre 2025
Tenue de caisse, gestion du guichet. Je n'ai pas encore pratiqué les crédits documentaires ni les remises documentaires.
Aucune expérience des garanties bancaires.`);
assert.equal(pts(d).instruments, 0, JSON.stringify(pts(d)));

// 4. « Notions de UCP 600, URDG 758 » : une notion vaut 1 point, pas une maîtrise
d = ev(`EXPÉRIENCE PROFESSIONNELLE
Chargé des opérations — Orabank Tchad
Mars 2021 - Décembre 2026
Traitement des transferts internationaux sur SWIFT et contrôle de conformité des dossiers.
COMPÉTENCES
Notions UCP 600, URDG 758, Incoterms 2020 et messages SWIFT (MT 700, 760)`);
assert.equal(pts(d).regles, 1, JSON.stringify(pts(d)));

// 5. CV en anglais, années sur deux chiffres (cas « Klaingar ») : postes lus
d = ev(`Experience
01/11/21 -
present
UNITED BANK FOR AFRICA NDJAMENA, TCHAD
Treasury Operations Team Member
Process incoming FX customer wire transfers; clearance of over 4,500 transfer files; domiciliation numbers.
16/12/20
-16/07/21
UNITED BANK FOR AFRICA NDJAMENA, TCHAD
Treasury Assistant`);
assert.ok(d.parcours.nbPostes >= 2, `postes : ${d.parcours.nbPostes}`);
assert.ok(d.parcours.anneesBanque >= 5, `années banque : ${d.parcours.anneesBanque}`);

// 6. Stage seul : aucune expérience comptée, critère éliminatoire signalé
d = ev(`EXPÉRIENCE PROFESSIONNELLE
Stagiaire — Ecobank Tchad, service des opérations internationales
Janvier 2026 - Juin 2026
Saisie des transferts internationaux, apurement des dossiers.`);
assert.ok(d.eliminatoires.some((e) => /stages exclus/.test(e)), JSON.stringify(d.eliminatoires));
assert.ok(d.bareme.note <= 4, `stagiaire : ${d.bareme.note}`);
console.log("Grille Trade Finance : tous les tests passent.");

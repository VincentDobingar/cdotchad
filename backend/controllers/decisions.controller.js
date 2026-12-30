// 📁 backend/controllers/decisions.controller.js
//
// Décision finale du client sur les candidatures d'une offre.
//
// Le classement automatique n'est qu'une aide au tri : le statut final d'un candidat
// vient UNIQUEMENT du choix du client, saisi par l'administrateur.
//
//  1. PATCH  /candidatures/preselection/offres/:offreId/decisions
//       enregistre le choix du client (retenu / non retenu / sans décision).
//       Rien n'est encore visible par le candidat, aucun e-mail n'est envoyé.
//  2. POST   /candidatures/preselection/offres/:offreId/decisions/apercu
//       montre l'e-mail qui partira et le décompte.
//  3. POST   /candidatures/preselection/offres/:offreId/decisions/finaliser
//       VALIDATION (compte validateur, contact@cdotchad.com par défaut, ou superadmin) :
//       statut « acceptee » (Retenue) ou « refusee » (Non retenue) visible dans l'espace
//       candidat, notification, et e-mail à chaque candidat (retenu comme non retenu).
//       Rejouable : seuls les e-mails pas encore partis sont (ré)envoyés.
//  4. POST   /candidatures/preselection/offres/:offreId/decisions/test
//       envoie les deux modèles de message (marqués [TEST]) à une adresse de contrôle.

import { pool } from "../config/db.js";
import { creerNotification } from "./notifications.controller.js";
import { chargerOffre, envoyerMail } from "./preselection.controller.js";
import { construireNonRetenu, construireRetenu, adressesValides } from "../services/preselection/messages.js";
import { peutValiderSelection, validateursSelection } from "../services/preselection/validation.js";

const DECISIONS = ["retenu", "non_retenu"];
const PAUSE_ENTRE_EMAILS_MS = Number(process.env.DECISION_PAUSE_EMAIL_MS ?? 400);

const idValide = (v) => /^\d+$/.test(String(v || ""));
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const baseUrl = () => (process.env.PUBLIC_BASE_URL || process.env.BASE_URL || "https://www.cdotchad.com").replace(/\/+$/, "");

async function lignesOffre(offreId) {
  const { rows } = await pool.query(
    `SELECT id, nom, email, user_id, statut, decision_client, decision_finalisee_le,
            email_decision_envoye_le, email_decision_erreur
       FROM candidatures WHERE offre_id = $1 ORDER BY id`,
    [offreId]
  );
  return rows;
}

function decompte(lignes) {
  const d = { total: lignes.length, retenus: 0, non_retenus: 0, sans_decision: 0, finalises: 0, emails_envoyes: 0, emails_a_envoyer: 0, emails_echec: 0 };
  for (const l of lignes) {
    if (l.decision_client === "retenu") d.retenus += 1;
    else if (l.decision_client === "non_retenu") d.non_retenus += 1;
    else d.sans_decision += 1;
    if (l.decision_finalisee_le) d.finalises += 1;
    if (l.decision_client) {
      if (l.email_decision_envoye_le) d.emails_envoyes += 1;
      else d.emails_a_envoyer += 1;
      if (!l.email_decision_envoye_le && l.email_decision_erreur) d.emails_echec += 1;
    }
  }
  return d;
}

// « stephane mbaiasro » / « HONORÉ DONONYANAN » → « Stephane Mbaiasro » / « Honoré Dononyanan » :
// seuls les mots tout en minuscules ou tout en majuscules sont remis en forme.
export function nomPourMessage(nom) {
  return String(nom || "")
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .map((mot) =>
      mot === mot.toLowerCase() || mot === mot.toUpperCase()
        ? mot.toLowerCase().replace(/(^|[-'’])(\p{L})/gu, (_, sep, l) => sep + l.toUpperCase())
        : mot
    )
    .join(" ");
}

function messagePour(cand, offre, decision = cand.decision_client) {
  const construire = decision === "retenu" ? construireRetenu : construireNonRetenu;
  return construire({
    poste: offre.titre,
    employeur: offre.employeur,
    nomCandidat: nomPourMessage(cand.nom),
    lienEspace: cand.user_id ? `${baseUrl()}/mes-candidatures` : null,
  });
}

// GET (inclus dans la réponse des autres routes) — état des décisions d'une offre
export async function etatDecisionsOffre(offreId) {
  return decompte(await lignesOffre(offreId));
}

// PATCH /candidatures/preselection/offres/:offreId/decisions
// body : { decisions: [{ id, decision: "retenu" | "non_retenu" | null }] }
export async function enregistrerDecisions(req, res) {
  if (!idValide(req.params.offreId)) return res.status(400).json({ error: "Offre invalide" });
  const liste = Array.isArray(req.body?.decisions) ? req.body.decisions : [];
  if (!liste.length) return res.status(400).json({ error: "Aucune décision transmise" });
  if (liste.some((d) => !idValide(d?.id) || !(d.decision === null || DECISIONS.includes(d.decision)))) {
    return res.status(400).json({ error: "Décision invalide (attendu : retenu, non_retenu ou vide)" });
  }
  try {
    const offre = await chargerOffre(req.params.offreId);
    if (!offre) return res.status(404).json({ error: "Offre introuvable" });
    const lignes = await lignesOffre(offre.id);
    const parId = new Map(lignes.map((l) => [l.id, l]));

    const inconnus = liste.filter((d) => !parId.has(Number(d.id)));
    if (inconnus.length) return res.status(400).json({ error: "Certaines candidatures n'appartiennent pas à cette offre." });

    // Une décision déjà communiquée au candidat ne se modifie plus ici
    const figees = liste.filter((d) => {
      const l = parId.get(Number(d.id));
      return l.decision_finalisee_le && (d.decision || null) !== (l.decision_client || null);
    });
    if (figees.length) {
      return res.status(409).json({
        error: `${figees.length} décision(s) ont déjà été communiquées au candidat et ne peuvent plus être modifiées ici.`,
        ids: figees.map((d) => Number(d.id)),
      });
    }

    for (const d of liste) {
      const l = parId.get(Number(d.id));
      if ((d.decision || null) === (l.decision_client || null)) continue;
      await pool.query(
        `UPDATE candidatures
            SET decision_client = $1, decision_le = CASE WHEN $1::text IS NULL THEN NULL ELSE now() END, decision_par = $2
          WHERE id = $3 AND decision_finalisee_le IS NULL`,
        [d.decision || null, req.user?.id || null, l.id]
      );
    }
    res.json({ message: "Décisions enregistrées.", decisions: await etatDecisionsOffre(offre.id) });
  } catch (err) {
    console.error("[décisions] Enregistrement :", err);
    res.status(500).json({ error: "Erreur serveur lors de l'enregistrement des décisions" });
  }
}

// POST /candidatures/preselection/offres/:offreId/decisions/apercu
// body : { sansDecisionNonRetenus?: boolean }
export async function apercuDecisions(req, res) {
  if (!idValide(req.params.offreId)) return res.status(400).json({ error: "Offre invalide" });
  try {
    const offre = await chargerOffre(req.params.offreId);
    if (!offre) return res.status(404).json({ error: "Offre introuvable" });
    const lignes = await lignesOffre(offre.id);
    const d = decompte(lignes);
    const fictif = { nom: "Prénom Nom", user_id: 1 };
    const exemple = (decision) => {
      const cand = lignes.find((l) => l.decision_client === decision) || fictif;
      return { destinataire: cand.email || null, ...messagePour(cand, offre, decision) };
    };
    const enAttente = (decision) => lignes.filter((l) => l.decision_client === decision && !l.email_decision_envoye_le).length;
    const aRetenus = enAttente("retenu");
    const aNonRetenus = enAttente("non_retenu") + (req.body?.sansDecisionNonRetenus ? d.sans_decision : 0);
    res.json({
      decisions: d,
      emails_a_envoyer: aRetenus + aNonRetenus,
      emails_retenus: aRetenus,
      emails_non_retenus: aNonRetenus,
      peut_valider: peutValiderSelection(req.user),
      validateurs: validateursSelection(),
      exemples: { retenu: exemple("retenu"), non_retenu: exemple("non_retenu") },
    });
  } catch (err) {
    console.error("[décisions] Aperçu :", err);
    res.status(500).json({ error: "Erreur serveur" });
  }
}

// POST /candidatures/preselection/offres/:offreId/decisions/finaliser
// body : { confirmer: true, sansDecisionNonRetenus?: boolean }
export async function finaliserDecisions(req, res) {
  if (!idValide(req.params.offreId)) return res.status(400).json({ error: "Offre invalide" });
  if (req.body?.confirmer !== true) return res.status(400).json({ error: "Confirmation requise" });
  if (!peutValiderSelection(req.user)) {
    return res.status(403).json({
      error: `Seul le compte validateur (${validateursSelection().join(", ")}) peut valider la sélection et prévenir les candidats.`,
    });
  }
  try {
    const offre = await chargerOffre(req.params.offreId);
    if (!offre) return res.status(404).json({ error: "Offre introuvable" });

    let lignes = await lignesOffre(offre.id);
    const sansDecision = lignes.filter((l) => !l.decision_client);
    // Au moins une décision explicite du client : on n'écarte jamais tout le monde « par défaut »
    if (!lignes.some((l) => l.decision_client)) {
      return res.status(400).json({ error: "Aucune décision du client n'a été enregistrée pour cette offre." });
    }
    // Option explicite : les candidatures laissées sans décision sont considérées comme non retenues
    if (req.body?.sansDecisionNonRetenus && sansDecision.length) {
      await pool.query(
        `UPDATE candidatures SET decision_client = 'non_retenu', decision_le = now(), decision_par = $1
          WHERE offre_id = $2 AND decision_client IS NULL`,
        [req.user?.id || null, offre.id]
      );
      lignes = await lignesOffre(offre.id);
    }

    const bilan = { retenus: 0, non_retenus: 0, emails_envoyes: 0, emails_echec: 0, echecs: [] };

    // Retenus d'abord, puis non retenus : statut visible dans l'espace candidat,
    // notification, puis e-mail (« Retenue » → acceptee, « Non retenue » → refusee).
    const ordre = (x) => (x.decision_client === "retenu" ? 0 : 1);
    for (const l of lignes.filter((x) => x.decision_client).sort((a, b) => ordre(a) - ordre(b) || a.id - b.id)) {
      const retenu = l.decision_client === "retenu";
      if (!l.decision_finalisee_le) {
        await pool.query("UPDATE candidatures SET statut = $1, decision_finalisee_le = now() WHERE id = $2", [retenu ? "acceptee" : "refusee", l.id]);
        bilan[retenu ? "retenus" : "non_retenus"] += 1;
        if (l.user_id) {
          await creerNotification(
            l.user_id,
            "statut_candidature",
            retenu
              ? `Bonne nouvelle : votre candidature au poste « ${offre.titre} » a été retenue. Consultez votre messagerie pour la suite.`
              : `Votre candidature au poste « ${offre.titre} » n'a pas été retenue. Merci de l'intérêt porté à cette offre.`,
            "/mes-candidatures"
          ).catch(() => {});
        }
      }
      if (l.email_decision_envoye_le) continue; // déjà informé(e) par e-mail

      const { sujet, texte, html } = messagePour(l, offre);
      try {
        await envoyerMail({ to: l.email, subject: sujet, text: texte, html });
        await pool.query("UPDATE candidatures SET email_decision_envoye_le = now(), email_decision_erreur = NULL WHERE id = $1", [l.id]);
        bilan.emails_envoyes += 1;
      } catch (err) {
        const erreur = err?.message || String(err);
        await pool.query("UPDATE candidatures SET email_decision_erreur = $1 WHERE id = $2", [erreur.slice(0, 500), l.id]);
        bilan.emails_echec += 1;
        bilan.echecs.push({ id: l.id, nom: l.nom, email: l.email, erreur });
      }
      if (PAUSE_ENTRE_EMAILS_MS > 0) await pause(PAUSE_ENTRE_EMAILS_MS);
    }

    if (bilan.retenus || bilan.non_retenus || bilan.emails_envoyes || bilan.emails_echec) await pool.query(
      `INSERT INTO finalisations_selection (offre_id, finalisee_par, nb_retenus, nb_non_retenus, nb_emails_envoyes, nb_emails_echec)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [offre.id, req.user?.id || null, bilan.retenus, bilan.non_retenus, bilan.emails_envoyes, bilan.emails_echec]
    );

    const etat = await etatDecisionsOffre(offre.id);
    const morceaux = [];
    if (bilan.retenus) morceaux.push(`${bilan.retenus} candidat(s) retenu(s)`);
    if (bilan.non_retenus) morceaux.push(`${bilan.non_retenus} non retenu(s)`);
    if (bilan.emails_envoyes) morceaux.push(`${bilan.emails_envoyes} e-mail(s) envoyé(s)`);
    if (bilan.emails_echec) morceaux.push(`${bilan.emails_echec} e-mail(s) en échec, à renvoyer`);
    const message = morceaux.length ? `Sélection finalisée : ${morceaux.join(", ")}.` : "Rien de nouveau à finaliser.";
    res.status(bilan.emails_echec ? 207 : 200).json({ message, bilan, decisions: etat });
  } catch (err) {
    console.error("[décisions] Finalisation :", err);
    res.status(500).json({ error: "Erreur serveur lors de la finalisation" });
  }
}

// POST /candidatures/preselection/offres/:offreId/decisions/test
// body : { destinataire?: string } — par défaut l'adresse du compte connecté.
// Envoie les deux modèles (retenu, non retenu), marqués [TEST], sans rien modifier en base.
export async function envoyerTestDecisions(req, res) {
  if (!idValide(req.params.offreId)) return res.status(400).json({ error: "Offre invalide" });
  const { valides } = adressesValides(req.body?.destinataire || req.user?.email || "");
  if (valides.length !== 1) return res.status(400).json({ error: "Indiquez une seule adresse e-mail valide." });
  try {
    const offre = await chargerOffre(req.params.offreId);
    if (!offre) return res.status(404).json({ error: "Offre introuvable" });
    const fictif = { nom: "Prénom Nom (exemple)", user_id: 1 };
    const envoyes = [];
    for (const decision of ["retenu", "non_retenu"]) {
      const { sujet, texte, html } = messagePour(fictif, offre, decision);
      const bandeauTest = "[MESSAGE DE TEST — aucun candidat n'a reçu ce message]";
      await envoyerMail({
        to: valides[0],
        subject: `[TEST] ${sujet}`,
        text: `${bandeauTest}\n\n${texte}`,
        html: `<p style="font-family:Arial,sans-serif;font-size:12px;color:#b45309;background:#fffbeb;padding:8px 12px;border-radius:6px">${bandeauTest}</p>${html}`,
      });
      envoyes.push(decision);
    }
    res.json({ message: `2 messages de test envoyés à ${valides[0]} (retenu et non retenu).`, envoyes });
  } catch (err) {
    console.error("[décisions] Test :", err);
    res.status(502).json({ error: `Envoi du test impossible : ${err?.message || err}` });
  }
}

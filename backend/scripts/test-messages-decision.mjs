// 📁 backend/scripts/test-messages-decision.mjs
// Envoie les deux messages de décision (retenu / non retenu), marqués [TEST],
// à une adresse de contrôle, avec la configuration SMTP du .env.
// Usage (depuis backend/) : node scripts/test-messages-decision.mjs adresse@exemple.com ["Intitulé du poste"] ["Employeur"]
import dotenv from "dotenv";
dotenv.config();
const { envoyerMail } = await import("../controllers/preselection.controller.js");
const { construireRetenu, construireNonRetenu, adressesValides } = await import("../services/preselection/messages.js");

const [destinataire, poste = "Chargé(e) Trade Finance", employeur = "Ecobank Tchad"] = process.argv.slice(2);
if (adressesValides(destinataire || "").valides.length !== 1) {
  console.error("Usage : node scripts/test-messages-decision.mjs adresse@exemple.com [poste] [employeur]");
  process.exit(1);
}
const bandeau = "[MESSAGE DE TEST — aucun candidat n'a reçu ce message]";
for (const [libelle, construire] of [["retenu", construireRetenu], ["non retenu", construireNonRetenu]]) {
  const { sujet, texte, html } = construire({ poste, employeur, nomCandidat: "Prénom NOM (exemple)", lienEspace: "https://www.cdotchad.com/mes-candidatures" });
  const info = await envoyerMail({
    to: destinataire,
    subject: `[TEST] ${sujet}`,
    text: `${bandeau}\n\n${texte}`,
    html: `<p style="font-family:Arial,sans-serif;font-size:12px;color:#b45309;background:#fffbeb;padding:8px 12px;border-radius:6px">${bandeau}</p>${html}`,
  });
  console.log(`Message « ${libelle} » envoyé à ${destinataire} (${info.messageId || "ok"}) — ${(info.accepted || []).length ? "accepté par le serveur" : "réponse : " + info.response}`);
}
process.exit(0);

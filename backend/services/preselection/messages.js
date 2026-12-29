// 📁 backend/services/preselection/messages.js
//
// Messages envoyés depuis l'adresse de recrutement (infos@cdotchad.com) :
//   - convocation d'un candidat à un entretien ;
//   - transmission de la liste présélectionnée à un partenaire ;
//   - annonce de la décision finale du client : candidat retenu / non retenu.
// Toutes les valeurs saisies sont échappées avant d'être insérées dans le HTML.

export const ADRESSE_RECRUTEMENT = "infos@cdotchad.com";

export function echapper(valeur) {
  return String(valeur ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

// « 2026-12-10 » → « jeudi 10 décembre 2026 » (sans dépendre du fuseau du serveur)
export function dateEnToutesLettres(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return String(iso || "");
  const [annee, mois, jour] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const jourSemaine = new Date(Date.UTC(annee, mois - 1, jour)).getUTCDay();
  return `${JOURS[jourSemaine]} ${jour === 1 ? "1er" : jour} ${MOIS[mois - 1]} ${annee}`;
}

// « 09:30 » → « 9 h 30 »
export function heureLisible(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
  if (!m) return String(hhmm || "");
  return `${Number(m[1])} h ${m[2]}`;
}

function paragraphes(texte) {
  return String(texte || "")
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p style="margin:0 0 12px">${echapper(p).replace(/\r?\n/g, "<br>")}</p>`)
    .join("");
}

// Adresse de contact affichée dans les messages : celle à laquelle les candidats répondent
// (EMAIL_REPLY_TO, sinon EMAIL_FROM, sinon l'adresse de recrutement par défaut).
export const adresseContact = () => process.env.EMAIL_REPLY_TO || process.env.EMAIL_FROM || ADRESSE_RECRUTEMENT;

const signatureTexte = () => `Le service Recrutement
CDO Consulting Tchad
${adresseContact()} · www.cdotchad.com`;

const signatureHtml = () => `<p style="margin:24px 0 0">Bien cordialement,</p>
<p style="margin:8px 0 0"><strong>Le service Recrutement</strong><br>CDO Consulting Tchad<br>
<a href="mailto:${adresseContact()}" style="color:#b91c1c">${adresseContact()}</a> · <a href="https://www.cdotchad.com" style="color:#b91c1c">www.cdotchad.com</a></p>`;

function enveloppe(contenu) {
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2937;max-width:640px">${contenu}</div>`;
}

/**
 * Convocation à un entretien.
 * @param {{poste, nomCandidat, employeur, date, heure, lieu, lienVisio, messageComplementaire}} d
 */
export function construireConvocation(d) {
  const quand = `${dateEnToutesLettres(d.date)} à ${heureLisible(d.heure)}`;
  const chez =
    d.employeur && !/cdo consulting/i.test(d.employeur)
      ? /^[aeiouyhàâéèêîôû]/i.test(d.employeur.trim())
        ? ` au sein d'${d.employeur.trim()}`
        : ` au sein de ${d.employeur.trim()}`
      : "";
  const sujet = `Convocation à un entretien – ${d.poste}`;

  const lignesTexte = [
    `Date et heure : ${quand}`,
    d.lieu ? `Lieu : ${d.lieu}` : null,
    d.lienVisio ? `Lien de connexion : ${d.lienVisio}` : null,
  ].filter(Boolean);

  const texte = [
    `Bonjour ${d.nomCandidat},`,
    "",
    `Suite à l'examen de votre candidature au poste de ${d.poste}${chez}, nous avons le plaisir de vous convier à un entretien :`,
    "",
    ...lignesTexte.map((l) => `- ${l}`),
    "",
    d.messageComplementaire ? d.messageComplementaire.trim() + "\n" : null,
    d.lienVisio
      ? "Merci de vous connecter quelques minutes avant l'heure prévue, dans un endroit calme et avec une connexion internet stable."
      : "Merci de vous présenter quelques minutes avant l'heure prévue, muni(e) d'une pièce d'identité.",
    "",
    "Nous vous remercions de bien vouloir confirmer votre présence en répondant à ce message. En cas d'empêchement, merci de nous en informer au plus tôt.",
    "",
    "Bien cordialement,",
    signatureTexte(),
  ]
    .filter((l) => l !== null)
    .join("\n");

  const html = enveloppe(`
<p style="margin:0 0 12px">Bonjour <strong>${echapper(d.nomCandidat)}</strong>,</p>
<p style="margin:0 0 12px">Suite à l'examen de votre candidature au poste de <strong>${echapper(d.poste)}</strong>${echapper(chez)}, nous avons le plaisir de vous convier à un entretien :</p>
<table style="border-collapse:collapse;margin:0 0 16px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px">
  <tr><td style="padding:8px 14px;color:#6b7280">Date et heure</td><td style="padding:8px 14px"><strong>${echapper(quand)}</strong></td></tr>
  ${d.lieu ? `<tr><td style="padding:8px 14px;color:#6b7280">Lieu</td><td style="padding:8px 14px"><strong>${echapper(d.lieu)}</strong></td></tr>` : ""}
  ${d.lienVisio ? `<tr><td style="padding:8px 14px;color:#6b7280">Lien de connexion</td><td style="padding:8px 14px"><a href="${echapper(d.lienVisio)}" style="color:#b91c1c">${echapper(d.lienVisio)}</a></td></tr>` : ""}
</table>
${paragraphes(d.messageComplementaire)}
<p style="margin:0 0 12px">${
    d.lienVisio
      ? "Merci de vous connecter quelques minutes avant l'heure prévue, dans un endroit calme et avec une connexion internet stable."
      : "Merci de vous présenter quelques minutes avant l'heure prévue, muni(e) d'une pièce d'identité."
  }</p>
<p style="margin:0 0 12px">Nous vous remercions de bien vouloir <strong>confirmer votre présence en répondant à ce message</strong>. En cas d'empêchement, merci de nous en informer au plus tôt.</p>
${signatureHtml()}`);

  return { sujet, texte, html };
}

/**
 * Transmission de la liste présélectionnée à un partenaire (fichier Excel joint).
 */
export function construireEnvoiPartenaire({ poste, employeur, nbCandidats, message }) {
  const sujet = `Présélection des candidatures – ${poste}`;
  const intro = `Veuillez trouver ci-joint la liste des ${nbCandidats} candidature(s) présélectionnée(s) pour le poste de ${poste}${
    employeur ? ` (${employeur})` : ""
  }, classées par ordre d'adéquation avec la fiche de poste.`;
  const note =
    "Le fichier présente pour chaque candidat ses coordonnées, son score d'adéquation, les points forts et points d'attention relevés, ainsi que les liens vers ses pièces (CV, lettre de motivation, diplôme). Le classement est une aide à la décision établie par notre équipe : nous restons à votre disposition pour en échanger et organiser la suite du processus.";
  const texte = ["Bonjour,", "", message?.trim() ? message.trim() : intro, "", note, "", "Bien cordialement,", signatureTexte()].join("\n");
  const html = enveloppe(`
<p style="margin:0 0 12px">Bonjour,</p>
${message?.trim() ? paragraphes(message) : `<p style="margin:0 0 12px">${echapper(intro)}</p>`}
<p style="margin:0 0 12px">${echapper(note)}</p>
${signatureHtml()}`);
  return { sujet, texte, html };
}

function auSeinDe(employeur) {
  if (!employeur || /cdo consulting/i.test(employeur)) return "";
  const e = employeur.trim();
  return /^[aeiouyhàâéèêîôû]/i.test(e) ? ` au sein d'${e}` : ` au sein de ${e}`;
}

function bandeau(titre, couleur) {
  return `<div style="background:${couleur};color:#ffffff;padding:14px 20px;border-radius:10px 10px 0 0;font-size:16px;font-weight:bold">${echapper(titre)}</div>`;
}

function corpsCarte(contenu) {
  return `<div style="border:1px solid #e5e7eb;border-top:0;border-radius:0 0 10px 10px;padding:20px">${contenu}</div>`;
}

/**
 * Décision finale du client : candidat RETENU.
 * @param {{poste, nomCandidat, employeur, lienEspace}} d
 */
export function construireRetenu(d) {
  const chez = auSeinDe(d.employeur);
  const sujet = `Votre candidature au poste de ${d.poste} a été retenue`;
  const p1 = `Nous avons le plaisir de vous informer que votre candidature au poste de ${d.poste}${chez} a été retenue à l'issue de l'examen des dossiers.`;
  const p2 = "Notre équipe prendra contact avec vous très prochainement afin de vous préciser les prochaines étapes du processus de recrutement (entretien, pièces complémentaires éventuelles et calendrier).";
  const p3 = "Nous vous remercions de bien vouloir rester joignable par e-mail et par téléphone au cours des prochains jours, et de nous signaler sans délai toute modification de vos coordonnées.";
  const p4 = d.lienEspace ? `Le statut de votre candidature est également mis à jour dans votre espace candidat : ${d.lienEspace}` : null;
  const p5 = "Nous vous adressons nos sincères félicitations pour cette étape franchie.";

  const texte = [`Bonjour ${d.nomCandidat},`, "", p1, "", p2, "", p3, "", p4, p4 ? "" : null, p5, "", "Bien cordialement,", signatureTexte()]
    .filter((l) => l !== null)
    .join("\n");

  const html = enveloppe(`
${bandeau("Candidature retenue", "#15803d")}
${corpsCarte(`
<p style="margin:0 0 12px">Bonjour <strong>${echapper(d.nomCandidat)}</strong>,</p>
<p style="margin:0 0 12px">Nous avons le plaisir de vous informer que votre candidature au poste de <strong>${echapper(d.poste)}</strong>${echapper(chez)} a été <strong>retenue</strong> à l'issue de l'examen des dossiers.</p>
<p style="margin:0 0 12px">${echapper(p2)}</p>
<p style="margin:0 0 12px">${echapper(p3)}</p>
${d.lienEspace ? `<p style="margin:0 0 12px">Le statut de votre candidature est également mis à jour dans <a href="${echapper(d.lienEspace)}" style="color:#b91c1c">votre espace candidat</a>.</p>` : ""}
<p style="margin:0 0 12px">${echapper(p5)}</p>
${signatureHtml()}`)}`);

  return { sujet, texte, html };
}

/**
 * Décision finale du client : candidat NON RETENU.
 * @param {{poste, nomCandidat, employeur, lienEspace}} d
 */
export function construireNonRetenu(d) {
  const chez = auSeinDe(d.employeur);
  const sujet = `Votre candidature au poste de ${d.poste}`;
  const p1 = `Nous vous remercions de l'intérêt que vous avez porté au poste de ${d.poste}${chez} et du temps que vous avez consacré à votre candidature.`;
  const p2 =
    "Après un examen attentif de l'ensemble des dossiers reçus, nous sommes au regret de vous informer que votre candidature n'a pas été retenue pour la suite du processus de recrutement.";
  const p3 =
    "Cette décision tient au profil recherché pour ce poste et ne remet pas en cause la qualité de votre parcours. Nous vous invitons à consulter régulièrement nos offres sur www.cdotchad.com et à postuler à celles qui correspondent à votre profil.";
  const p4 = d.lienEspace ? `Le statut de votre candidature est également mis à jour dans votre espace candidat : ${d.lienEspace}` : null;
  const p5 = "Nous vous souhaitons pleine réussite dans vos démarches professionnelles.";

  const texte = [`Bonjour ${d.nomCandidat},`, "", p1, "", p2, "", p3, "", p4, p4 ? "" : null, p5, "", "Bien cordialement,", signatureTexte()]
    .filter((l) => l !== null)
    .join("\n");

  const html = enveloppe(`
${bandeau("Suite donnée à votre candidature", "#1f2937")}
${corpsCarte(`
<p style="margin:0 0 12px">Bonjour <strong>${echapper(d.nomCandidat)}</strong>,</p>
<p style="margin:0 0 12px">Nous vous remercions de l'intérêt que vous avez porté au poste de <strong>${echapper(d.poste)}</strong>${echapper(chez)} et du temps que vous avez consacré à votre candidature.</p>
<p style="margin:0 0 12px">${echapper(p2)}</p>
<p style="margin:0 0 12px">${echapper(p3)}</p>
${d.lienEspace ? `<p style="margin:0 0 12px">Le statut de votre candidature est également mis à jour dans <a href="${echapper(d.lienEspace)}" style="color:#b91c1c">votre espace candidat</a>.</p>` : ""}
<p style="margin:0 0 12px">${echapper(p5)}</p>
${signatureHtml()}`)}`);

  return { sujet, texte, html };
}

export function adressesValides(liste) {
  const adresses = String(liste || "")
    .split(/[,;\s]+/)
    .map((a) => a.trim())
    .filter(Boolean);
  const valides = adresses.filter((a) => /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(a));
  return { adresses, valides, invalides: adresses.filter((a) => !valides.includes(a)) };
}

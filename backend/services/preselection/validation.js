// 📁 backend/services/preselection/validation.js
//
// Qui peut VALIDER la sélection (finaliser les décisions du client et déclencher
// l'envoi des messages aux candidats) ?
//   - les comptes dont l'e-mail figure dans VALIDATEURS_SELECTION (liste séparée par
//     des virgules ; par défaut contact@cdotchad.com) ;
//   - les superadministrateurs (secours).
// Les autres administrateurs peuvent préparer les décisions mais pas les valider.

export function validateursSelection() {
  return String(process.env.VALIDATEURS_SELECTION || "contact@cdotchad.com")
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function peutValiderSelection(user) {
  if (!user) return false;
  if (user.role === "superadmin") return true;
  return user.role === "admin" && validateursSelection().includes(String(user.email || "").trim().toLowerCase());
}

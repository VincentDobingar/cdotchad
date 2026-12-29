// 📁 backend/services/preselection/texte.js
// Normalisation commune : minuscules, sans accents, apostrophes et tirets unifiés.
export function normaliser(texte) {
  return String(texte || "")
    .replace(/[’‘`´]/g, "'")
    .replace(/[–—]/g, "-")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\u00a0/g, " ");
}

// Depuis backend/ : définir ADMIN_SEED_EMAIL et ADMIN_SEED_PASSWORD dans .env.
// Le script ne remplace jamais un compte existant et n'affiche pas le mot de passe.
import bcrypt from "../lib/bcryptAdapter.js";
import { pool } from "../config/db.js";

try {
  const email = String(process.env.ADMIN_SEED_EMAIL || "").trim().toLowerCase();
  const password = process.env.ADMIN_SEED_PASSWORD || "";
  if (!email || password.length < 12) {
    throw new Error("Renseignez ADMIN_SEED_EMAIL et ADMIN_SEED_PASSWORD (12 caractères minimum).");
  }
  const existing = await pool.query("SELECT id FROM users WHERE lower(email) = $1", [email]);
  if (existing.rows.length) {
    console.log("Cet email est déjà utilisé ; aucun compte modifié.");
  } else {
    const hash = await bcrypt.hash(password, 12);
    await pool.query(
      "INSERT INTO users (nom, prenom, email, password_hash, role) VALUES ($1, $2, $3, $4, 'admin')",
      [process.env.ADMIN_SEED_NOM || null, process.env.ADMIN_SEED_PRENOM || null, email, hash]
    );
    console.log("Administrateur créé avec succès.");
  }
} catch (error) {
  console.error("Création administrateur :", error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}

import { pool } from "../config/db.js";

let tablePrete = false;

export async function preparerTableAttestations() {
  if (tablePrete) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS candidature_attestations (
      candidature_id integer NOT NULL REFERENCES candidatures(id) ON DELETE CASCADE,
      ordre smallint NOT NULL,
      fichier_path text NOT NULL,
      PRIMARY KEY (candidature_id, ordre)
    )`);
  tablePrete = true;
}

export async function enregistrerAttestationsSupplementaires(candidatureId, chemins = []) {
  await preparerTableAttestations();
  for (const [index, chemin] of chemins.entries()) {
    await pool.query(
      `INSERT INTO candidature_attestations (candidature_id, ordre, fichier_path)
       VALUES ($1, $2, $3)
       ON CONFLICT (candidature_id, ordre) DO UPDATE SET fichier_path = EXCLUDED.fichier_path`,
      [candidatureId, index + 2, chemin]
    );
  }
}

export async function listerAttestationsSupplementaires(candidatureId) {
  await preparerTableAttestations();
  const { rows } = await pool.query(
    `SELECT fichier_path FROM candidature_attestations
      WHERE candidature_id = $1 ORDER BY ordre`,
    [candidatureId]
  );
  return rows.map((row) => row.fichier_path);
}

-- Attestations multiples pour les candidatures transmises au moteur externe.
BEGIN;

CREATE TABLE IF NOT EXISTS candidature_attestations (
    candidature_id integer NOT NULL REFERENCES candidatures(id) ON DELETE CASCADE,
    ordre smallint NOT NULL,
    fichier_path text NOT NULL,
    PRIMARY KEY (candidature_id, ordre)
);

COMMIT;

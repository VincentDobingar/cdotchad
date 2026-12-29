-- Migration 011 : suivi des candidatures transférées vers le portail RecrutBank
-- (https://recrutment.onrender.com) pour les offres rattachées dans config/recrutbank.js.
-- La table est aussi créée automatiquement au premier transfert. Rejouable sans erreur.
BEGIN;

CREATE TABLE IF NOT EXISTS transferts_recrutbank (
    candidature_id integer PRIMARY KEY REFERENCES candidatures(id) ON DELETE CASCADE,
    offre_id integer,
    poste text NOT NULL,
    statut text NOT NULL CHECK (statut IN ('envoye', 'echec')),
    numero_dossier text,
    token_suivi text,
    erreur text,
    tentatives integer NOT NULL DEFAULT 1,
    envoye_le timestamp without time zone NOT NULL DEFAULT now()
);

COMMIT;

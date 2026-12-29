-- Migration 013 : décision finale du client sur chaque candidature (après la présélection)
--
-- Le classement automatique n'est qu'une aide : c'est le client qui décide.
-- L'administrateur enregistre ici le choix du client (« retenu » / « non retenu »),
-- puis finalise la sélection de l'offre. À la finalisation seulement :
--   - le statut visible par le candidat est mis à jour (acceptee / refusee) ;
--   - les candidats non retenus reçoivent un e-mail.
-- Idempotent : peut être rejouée sans risque.

ALTER TABLE candidatures
    ADD COLUMN IF NOT EXISTS decision_client text,
    ADD COLUMN IF NOT EXISTS decision_le timestamptz,
    ADD COLUMN IF NOT EXISTS decision_par integer,
    ADD COLUMN IF NOT EXISTS decision_finalisee_le timestamptz,
    ADD COLUMN IF NOT EXISTS email_decision_envoye_le timestamptz,
    ADD COLUMN IF NOT EXISTS email_decision_erreur text;

ALTER TABLE candidatures DROP CONSTRAINT IF EXISTS candidatures_decision_client_check;
ALTER TABLE candidatures
    ADD CONSTRAINT candidatures_decision_client_check
    CHECK (decision_client IS NULL OR decision_client IN ('retenu', 'non_retenu'));

CREATE INDEX IF NOT EXISTS idx_candidatures_offre_decision ON candidatures (offre_id, decision_client);

-- Journal des finalisations (qui a finalisé, quand, combien de messages envoyés)
CREATE TABLE IF NOT EXISTS finalisations_selection (
    id serial PRIMARY KEY,
    offre_id integer NOT NULL,
    finalisee_le timestamptz NOT NULL DEFAULT now(),
    finalisee_par integer,
    nb_retenus integer NOT NULL DEFAULT 0,
    nb_non_retenus integer NOT NULL DEFAULT 0,
    nb_emails_envoyes integer NOT NULL DEFAULT 0,
    nb_emails_echec integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_finalisations_selection_offre ON finalisations_selection (offre_id);

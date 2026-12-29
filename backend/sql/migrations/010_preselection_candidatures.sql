-- Migration 010 : présélection automatique des candidatures, convocations aux entretiens
-- et envois de listes aux partenaires.
--
-- evaluations_candidatures : score d'adéquation candidature / fiche de poste (0-100),
--   niveau (tres_bon, bon, a_examiner, peu_adapte, manuel) et détail par critère (JSON).
--   « empreinte » = empreinte des critères de l'offre au moment du calcul : si l'offre
--   est modifiée, le score est recalculé automatiquement.
-- convocations_entretien : historique des convocations envoyées (une candidature peut
--   être reconvoquée : report, second tour…).
-- envois_partenaires : traçabilité des listes transmises aux partenaires.
--
-- Rejouable sans erreur.
BEGIN;

CREATE TABLE IF NOT EXISTS evaluations_candidatures (
    candidature_id integer PRIMARY KEY REFERENCES candidatures(id) ON DELETE CASCADE,
    offre_id integer REFERENCES offres(id) ON DELETE CASCADE,
    score integer NOT NULL CHECK (score BETWEEN 0 AND 100),
    niveau text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    empreinte text,
    calcule_le timestamp without time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_evaluations_offre_score ON evaluations_candidatures(offre_id, score DESC);

CREATE TABLE IF NOT EXISTS convocations_entretien (
    id serial PRIMARY KEY,
    candidature_id integer NOT NULL REFERENCES candidatures(id) ON DELETE CASCADE,
    offre_id integer REFERENCES offres(id) ON DELETE SET NULL,
    poste text NOT NULL,
    nom_candidat text NOT NULL,
    email_candidat text NOT NULL,
    date_entretien date NOT NULL,
    heure_entretien text NOT NULL,
    lieu text,
    lien_visio text,
    message_complementaire text,
    envoye_par integer REFERENCES users(id) ON DELETE SET NULL,
    envoye_le timestamp without time zone NOT NULL DEFAULT now(),
    statut_envoi text NOT NULL DEFAULT 'envoye' CHECK (statut_envoi IN ('envoye', 'echec')),
    erreur text
);
CREATE INDEX IF NOT EXISTS idx_convocations_candidature ON convocations_entretien(candidature_id, envoye_le DESC);

CREATE TABLE IF NOT EXISTS envois_partenaires (
    id serial PRIMARY KEY,
    offre_id integer REFERENCES offres(id) ON DELETE SET NULL,
    destinataires text NOT NULL,
    nb_candidats integer NOT NULL,
    candidature_ids integer[] NOT NULL DEFAULT '{}',
    envoye_par integer REFERENCES users(id) ON DELETE SET NULL,
    envoye_le timestamp without time zone NOT NULL DEFAULT now()
);

COMMIT;

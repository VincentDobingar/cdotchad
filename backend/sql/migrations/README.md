# Migrations

Fichiers SQL numérotés, à appliquer manuellement dans l'ordre (pas d'outil de migration en place) :

```
psql -U <user> -h <host> -d <db> -f sql/migrations/001_users_unifies.sql
psql -U <user> -h <host> -d <db> -f sql/migrations/002_candidatures_suivi.sql
psql -U <user> -h <host> -d <db> -f sql/migrations/003_profils_documents_candidats.sql
psql -U <user> -h <host> -d <db> -f sql/migrations/004_partenaires_moderation.sql
psql -U <user> -h <host> -d <db> -f sql/migrations/005_partenaires_securite.sql
psql -U <user> -h <host> -d <db> -f sql/migrations/006_notifications.sql
psql -U <user> -h <host> -d <db> -f sql/migrations/010_preselection_candidatures.sql
psql -U <user> -h <host> -d <db> -f sql/migrations/011_transferts_recrutbank.sql
psql -U <user> -h <host> -d <db> -f sql/migrations/012_candidature_attestations.sql
psql -U <user> -h <host> -d <db> -f sql/migrations/013_decisions_client.sql
```

`010_preselection_candidatures.sql` crée les tables de la présélection automatique (`evaluations_candidatures`, `convocations_entretien`, `envois_partenaires`). Les dépendances `exceljs`, `mammoth` et `pdfjs-dist` doivent être installées (`npm install` dans `backend/`).

`012_candidature_attestations.sql` permet de conserver plusieurs attestations pour une candidature ; la table est aussi créée automatiquement par le backend.

Chaque fichier est idempotent (peut être rejoué sans erreur). Après application de `001_users_unifies.sql`, redémarrer le backend : le code d'authentification lit désormais la table `users`, plus `administrateurs`/`utilisateurs` directement.

Après application de `002_candidatures_suivi.sql`, `candidatures` a les colonnes `user_id` (nullable) et `statut` (défaut `recue`) : `getAllCandidatures`, `postCandidature` et le nouvel endpoint `GET /candidatures/mes-candidatures` en dépendent.

`013_decisions_client.sql` enregistre la décision finale du client (retenu / non retenu) sur chaque candidature et le journal des finalisations ; à exécuter avant de déployer le code qui l'utilise (page Présélection).

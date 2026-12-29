// src/pages/admin/AdminCandidatureDetail.jsx
// Fiche complète d'une candidature (admin) : coordonnées, pièces, analyse d'adéquation
// avec la fiche de poste, statut, historique des convocations et convocation à un entretien.
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-hot-toast";
import { ArrowLeft, CalendarCheck, FileText, Loader2, Mail, Phone, UserSearch } from "lucide-react";
import api from "@/utils/api";
import { STATUTS } from "@/utils/statutCandidature";
import ConvocationModal from "@/components/admin/preselection/ConvocationModal";
import { BadgePropose, NiveauBadge, ScoreJauge, formaterDate, formaterDateIso, messageErreur } from "@/components/admin/preselection/ui";

const backendUrl = import.meta.env.VITE_API_URL || "/backend";

export default function AdminCandidatureDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [donnees, setDonnees] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [convocationOuverte, setConvocationOuverte] = useState(false);

  const charger = useCallback(async () => {
    try {
      const { data } = await api.get(`/candidatures/${id}`, { timeout: 60000 });
      setDonnees(data);
      setErreur(null);
    } catch (err) {
      setErreur(messageErreur(err, "Candidature introuvable."));
    }
  }, [id]);

  useEffect(() => {
    charger();
  }, [charger]);

  const changerStatut = async (statut) => {
    try {
      await api.patch(`/candidatures/${id}/statut`, { statut });
      setDonnees((d) => ({ ...d, candidature: { ...d.candidature, statut } }));
      toast.success("Statut mis à jour");
    } catch (err) {
      toast.error(messageErreur(err, "Erreur lors du changement de statut"));
    }
  };

  if (erreur) {
    return (
      <div className="p-6">
        <button onClick={() => navigate(-1)} className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-red-700">
          <ArrowLeft className="h-4 w-4" /> Retour
        </button>
        <p className="text-red-600">{erreur}</p>
      </div>
    );
  }
  if (!donnees) {
    return (
      <div className="flex items-center gap-2 p-10 text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin" /> Chargement de la candidature…
      </div>
    );
  }

  const { candidature: c, evaluation: ev, convocations } = donnees;
  const criteres = Object.values(ev?.details?.criteres || {});
  const pieces = [
    ["CV", c.cv_path],
    ["Lettre de motivation", c.lettre_path],
    ["Diplôme", c.diplome_path],
  ].filter(([, p]) => p);

  return (
    <div className="mx-auto max-w-5xl p-6">
      <div className="mb-4 flex flex-wrap gap-4 text-sm">
        <button onClick={() => navigate(-1)} className="inline-flex items-center gap-1 text-slate-500 hover:text-red-700">
          <ArrowLeft className="h-4 w-4" /> Retour
        </button>
        {c.offre_id && (
          <Link to={`/admin/candidatures/preselection/${c.offre_id}`} className="inline-flex items-center gap-1 text-slate-500 hover:text-red-700">
            <UserSearch className="h-4 w-4" /> Présélection de l'offre
          </Link>
        )}
      </div>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{c.nom}</h1>
          <p className="mt-1 text-slate-600">
            Candidature au poste de <strong>{c.titre_offre || "offre supprimée"}</strong>
            {c.employeur ? ` — ${c.employeur}` : ""}
          </p>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
            <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1 hover:text-red-700"><Mail className="h-4 w-4" />{c.email}</a>
            <a href={`tel:${c.telephone}`} className="inline-flex items-center gap-1 hover:text-red-700"><Phone className="h-4 w-4" />{c.telephone}</a>
            <span>Reçue le {formaterDate(c.date_candidature)}</span>
            {c.code_suivi && <span>Code de suivi : {c.code_suivi}</span>}
          </div>
          {c.lien && (
            <a href={c.lien} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm text-red-700 underline">
              Profil en ligne
            </a>
          )}
        </div>
        <div className="flex flex-col items-end gap-2">
          <select
            value={c.statut || "recue"}
            onChange={(e) => changerStatut(e.target.value)}
            className={`rounded-lg border px-3 py-1.5 text-sm ${STATUTS[c.statut || "recue"]?.className || ""}`}
          >
            {Object.entries(STATUTS).map(([v, { label }]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <button onClick={() => setConvocationOuverte(true)} className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800">
            <CalendarCheck className="h-4 w-4" /> {convocations.some((v) => v.statut_envoi === "envoye") ? "Reconvoquer" : "Convoquer pour un entretien"}
          </button>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        <section className="md:col-span-2 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900">Adéquation avec la fiche de poste</h2>
            {ev && (
              <div className="flex items-center gap-3">
                <ScoreJauge score={ev.score} niveau={ev.niveau} bareme={ev.details?.bareme} />
                <NiveauBadge niveau={ev.niveau} />
                <BadgePropose candidat={ev} />
              </div>
            )}
          </div>
          {!ev ? (
            <p className="text-sm text-slate-500">Analyse indisponible (offre supprimée).</p>
          ) : (
            <div className="space-y-4">
              {ev.details?.synthese && (
                <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700 ring-1 ring-slate-200">{ev.details.synthese}</p>
              )}
              {ev.details?.parcours?.postes?.length > 0 && (
                <div>
                  <p className="mb-1 text-sm font-medium text-slate-800">Postes lus dans le CV</p>
                  <ul className="space-y-1 text-xs text-slate-600">
                    {ev.details.parcours.postes.map((p, i) => (
                      <li key={i} className="flex flex-wrap gap-x-2">
                        <span className="font-medium text-slate-700">{p.intitule || "Poste"}</span>
                        <span>· {Math.round((p.duree_mois / 12) * 10) / 10} an(s)</span>
                        <span>· {p.secteur === "banque" ? "banque" : p.secteur === "microfinance" ? "microfinance" : "hors banque"}{p.etablissement ? ` (${p.etablissement})` : ""}</span>
                        {p.corporate && <span className="text-emerald-700">· clientèle entreprises</span>}
                        {p.management && <span className="text-emerald-700">· encadrement{p.equipe ? ` (${p.equipe})` : ""}</span>}
                        {p.stage && <span className="text-slate-400">· stage</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {criteres.map((cr) => (
                <div key={cr.label}>
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-800">{cr.label}</span>
                    <span className="tabular-nums text-slate-500">{cr.points} / {cr.max}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-red-600" style={{ width: `${(cr.points / cr.max) * 100}%` }} />
                  </div>
                  {(cr.exige || cr.detecte) && (
                    <p className="mt-1 text-xs text-slate-500">
                      {cr.exige && <>Exigé : {cr.exige}. </>}Détecté : {cr.detecte || "non identifié"}{cr.methode && <> ({cr.methode})</>}
                      {cr.domaines_exiges?.length > 0 && <> · Domaines : {cr.domaines_trouves?.length ? cr.domaines_trouves.join(", ") : "non retrouvés"}</>}
                    </p>
                  )}
                  {cr.trouves?.length > 0 && <p className="mt-1 text-xs text-emerald-700">✓ {cr.trouves.join(" · ")}</p>}
                  {cr.manquants?.length > 0 && <p className="mt-0.5 text-xs text-rose-700">✗ {cr.manquants.join(" · ")}</p>}
                </div>
              ))}
              {ev.details?.eliminatoires?.length > 0 && (
                <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
                  <p className="font-semibold">Points bloquants à vérifier</p>
                  <ul className="mt-1 list-disc pl-5">{ev.details.eliminatoires.map((e) => <li key={e}>{e}</li>)}</ul>
                </div>
              )}
              {ev.details?.alertes?.length > 0 && (
                <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  <p className="font-semibold">À vérifier aussi</p>
                  <ul className="mt-1 list-disc pl-5">{ev.details.alertes.map((e) => <li key={e}>{e}</li>)}</ul>
                </div>
              )}
              <p className="text-xs text-slate-400">
                Analyse automatique du {formaterDate(ev.calcule_le)} à partir du CV, de la lettre et du message du candidat. Elle aide au tri et ne remplace pas la lecture du dossier.
              </p>
            </div>
          )}
        </section>

        <div className="space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="mb-3 text-lg font-semibold text-slate-900">Pièces du dossier</h2>
            <ul className="space-y-2">
              {pieces.map(([label, chemin]) => (
                <li key={label}>
                  <a href={`${backendUrl}/${chemin}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm text-slate-700 hover:text-red-700">
                    <FileText className="h-4 w-4" /> {label}
                  </a>
                </li>
              ))}
            </ul>
            {c.commentaire && (
              <div className="mt-4">
                <p className="text-sm font-medium text-slate-700">Message du candidat</p>
                <p className="mt-1 whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{c.commentaire}</p>
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="mb-3 text-lg font-semibold text-slate-900">Convocations</h2>
            {convocations.length === 0 ? (
              <p className="text-sm text-slate-500">Aucune convocation envoyée.</p>
            ) : (
              <ul className="space-y-3">
                {convocations.map((v) => (
                  <li key={v.id} className="text-sm">
                    <p className="font-medium text-slate-800">
                      {formaterDateIso(v.date_entretien)} à {v.heure_entretien}
                      {v.statut_envoi === "echec" && <span className="ml-2 rounded bg-rose-100 px-1.5 py-0.5 text-xs text-rose-700">non envoyée</span>}
                    </p>
                    {v.lieu && <p className="text-slate-600">{v.lieu}</p>}
                    {v.lien_visio && <a href={v.lien_visio} target="_blank" rel="noreferrer" className="break-all text-red-700 underline">{v.lien_visio}</a>}
                    <p className="text-xs text-slate-400">Envoyée le {formaterDate(v.envoye_le)}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {convocationOuverte && (
        <ConvocationModal
          candidature={c}
          poste={c.titre_offre}
          onClose={() => setConvocationOuverte(false)}
          onEnvoyee={() => charger()}
        />
      )}
    </div>
  );
}

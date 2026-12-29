// src/pages/admin/AdminPreselection.jsx
// Présélection automatique : pour une offre, les candidatures sont classées selon leur
// adéquation avec la fiche de poste (diplôme, expérience, compétences, missions, langues).
// Depuis le tableau : voir la candidature, convoquer à un entretien, exporter en Excel,
// envoyer la liste au partenaire, puis saisir la décision finale du client et la
// communiquer aux candidats (statut dans leur espace + e-mail aux non-retenus).
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "react-hot-toast";
import { saveAs } from "file-saver";
import {
  ArrowLeft, ArrowRightLeft, CalendarCheck, Check, ChevronDown, ChevronRight, ClipboardCheck, FileSpreadsheet, Info, Loader2, Lock, RefreshCw, Search, Send, UserSearch, X,
} from "lucide-react";
import api from "@/utils/api";
import { statutLabel, STATUTS } from "@/utils/statutCandidature";
import ConvocationModal from "@/components/admin/preselection/ConvocationModal";
import EnvoiPartenaireModal from "@/components/admin/preselection/EnvoiPartenaireModal";
import DecisionsModal from "@/components/admin/preselection/DecisionsModal";
import { BadgePropose, NIVEAUX, NiveauBadge, ScoreJauge, formaterDate, formaterDateIso, messageErreur } from "@/components/admin/preselection/ui";

const backendUrl = import.meta.env.VITE_API_URL || "/backend";

function Detail({ details }) {
  const criteres = Object.values(details?.criteres || {});
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <div className="md:col-span-2 space-y-2">
        {details?.synthese && <p className="rounded-lg bg-white p-3 text-sm text-slate-700 ring-1 ring-slate-200">{details.synthese}</p>}
        {criteres.map((c) => (
          <div key={c.label} className="text-sm">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">{c.label}</span>
              <span className="tabular-nums text-slate-500">{c.points} / {c.max}</span>
            </div>
            {(c.exige || c.detecte) && (
              <p className="text-xs text-slate-500">
                {c.exige && <>Exigé : {c.exige}. </>}
                Détecté : {c.detecte || "non identifié"}
                {c.methode && <> ({c.methode})</>}
              </p>
            )}
            {c.trouves?.length > 0 && <p className="text-xs text-emerald-700">✓ {c.trouves.join(" · ")}</p>}
            {c.manquants?.length > 0 && <p className="text-xs text-rose-700">✗ {c.manquants.join(" · ")}</p>}
          </div>
        ))}
      </div>
      <div className="space-y-2 text-xs">
        {details?.eliminatoires?.length > 0 && (
          <div className="rounded-lg bg-rose-50 p-3 text-rose-800">
            <p className="mb-1 font-semibold">Points bloquants à vérifier</p>
            <ul className="list-disc space-y-0.5 pl-4">{details.eliminatoires.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}
        {details?.alertes?.length > 0 && (
          <div className="rounded-lg bg-amber-50 p-3 text-amber-800">
            <p className="mb-1 font-semibold">À vérifier aussi</p>
            <ul className="list-disc space-y-0.5 pl-4">{details.alertes.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}
        {details?.certifications_trouvees?.length > 0 && (
          <div className="rounded-lg bg-emerald-50 p-3 text-emerald-800">
            <p className="mb-1 font-semibold">Certifications utiles</p>
            {details.certifications_trouvees.join(" · ")}
          </div>
        )}
      </div>
    </div>
  );
}

// Décision du client sur une candidature : saisie tant qu'elle n'a pas été communiquée,
// puis affichée verrouillée avec l'état de l'e-mail.
function CelluleDecision({ candidat, enCours, onChoisir }) {
  const d = candidat.decision_client;
  if (candidat.decision_finalisee_le) {
    return (
      <div className="text-xs">
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${d === "retenu" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}`}>
          <Lock className="h-3 w-3" /> {d === "retenu" ? "Retenu" : "Non retenu"}
        </span>
        <p className="mt-1 text-slate-500">Communiqué le {formaterDate(candidat.decision_finalisee_le)}</p>
        {candidat.email_decision_envoye_le ? (
          <p className="text-slate-500">Message envoyé le {formaterDate(candidat.email_decision_envoye_le)}</p>
        ) : (
          <p className="text-rose-700" title={candidat.email_decision_erreur || ""}>Message non parti, à renvoyer</p>
        )}
      </div>
    );
  }
  const bouton = (valeur, libelle, Icone, actif) => (
    <button
      type="button"
      disabled={enCours}
      onClick={() => onChoisir(d === valeur ? null : valeur)}
      aria-pressed={d === valeur}
      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium ring-1 disabled:opacity-60 ${d === valeur ? actif : "bg-white text-slate-600 ring-slate-300 hover:bg-slate-50"}`}
    >
      <Icone className="h-3.5 w-3.5" /> {libelle}
    </button>
  );
  return (
    <div className="flex flex-col items-start gap-1">
      {bouton("retenu", "Retenu", Check, "bg-emerald-600 text-white ring-emerald-600")}
      {bouton("non_retenu", "Non retenu", X, "bg-rose-600 text-white ring-rose-600")}
    </div>
  );
}

export default function AdminPreselection() {
  const { offreId } = useParams();
  const navigate = useNavigate();
  const [offres, setOffres] = useState([]);
  const [donnees, setDonnees] = useState(null);
  const [chargement, setChargement] = useState(false);
  const [recalcul, setRecalcul] = useState(false);
  const [filtreNiveau, setFiltreNiveau] = useState("");
  const [filtreStatut, setFiltreStatut] = useState("");
  const [recherche, setRecherche] = useState("");
  const [selection, setSelection] = useState(new Set());
  const [ouverts, setOuverts] = useState(new Set());
  const [aConvoquer, setAConvoquer] = useState(null);
  const [envoiOuvert, setEnvoiOuvert] = useState(false);
  const [exportEnCours, setExportEnCours] = useState(false);
  const [transfertEnCours, setTransfertEnCours] = useState(false);
  const [filtreDecision, setFiltreDecision] = useState("");
  const [decisionEnCours, setDecisionEnCours] = useState(null);
  const [finalisationOuverte, setFinalisationOuverte] = useState(false);

  useEffect(() => {
    api.get("/candidatures/preselection/offres")
      .then(({ data }) => {
        setOffres(data.offres || []);
        if (!offreId) {
          const premiere = (data.offres || []).find((o) => o.nb_candidatures > 0);
          if (premiere) navigate(`/admin/candidatures/preselection/${premiere.id}`, { replace: true });
        }
      })
      .catch((err) => toast.error(messageErreur(err, "Impossible de charger les offres.")));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const charger = useCallback(async () => {
    if (!offreId) return;
    setChargement(true);
    setSelection(new Set());
    try {
      const { data } = await api.get(`/candidatures/preselection/offres/${offreId}`, { timeout: 120000 });
      setDonnees(data);
    } catch (err) {
      setDonnees(null);
      toast.error(messageErreur(err, "Impossible de charger le classement."));
    } finally {
      setChargement(false);
    }
  }, [offreId]);

  useEffect(() => {
    charger();
  }, [charger]);

  const recalculer = async () => {
    setRecalcul(true);
    try {
      const { data } = await api.post(`/candidatures/preselection/offres/${offreId}/recalculer`, {}, { timeout: 180000 });
      setDonnees((d) => ({ ...d, candidats: data.candidats }));
      toast.success(`${data.recalcules} candidature(s) réévaluée(s).`);
    } catch (err) {
      toast.error(messageErreur(err, "Recalcul impossible."));
    } finally {
      setRecalcul(false);
    }
  };

  const candidats = donnees?.candidats || [];
  const stats = useMemo(() => {
    const s = { total: candidats.length, convoques: 0 };
    for (const k of Object.keys(NIVEAUX)) s[k] = 0;
    for (const c of candidats) {
      if (c.niveau) s[c.niveau] += 1;
      if (c.statut === "entretien") s.convoques += 1;
    }
    return s;
  }, [candidats]);

  const visibles = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return candidats
      .map((c, i) => ({ ...c, rang: i + 1 }))
      .filter((c) => !filtreNiveau || c.niveau === filtreNiveau)
      .filter((c) => !filtreStatut || (c.statut || "recue") === filtreStatut)
      .filter((c) => !filtreDecision || (c.decision_client || "aucune") === filtreDecision)
      .filter((c) => !q || [c.nom, c.email, c.telephone].some((v) => String(v || "").toLowerCase().includes(q)));
  }, [candidats, filtreNiveau, filtreStatut, filtreDecision, recherche]);

  // Décision du client
  const dec = useMemo(() => {
    const s = { retenus: 0, non_retenus: 0, sans: 0, aCommuniquer: 0, emailsEnEchec: 0 };
    for (const c of candidats) {
      if (c.decision_client === "retenu") s.retenus += 1;
      else if (c.decision_client === "non_retenu") s.non_retenus += 1;
      else s.sans += 1;
      if (c.decision_client && !c.decision_finalisee_le) s.aCommuniquer += 1;
      if (c.decision_client && c.decision_finalisee_le && !c.email_decision_envoye_le) s.emailsEnEchec += 1;
    }
    return s;
  }, [candidats]);

  const choisirDecision = async (candidat, decision) => {
    setDecisionEnCours(candidat.id);
    const avant = candidat.decision_client || null;
    setDonnees((d) => ({ ...d, candidats: d.candidats.map((c) => (c.id === candidat.id ? { ...c, decision_client: decision } : c)) }));
    try {
      await api.patch(`/candidatures/preselection/offres/${offreId}/decisions`, { decisions: [{ id: candidat.id, decision }] });
    } catch (err) {
      setDonnees((d) => ({ ...d, candidats: d.candidats.map((c) => (c.id === candidat.id ? { ...c, decision_client: avant } : c)) }));
      toast.error(messageErreur(err, "Décision non enregistrée."));
    } finally {
      setDecisionEnCours(null);
    }
  };

  const basculer = (setter, id) =>
    setter((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const toutCoche = visibles.length > 0 && visibles.every((c) => selection.has(c.id));
  const cocherTout = () => setSelection(toutCoche ? new Set() : new Set(visibles.map((c) => c.id)));
  // L'export porte sur la sélection, sinon sur les candidats affichés (filtres appliqués)
  const idsExport = selection.size ? [...selection] : visibles.map((c) => c.id);

  const exporter = async () => {
    if (!idsExport.length) return toast.error("Aucun candidat à exporter.");
    setExportEnCours(true);
    try {
      const res = await api.get(`/candidatures/preselection/offres/${offreId}/export`, {
        params: { ids: idsExport.join(",") },
        responseType: "blob",
        timeout: 120000,
      });
      const nom = /filename="([^"]+)"/.exec(res.headers["content-disposition"] || "")?.[1] || "preselection.xlsx";
      saveAs(res.data, nom);
    } catch (err) {
      toast.error("Erreur lors de l'export Excel.");
    } finally {
      setExportEnCours(false);
    }
  };

  const rb = donnees?.recrutbank;
  // Candidatures concernées : reçues depuis la mise en place de l'API RecrutBank
  const concernee = (c) => !rb?.depuis || new Date(c.date_candidature) >= new Date(rb.depuis);
  const candidatsRb = rb ? candidats.filter(concernee) : [];
  const nbTransferees = candidatsRb.filter((c) => rb.transferts[c.id]?.statut === "envoye").length;
  const nbATransferer = candidatsRb.length - nbTransferees;

  const transfererRecrutbank = async () => {
    setTransfertEnCours(true);
    try {
      const { data } = await api.post(`/candidatures/preselection/offres/${offreId}/transferer-recrutbank`, {}, { timeout: 600000 });
      setDonnees((d) => ({ ...d, recrutbank: data.recrutbank }));
      (data.bilan?.echec ? toast.error : toast.success)(data.message);
    } catch (err) {
      toast.error(messageErreur(err, "Transfert impossible."));
    } finally {
      setTransfertEnCours(false);
    }
  };

  const apresConvocation = (candidatureId, data) => {
    setDonnees((d) => ({
      ...d,
      candidats: d.candidats.map((c) =>
        c.id === candidatureId ? { ...c, statut: "entretien", derniere_convocation: data.convocation } : c
      ),
    }));
  };

  const offre = donnees?.offre;

  return (
    <div className="p-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to="/admin/candidatures" className="mb-2 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-red-700">
            <ArrowLeft className="h-4 w-4" /> Toutes les candidatures
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900">
            <UserSearch className="h-6 w-6 text-red-700" /> Présélection des candidatures
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            Classement automatique : le parcours lu dans le CV (postes, secteur, encadrement, résultats) est comparé à la fiche de poste ou à la grille du client.
            C'est une aide au tri : aucune candidature n'est écartée automatiquement, la décision reste celle du recruteur.
          
            {donnees?.grille && <span className="mt-1 block font-medium text-slate-700">Grille appliquée : {donnees.grille.libelle} (note sur {donnees.grille.max}).</span>}
          </p>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="min-w-[280px] flex-1">
          <label className="mb-1 block text-xs font-medium uppercase tracking-wider text-slate-500">Offre</label>
          <select
            value={offreId || ""}
            onChange={(e) => e.target.value && navigate(`/admin/candidatures/preselection/${e.target.value}`)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">Choisir une offre…</option>
            {offres.map((o) => (
              <option key={o.id} value={o.id}>
                {o.titre}{o.employeur ? ` — ${o.employeur}` : ""} ({o.nb_candidatures} candidature{o.nb_candidatures > 1 ? "s" : ""})
              </option>
            ))}
          </select>
        </div>
        {offreId && (
          <button onClick={recalculer} disabled={recalcul || chargement} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-60" title="Relire les CV et recalculer les scores">
            <RefreshCw className={`h-4 w-4 ${recalcul ? "animate-spin" : ""}`} /> Recalculer
          </button>
        )}
      </div>

      {!offreId ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">
          Choisissez une offre pour afficher le classement de ses candidatures.
        </div>
      ) : chargement && !donnees ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white p-10 text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin" /> Analyse des candidatures en cours (lecture des CV)…
        </div>
      ) : donnees ? (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {[
              ["Candidatures", stats.total, "text-slate-900", ""],
              ["Entretien prioritaire", stats.tres_bon, "text-emerald-700", "tres_bon"],
              ["Réserve", stats.bon, "text-sky-700", "bon"],
              ["À examiner", stats.a_examiner, "text-amber-700", "a_examiner"],
              ["Peu adaptés", stats.peu_adapte, "text-rose-700", "peu_adapte"],
              ["Lecture manuelle", stats.manuel, "text-slate-600", "manuel"],
              ["Convoqués", stats.convoques, "text-red-700", ""],
            ].map(([label, valeur, couleur, niveau]) => (
              <button
                key={label}
                onClick={() => niveau && setFiltreNiveau((f) => (f === niveau ? "" : niveau))}
                className={`rounded-xl border bg-white p-4 text-left shadow-sm ${filtreNiveau && filtreNiveau === niveau ? "border-red-400 ring-1 ring-red-300" : "border-slate-200"} ${niveau ? "hover:border-slate-300" : "cursor-default"}`}
              >
                <p className={`text-2xl font-bold tabular-nums ${couleur}`}>{valeur}</p>
                <p className="text-xs text-slate-500">{label}</p>
              </button>
            ))}
          </div>

          {rb && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
              <p>
                <strong>Centralisation RecrutBank :</strong> chaque candidature reçue pour cette offre est aussi transmise au portail
                recrutment.onrender.com (poste « {rb.poste} »). {nbTransferees}/{candidatsRb.length} transférée(s)
                {candidatsRb.length < candidats.length && <> ({candidats.length - candidatsRb.length} antérieure(s) à la mise en place de l'API, non transférée(s))</>}.
              </p>
              {nbATransferer > 0 && (
                <button onClick={transfererRecrutbank} disabled={transfertEnCours} className="inline-flex items-center gap-2 rounded-lg bg-sky-700 px-3 py-1.5 font-medium text-white hover:bg-sky-800 disabled:opacity-60">
                  {transfertEnCours ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRightLeft className="h-4 w-4" />}
                  Transférer les {nbATransferer} restante(s)
                </button>
              )}
            </div>
          )}

          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-sm">
            <p className="text-slate-700">
              <ClipboardCheck className="mr-1 inline h-4 w-4 text-red-700" />
              <strong>Décision du client :</strong>{" "}
              <span className="text-emerald-700">{dec.retenus} retenu(s)</span> ·{" "}
              <span className="text-rose-700">{dec.non_retenus} non retenu(s)</span> ·{" "}
              <span className="text-slate-500">{dec.sans} sans décision</span>
              <span className="block text-xs text-slate-500">
                Le statut final ne dépend que du choix du client, saisi ici. Rien n'est visible par les candidats tant que le compte validateur
                ({(donnees?.validation?.validateurs || ["contact@cdotchad.com"]).join(", ")}) n'a pas validé la sélection.
              </span>
            </p>
            {(dec.aCommuniquer > 0 || dec.emailsEnEchec > 0 || (dec.sans > 0 && dec.retenus + dec.non_retenus > 0)) && (
              <button
                onClick={() => setFinalisationOuverte(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-3 py-1.5 font-medium text-white hover:bg-red-800 disabled:opacity-60"
              >
                <Send className="h-4 w-4" />
                {donnees?.validation && !donnees.validation.peut_valider
                  ? "Aperçu des messages…"
                  : dec.emailsEnEchec > 0 && dec.aCommuniquer === 0
                    ? `Renvoyer ${dec.emailsEnEchec} message(s)`
                    : "Valider la sélection…"}
              </button>
            )}
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Nom, e-mail, téléphone…" className="w-60 rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-sm" />
            </div>
            <select value={filtreNiveau} onChange={(e) => setFiltreNiveau(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">Toutes les appréciations</option>
              {Object.entries(NIVEAUX).map(([k, n]) => <option key={k} value={k}>{n.label}</option>)}
            </select>
            <select value={filtreStatut} onChange={(e) => setFiltreStatut(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">Tous les statuts</option>
              {Object.entries(STATUTS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
            </select>
            <select value={filtreDecision} onChange={(e) => setFiltreDecision(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">Toutes les décisions</option>
              <option value="retenu">Retenus</option>
              <option value="non_retenu">Non retenus</option>
              <option value="aucune">Sans décision</option>
            </select>
            <div className="ml-auto flex flex-wrap gap-2">
              <button onClick={exporter} disabled={exportEnCours || !idsExport.length} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-60">
                {exportEnCours ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
                Extraire en Excel ({idsExport.length})
              </button>
              <button onClick={() => setEnvoiOuvert(true)} disabled={!idsExport.length} className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60">
                <Send className="h-4 w-4" /> Envoyer au partenaire ({idsExport.length})
              </button>
            </div>
          </div>
          <p className="mb-3 flex items-center gap-1 text-xs text-slate-500">
            <Info className="h-3.5 w-3.5" />
            {selection.size
              ? `${selection.size} candidat(s) coché(s) : l'export et l'envoi porteront sur eux.`
              : "Cochez des candidats pour n'exporter qu'eux ; sinon l'export porte sur la liste affichée."}
          </p>

          {visibles.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-slate-500">
              {candidats.length ? "Aucune candidature ne correspond aux filtres." : "Aucune candidature reçue pour cette offre sur le site."}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-3"><input type="checkbox" checked={toutCoche} onChange={cocherTout} aria-label="Tout cocher" /></th>
                    <th className="px-3 py-3 font-semibold">Rang</th>
                    <th className="px-3 py-3 font-semibold">Candidat</th>
                    <th className="px-3 py-3 font-semibold">Score</th>
                    <th className="px-3 py-3 font-semibold">Appréciation</th>
                    <th className="px-3 py-3 font-semibold">Synthèse du parcours</th>
                    <th className="px-3 py-3 font-semibold">Statut</th>
                    <th className="px-3 py-3 font-semibold">Décision du client</th>
                    <th className="px-3 py-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibles.map((c) => {
                    const cr = c.details?.criteres || {};
                    const ouvert = ouverts.has(c.id);
                    const nbAlertes = (c.details?.eliminatoires?.length || 0) + (c.details?.alertes?.length || 0);
                    return (
                      <Fragment key={c.id}>
                        <tr className={`border-t border-slate-100 align-top ${selection.has(c.id) ? "bg-red-50/40" : "hover:bg-slate-50"}`}>
                          <td className="px-3 py-3"><input type="checkbox" checked={selection.has(c.id)} onChange={() => basculer(setSelection, c.id)} aria-label={`Cocher ${c.nom}`} /></td>
                          <td className="px-3 py-3 font-semibold tabular-nums text-slate-500">{c.rang}</td>
                          <td className="px-3 py-3">
                            <button onClick={() => basculer(setOuverts, c.id)} className="flex items-start gap-1 text-left">
                              {ouvert ? <ChevronDown className="mt-0.5 h-4 w-4 text-slate-400" /> : <ChevronRight className="mt-0.5 h-4 w-4 text-slate-400" />}
                              <span>
                                <span className="font-medium text-slate-900">{c.nom}</span>
                                <span className="block text-xs text-slate-500">{c.email} · {c.telephone}</span>
                                <span className="block text-xs text-slate-400">Reçue le {formaterDate(c.date_candidature)}</span>
                              </span>
                            </button>
                          </td>
                          <td className="px-3 py-3"><ScoreJauge score={c.score} niveau={c.niveau} bareme={c.details?.bareme} /></td>
                          <td className="px-3 py-3">
                            <NiveauBadge niveau={c.niveau} />
                            <div><BadgePropose candidat={c} /></div>
                          </td>
                          <td className="px-3 py-3 max-w-md text-xs text-slate-600">
                            {c.details?.synthese ? (
                              <p className="line-clamp-3" title={c.details.synthese}>{c.details.synthese}</p>
                            ) : (
                              <>
                                {cr.diplome && <div>Diplôme : {cr.diplome.detecte || "non identifié"}</div>}
                                {cr.experience && <div>Expérience : {cr.experience.detecte || "non déterminée"}</div>}
                              </>
                            )}
                            {nbAlertes > 0 && (
                              <button onClick={() => basculer(setOuverts, c.id)} className="mt-0.5 font-medium text-amber-700 hover:underline">
                                {nbAlertes} point(s) à vérifier
                              </button>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <span className={`inline-block rounded-full px-2 py-0.5 text-xs ${STATUTS[c.statut || "recue"]?.className || ""}`}>{statutLabel(c.statut || "recue")}</span>
                            {c.derniere_convocation && (
                              <p className="mt-1 text-xs text-slate-500">
                                Entretien le {formaterDateIso(c.derniere_convocation.date_entretien)} à {c.derniere_convocation.heure_entretien}
                              </p>
                            )}
                            {rb && (() => {
                              const t = rb.transferts[c.id];
                              if (!concernee(c)) return <p className="mt-1 text-xs text-slate-400">RecrutBank : non concernée (avant l'API)</p>;
                              if (t?.statut === "envoye" && !t.numero_dossier && /^Déjà présente/.test(t.erreur || ""))
                                return <p className="mt-1 text-xs text-sky-700" title={t.erreur}>RecrutBank : déjà présente</p>;
                              if (t?.statut === "envoye") return <p className="mt-1 text-xs text-sky-700">RecrutBank : dossier {t.numero_dossier || "transmis"}</p>;
                              if (t?.statut === "echec")
                                return (
                                  <p className="mt-1 text-xs text-rose-700" title={t.erreur || ""}>
                                    RecrutBank : échec du transfert
                                    {t.erreur && <span className="block text-[11px] text-rose-600/80">{t.erreur.replace(/^RecrutBank a refusé la candidature /, "")}</span>}
                                  </p>
                                );
                              return <p className="mt-1 text-xs text-slate-400">RecrutBank : en attente</p>;
                            })()}
                          </td>
                          <td className="px-3 py-3">
                            <CelluleDecision candidat={c} enCours={decisionEnCours === c.id} onChoisir={(v) => choisirDecision(c, v)} />
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex flex-col items-end gap-1.5 whitespace-nowrap">
                              <Link to={`/admin/candidature/detail/${c.id}`} className="text-sm font-medium text-slate-700 hover:text-red-700">
                                Voir la candidature
                              </Link>
                              <button
                                onClick={() => setAConvoquer(c)}
                                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium ${c.derniere_convocation ? "border border-slate-300 text-slate-700 hover:bg-slate-50" : "bg-red-700 text-white hover:bg-red-800"}`}
                              >
                                <CalendarCheck className="h-3.5 w-3.5" />
                                {c.derniere_convocation ? "Reconvoquer" : "Convoquer pour un entretien"}
                              </button>
                              <span className="flex gap-2 text-xs">
                                {c.cv_path && <a href={`${backendUrl}/${c.cv_path}`} target="_blank" rel="noreferrer" className="text-slate-500 underline hover:text-slate-900">CV</a>}
                                {c.lettre_path && <a href={`${backendUrl}/${c.lettre_path}`} target="_blank" rel="noreferrer" className="text-slate-500 underline hover:text-slate-900">Lettre</a>}
                                {c.diplome_path && <a href={`${backendUrl}/${c.diplome_path}`} target="_blank" rel="noreferrer" className="text-slate-500 underline hover:text-slate-900">Diplôme</a>}
                              </span>
                            </div>
                          </td>
                        </tr>
                        {ouvert && (
                          <tr className="border-t border-slate-100 bg-slate-50/60">
                            <td colSpan={9} className="px-6 py-4"><Detail details={c.details} /></td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : null}

      {aConvoquer && (
        <ConvocationModal
          candidature={aConvoquer}
          poste={offre?.titre}
          onClose={() => setAConvoquer(null)}
          onEnvoyee={(data) => apresConvocation(aConvoquer.id, data)}
        />
      )}
      {finalisationOuverte && offre && (
        <DecisionsModal offre={offre} onClose={() => setFinalisationOuverte(false)} onFinalisee={() => charger()} />
      )}
      {envoiOuvert && offre && (
        <EnvoiPartenaireModal
          offre={offre}
          ids={idsExport}
          nbCandidats={idsExport.length}
          emailPartenaire={donnees?.email_partenaire}
          onClose={() => setEnvoiOuvert(false)}
        />
      )}
    </div>
  );
}

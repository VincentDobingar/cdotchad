// src/components/admin/preselection/ui.jsx
// Petits éléments d'affichage partagés par la présélection (badge d'appréciation, jauge de score).

export const NIVEAUX = {
  tres_bon: { label: "Entretien prioritaire", className: "bg-emerald-100 text-emerald-800 ring-emerald-200", barre: "bg-emerald-500" },
  bon: { label: "Réserve", className: "bg-sky-100 text-sky-800 ring-sky-200", barre: "bg-sky-500" },
  a_examiner: { label: "À examiner", className: "bg-amber-100 text-amber-800 ring-amber-200", barre: "bg-amber-500" },
  peu_adapte: { label: "Peu adapté", className: "bg-rose-100 text-rose-800 ring-rose-200", barre: "bg-rose-400" },
  manuel: { label: "À examiner manuellement", className: "bg-slate-100 text-slate-700 ring-slate-200", barre: "bg-slate-400" },
};

export function NiveauBadge({ niveau }) {
  const n = NIVEAUX[niveau];
  if (!n) return <span className="text-xs text-slate-400">Non évalué</span>;
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${n.className}`}>
      {n.label}
    </span>
  );
}

// Note sur le barème du client (ex. 11/14) quand l'offre en a un, sinon score sur 100
export function ScoreJauge({ score, niveau, bareme }) {
  if (score === null || score === undefined) return <span className="text-slate-400">—</span>;
  const n = NIVEAUX[niveau];
  const texte = bareme ? `${bareme.note}/${bareme.max}` : score;
  return (
    <div className="flex items-center gap-2 min-w-[120px]" title={bareme ? `Note : ${bareme.note} sur ${bareme.max}` : `Score d'adéquation : ${score}/100`}>
      <span className={`${bareme ? "w-11" : "w-8"} text-right font-semibold tabular-nums text-slate-900`}>{texte}</span>
      <div className="h-2 flex-1 rounded-full bg-slate-100 overflow-hidden">
        <div className={`h-full rounded-full ${n?.barre || "bg-slate-400"}`} style={{ width: `${score}%` }} />
      </div>
    </div>
  );
}

export function formaterDate(valeur, options = {}) {
  if (!valeur) return "";
  const d = new Date(valeur);
  if (Number.isNaN(d.getTime())) return String(valeur);
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", ...options });
}

// « 2026-12-15 » sans décalage de fuseau
export function formaterDateIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : formaterDate(iso);
}

export function messageErreur(err, defaut = "Une erreur est survenue.") {
  return err?.response?.data?.error || err?.message || defaut;
}

// Badge « proposé pour l'entretien » (relatif : meilleurs dossiers reçus, faute de profils
// au niveau « Entretien prioritaire »)
export function BadgePropose({ candidat }) {
  if (!candidat?.propose_entretien) return null;
  return (
    <span
      className="mt-1 inline-flex whitespace-nowrap rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 ring-1 ring-red-200"
      title={candidat.propose_relatif ? "Proposé parmi les meilleurs dossiers reçus, faute de candidats au niveau « Entretien prioritaire »." : undefined}
    >
      {candidat.propose_relatif ? "Proposé · meilleurs dossiers" : "Proposé pour l'entretien"}
    </span>
  );
}

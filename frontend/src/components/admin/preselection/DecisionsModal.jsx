// src/components/admin/preselection/DecisionsModal.jsx
// Validation de la sélection d'une offre selon la décision du client.
// Seul le compte validateur (contact@cdotchad.com par défaut) ou un superadmin peut
// valider : statut visible dans l'espace candidat + e-mail à chaque candidat
// (« retenu » ou « non retenu »). Les autres administrateurs voient l'aperçu et
// peuvent envoyer un message de test.
import { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { CheckCircle2, FlaskConical, Loader2, Lock, MailX, X } from "lucide-react";
import api from "@/utils/api";
import { messageErreur } from "./ui";

export default function DecisionsModal({ offre, onClose, onFinalisee }) {
  const [sansDecisionNonRetenus, setSansDecisionNonRetenus] = useState(false);
  const [confirme, setConfirme] = useState(false);
  const [apercu, setApercu] = useState(null);
  const [onglet, setOnglet] = useState("retenu");
  const [chargement, setChargement] = useState(true);
  const [envoi, setEnvoi] = useState(false);
  const [adresseTest, setAdresseTest] = useState("");
  const [testEnCours, setTestEnCours] = useState(false);

  useEffect(() => {
    let actif = true;
    setChargement(true);
    api
      .post(`/candidatures/preselection/offres/${offre.id}/decisions/apercu`, { sansDecisionNonRetenus })
      .then(({ data }) => actif && setApercu(data))
      .catch((err) => actif && toast.error(messageErreur(err, "Aperçu indisponible.")))
      .finally(() => actif && setChargement(false));
    return () => {
      actif = false;
    };
  }, [offre.id, sansDecisionNonRetenus]);

  const d = apercu?.decisions;
  const nbEmails = apercu?.emails_a_envoyer ?? 0;
  const peutValider = Boolean(apercu?.peut_valider);
  const exemple = apercu?.exemples?.[onglet];

  const finaliser = async () => {
    setEnvoi(true);
    try {
      const { data, status } = await api.post(
        `/candidatures/preselection/offres/${offre.id}/decisions/finaliser`,
        { confirmer: true, sansDecisionNonRetenus },
        { timeout: 600000 }
      );
      (status === 207 ? toast.error : toast.success)(data.message, { duration: 7000 });
      onFinalisee?.(data);
      onClose();
    } catch (err) {
      toast.error(messageErreur(err, "Validation impossible."));
    } finally {
      setEnvoi(false);
    }
  };

  const envoyerTest = async () => {
    setTestEnCours(true);
    try {
      const { data } = await api.post(`/candidatures/preselection/offres/${offre.id}/decisions/test`, { destinataire: adresseTest.trim() || undefined });
      toast.success(data.message, { duration: 6000 });
    } catch (err) {
      toast.error(messageErreur(err, "Envoi du test impossible."));
    } finally {
      setTestEnCours(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="titre-decisions">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="titre-decisions" className="text-lg font-semibold text-slate-900">Valider la sélection et prévenir les candidats</h2>
            <p className="text-sm text-slate-500">{offre.titre}{offre.employeur ? ` — ${offre.employeur}` : ""}</p>
          </div>
          <button onClick={onClose} disabled={envoi} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Fermer">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-6 py-5">
          {chargement && !apercu ? (
            <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Préparation…</p>
          ) : d ? (
            <>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="rounded-xl bg-emerald-50 p-3"><p className="text-2xl font-bold text-emerald-700">{d.retenus}</p><p className="text-xs text-emerald-800">Retenu(s)</p></div>
                <div className="rounded-xl bg-rose-50 p-3"><p className="text-2xl font-bold text-rose-700">{d.non_retenus}</p><p className="text-xs text-rose-800">Non retenu(s)</p></div>
                <div className="rounded-xl bg-slate-50 p-3"><p className="text-2xl font-bold text-slate-700">{d.sans_decision}</p><p className="text-xs text-slate-600">Sans décision</p></div>
              </div>

              <ul className="space-y-1.5 text-sm text-slate-700">
                <li className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />Les candidats retenus verront le statut « Retenue » dans leur espace et recevront le message d'annonce de leur sélection.</li>
                <li className="flex gap-2"><MailX className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />Les candidats non retenus verront le statut « Non retenue » et recevront le message de non-sélection.</li>
              </ul>

              {d.sans_decision > 0 && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <input type="checkbox" className="mt-1" checked={sansDecisionNonRetenus} onChange={(e) => setSansDecisionNonRetenus(e.target.checked)} />
                  <span>
                    Considérer les <strong>{d.sans_decision}</strong> candidat(s) sans décision comme <strong>non retenus</strong>.
                    <span className="block text-xs text-amber-800/80">Sinon, ils restent en attente : leur statut ne change pas et ils ne reçoivent rien.</span>
                  </span>
                </label>
              )}

              <div className="rounded-xl border border-slate-200">
                <div className="flex border-b border-slate-200 text-sm">
                  {[["retenu", `Message « retenu »${apercu.emails_retenus ? ` (${apercu.emails_retenus})` : ""}`], ["non_retenu", `Message « non retenu »${apercu.emails_non_retenus ? ` (${apercu.emails_non_retenus})` : ""}`]].map(([k, l]) => (
                    <button key={k} type="button" onClick={() => setOnglet(k)} className={`flex-1 px-4 py-2 font-medium ${onglet === k ? "border-b-2 border-red-700 text-red-700" : "text-slate-500 hover:text-slate-800"}`}>{l}</button>
                  ))}
                </div>
                {exemple && (
                  <>
                    <p className="bg-slate-50 px-4 py-2 text-xs text-slate-500">Objet : <strong className="text-slate-700">{exemple.sujet}</strong> · personnalisé pour chaque candidat</p>
                    <pre className="max-h-60 overflow-y-auto whitespace-pre-wrap px-4 py-3 font-sans text-sm text-slate-700">{exemple.texte}</pre>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
                <FlaskConical className="h-4 w-4 text-slate-500" />
                <input
                  value={adresseTest}
                  onChange={(e) => setAdresseTest(e.target.value)}
                  placeholder="Adresse de test (par défaut : celle de votre compte)"
                  className="min-w-[220px] flex-1 rounded-md border border-slate-300 px-2 py-1 text-sm"
                />
                <button type="button" onClick={envoyerTest} disabled={testEnCours} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-60">
                  {testEnCours && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Envoyer les 2 messages en test
                </button>
              </div>

              {peutValider ? (
                <label className="flex items-start gap-2 text-sm text-slate-700">
                  <input type="checkbox" className="mt-1" checked={confirme} onChange={(e) => setConfirme(e.target.checked)} />
                  <span>Je valide ces décisions, qui sont <strong>celles du client</strong>. Une fois communiquées, elles ne peuvent plus être modifiées depuis cette page.</span>
                </label>
              ) : (
                <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                  La validation est réservée au compte validateur ({(apercu.validateurs || []).join(", ")}). Vous pouvez préparer les décisions et envoyer un test ; il les validera depuis son compte.
                </p>
              )}
            </>
          ) : null}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
          <button onClick={onClose} disabled={envoi} className="rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">{peutValider ? "Annuler" : "Fermer"}</button>
          {peutValider && (
            <button
              onClick={finaliser}
              disabled={!confirme || envoi || chargement || !d}
              className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60"
            >
              {envoi && <Loader2 className="h-4 w-4 animate-spin" />}
              {nbEmails > 0 ? `Valider et envoyer ${nbEmails} message(s)` : "Valider la sélection"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

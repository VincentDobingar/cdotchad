// src/components/admin/preselection/ConvocationModal.jsx
// Formulaire de convocation à un entretien : poste, nom et prénom du candidat, date, heure,
// lieu, lien Zoom (ou autre). L'aperçu montre le message exact qui partira depuis
// infos@cdotchad.com ; l'envoi passe le statut de la candidature à « Entretien ».
import { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { Loader2, Mail, X, Eye, Pencil } from "lucide-react";
import api from "@/utils/api";
import { messageErreur } from "./ui";

const aujourdhui = () => new Date().toISOString().slice(0, 10);

export default function ConvocationModal({ candidature, poste, onClose, onEnvoyee }) {
  const [form, setForm] = useState({
    poste: poste || "",
    nom_candidat: candidature?.nom || "",
    date: "",
    heure: "10:00",
    lieu: "",
    lien_visio: "",
    message_complementaire: "",
  });
  const [erreurs, setErreurs] = useState({});
  const [apercu, setApercu] = useState(null);
  const [chargement, setChargement] = useState(false);

  useEffect(() => {
    const echap = (e) => e.key === "Escape" && !chargement && onClose();
    window.addEventListener("keydown", echap);
    return () => window.removeEventListener("keydown", echap);
  }, [chargement, onClose]);

  if (!candidature) return null;

  const maj = (e) => {
    setForm((f) => ({ ...f, [e.target.name]: e.target.value }));
    setErreurs((er) => ({ ...er, [e.target.name]: undefined }));
  };

  const appeler = async (url) => {
    setChargement(true);
    setErreurs({});
    try {
      const { data } = await api.post(url, form);
      return data;
    } catch (err) {
      setErreurs(err?.response?.data?.erreurs || {});
      toast.error(messageErreur(err, "Envoi impossible."));
      return null;
    } finally {
      setChargement(false);
    }
  };

  const voirApercu = async () => {
    const data = await appeler(`/candidatures/${candidature.id}/convocation/apercu`);
    if (data) setApercu(data);
  };

  const envoyer = async () => {
    const data = await appeler(`/candidatures/${candidature.id}/convocation`);
    if (data) {
      toast.success(data.message || "Convocation envoyée.");
      onEnvoyee?.(data);
      onClose();
    }
  };

  const champ = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-red-500 focus:outline-none focus:ring-1 focus:ring-red-500";
  const Erreur = ({ nom }) => (erreurs[nom] ? <p className="mt-1 text-xs text-red-600">{erreurs[nom]}</p> : null);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="titre-convocation">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-2xl bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="titre-convocation" className="text-lg font-semibold text-slate-900">Convoquer à un entretien</h2>
            <p className="text-sm text-slate-500">
              Le message sera envoyé à <strong>{candidature.email}</strong> depuis infos@cdotchad.com.
            </p>
          </div>
          <button onClick={onClose} disabled={chargement} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Fermer">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5">
          {apercu ? (
            <div className="space-y-3">
              <div className="rounded-lg bg-slate-50 px-4 py-3 text-sm">
                <p><span className="text-slate-500">De :</span> CDO Consulting Tchad – Recrutement &lt;{apercu.expediteur}&gt;</p>
                <p><span className="text-slate-500">À :</span> {apercu.destinataire}</p>
                <p><span className="text-slate-500">Objet :</span> <strong>{apercu.sujet}</strong></p>
              </div>
              <pre className="whitespace-pre-wrap rounded-lg border border-slate-200 p-4 font-sans text-sm leading-relaxed text-slate-800">{apercu.texte}</pre>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-sm font-medium text-slate-700">Titre du poste</label>
                <input name="poste" value={form.poste} onChange={maj} className={champ} maxLength={255} />
                <Erreur nom="poste" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-sm font-medium text-slate-700">Nom et prénom du candidat</label>
                <input name="nom_candidat" value={form.nom_candidat} onChange={maj} className={champ} maxLength={200} />
                <Erreur nom="nom_candidat" />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">Date de l'entretien</label>
                <input type="date" name="date" min={aujourdhui()} value={form.date} onChange={maj} className={champ} />
                <Erreur nom="date" />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">Heure</label>
                <input type="time" name="heure" value={form.heure} onChange={maj} className={champ} />
                <Erreur nom="heure" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-sm font-medium text-slate-700">Lieu de l'entretien</label>
                <input name="lieu" value={form.lieu} onChange={maj} className={champ} placeholder="Ex. : Siège de CDO Consulting Tchad, N'Djaména — ou « En visioconférence »" maxLength={300} />
                <Erreur nom="lieu" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-sm font-medium text-slate-700">Lien Zoom, Teams, Meet… <span className="font-normal text-slate-400">(facultatif)</span></label>
                <input type="url" name="lien_visio" value={form.lien_visio} onChange={maj} className={champ} placeholder="https://zoom.us/j/…" maxLength={500} />
                <Erreur nom="lien_visio" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-sm font-medium text-slate-700">Informations complémentaires <span className="font-normal text-slate-400">(facultatif)</span></label>
                <textarea name="message_complementaire" value={form.message_complementaire} onChange={maj} rows={3} className={champ} placeholder="Ex. : durée prévue, documents à apporter, interlocuteurs…" maxLength={3000} />
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-6 py-4">
          {apercu ? (
            <button onClick={() => setApercu(null)} disabled={chargement} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">
              <Pencil className="h-4 w-4" /> Modifier
            </button>
          ) : (
            <button onClick={voirApercu} disabled={chargement} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">
              <Eye className="h-4 w-4" /> Aperçu du message
            </button>
          )}
          <button onClick={envoyer} disabled={chargement} className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60">
            {chargement ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
            Envoyer la convocation
          </button>
        </div>
      </div>
    </div>
  );
}

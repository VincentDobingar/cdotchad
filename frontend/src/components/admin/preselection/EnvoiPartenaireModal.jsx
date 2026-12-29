// src/components/admin/preselection/EnvoiPartenaireModal.jsx
// Envoi de la liste présélectionnée (fichier Excel joint) au partenaire, depuis infos@cdotchad.com.
import { useState } from "react";
import { toast } from "react-hot-toast";
import { Loader2, Send, X } from "lucide-react";
import api from "@/utils/api";
import { messageErreur } from "./ui";

export default function EnvoiPartenaireModal({ offre, ids, nbCandidats, emailPartenaire, onClose }) {
  const [destinataires, setDestinataires] = useState(emailPartenaire || "");
  const [message, setMessage] = useState("");
  const [chargement, setChargement] = useState(false);

  const envoyer = async () => {
    setChargement(true);
    try {
      const { data } = await api.post(`/candidatures/preselection/offres/${offre.id}/envoyer-partenaire`, {
        destinataires,
        message,
        ids,
      });
      toast.success(data.message || "Liste envoyée.");
      onClose();
    } catch (err) {
      toast.error(messageErreur(err, "Envoi impossible."));
    } finally {
      setChargement(false);
    }
  };

  const champ = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-red-500 focus:outline-none focus:ring-1 focus:ring-red-500";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="titre-envoi">
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="titre-envoi" className="text-lg font-semibold text-slate-900">Envoyer la liste au partenaire</h2>
            <p className="text-sm text-slate-500">
              {nbCandidats} candidat(s) · fichier Excel joint · envoyé depuis infos@cdotchad.com
            </p>
          </div>
          <button onClick={onClose} disabled={chargement} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Fermer">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-4 px-6 py-5">
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">Destinataire(s)</label>
            <input value={destinataires} onChange={(e) => setDestinataires(e.target.value)} className={champ} placeholder="rh@partenaire.com, directeur@partenaire.com" />
            <p className="mt-1 text-xs text-slate-500">Plusieurs adresses possibles, séparées par des virgules (10 au maximum).</p>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">Message <span className="font-normal text-slate-400">(facultatif)</span></label>
            <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={5} className={champ} placeholder={`Sans message, un texte standard présente la liste des candidatures présélectionnées pour « ${offre.titre} ».`} />
          </div>
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Le fichier contient des données personnelles (coordonnées, liens vers les CV) : vérifiez l'adresse du destinataire avant l'envoi.
          </p>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
          <button onClick={onClose} disabled={chargement} className="rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">Annuler</button>
          <button onClick={envoyer} disabled={chargement || !destinataires.trim()} className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-60">
            {chargement ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Envoyer
          </button>
        </div>
      </div>
    </div>
  );
}

'use client';
import { useState, useEffect, useCallback } from 'react';

export default function KycUploadPage() {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:10000';

  // 28/11/2026 — Parcours KYC aligné sur le mobile : Sumsub est l'UNIQUE
  // parcours. Le lien est demandé à l'AFFICHAGE de l'écran (pas au clic) pour
  // éviter le blocage de popup, puis ouvert dans un NOUVEL ONGLET au clic.
  const [sumsubUrl, setSumsubUrl] = useState<string | null>(null);
  const [linkLoading, setLinkLoading] = useState(true);
  const [linkError, setLinkError] = useState(false);

  const fetchSumsubLink = useCallback(async () => {
    setLinkLoading(true);
    setLinkError(false);
    setSumsubUrl(null);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      const res = await fetch(`${backendUrl}/kyc/sumsub/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: '{}',
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      if (!data?.url) throw new Error('no url');
      setSumsubUrl(data.url);
    } catch {
      setLinkError(true);
    } finally {
      setLinkLoading(false);
    }
  }, [backendUrl]);

  useEffect(() => { fetchSumsubLink(); }, [fetchSumsubLink]);

  const openSumsub = () => { if (sumsubUrl) window.open(sumsubUrl, '_blank'); };

  // 28/11/2026 — LEGACY, conservé mais INACCESSIBLE (remplacé par Sumsub).
  // Ne pas supprimer. Encore référencé par le bloc {false && (…)} plus bas.
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    phone: '',
    address: '',
    idType: 'PASSPORT',
    idNumber: '',
  });
  const [loading, setLoading] = useState(false);
  const [pricing, setPricing] = useState<{ renaissancePricingEnabled: boolean }>({ renaissancePricingEnabled: false });

  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    fetch(`${backendUrl}/pricing`, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data) setPricing(data); })
      .catch(() => {});
  }, [backendUrl]);

  const handleSubmit = async () => {
    setLoading(true);
    const token = localStorage.getItem('token');

    try {
      const res = await fetch(`${backendUrl}/kyc/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          idType: formData.idType,
          idNumber: formData.idNumber,
          additionalData: {
            firstName: formData.firstName,
            lastName: formData.lastName,
            phone: formData.phone,
            address: formData.address
          }
        }),
      });

      const result = await res.json();

      if (res.ok) {
        alert(
          pricing.renaissancePricingEnabled
            ? "KYC Soumèt ak siksè! Li 100% gratis. N ap verifye l rapid vit. 🚀"
            : "KYC Soumèt ak siksè! 3,375 HTG debite. N ap verifye l rapid vit. 🚀"
        );
        window.location.href = '/dashboard';
      } else {
        alert(result.message || "Erè pandan soumisyon an.");
      }
    } catch (err) {
      alert("Erè rezo! Verifye si sèvè a ap kouri byen.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto p-8 bg-white text-black rounded-[2.5rem] my-6 shadow-xl">
      <h1 className="text-3xl font-black italic uppercase tracking-tight mb-2 text-[#0F121E]">Verifikasyon Idantite</h1>
      <p className="text-gray-400 text-xs font-bold uppercase tracking-wider mb-8">Egzije pa lalwa pou sekirite tranzaksyon ou yo.</p>

      {/* 28/11/2026 — Sumsub : unique parcours de vérification. */}
      <div className="space-y-6">
        {linkError ? (
          <div className="p-6 bg-gray-50 border border-black/5 rounded-3xl text-center space-y-4">
            <p className="text-sm font-bold text-[#0F121E]">
              La vérification d&apos;identité est momentanément indisponible. Réessaie dans quelques minutes.
            </p>
            <button
              onClick={fetchSumsubLink}
              className="w-full py-5 bg-[#0F121E] text-white rounded-3xl font-black uppercase italic tracking-widest text-xs hover:bg-[#FF7A00] transition-all"
            >
              Réessayer
            </button>
          </div>
        ) : (
          <>
            <button
              onClick={openSumsub}
              disabled={linkLoading || !sumsubUrl}
              className="w-full py-5 bg-[#0F121E] text-white rounded-3xl font-black uppercase italic tracking-widest text-xs hover:bg-[#FF7A00] transition-all flex items-center justify-center shadow-lg disabled:opacity-50"
            >
              {linkLoading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
              ) : (
                'Commencer la vérification'
              )}
            </button>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider text-center">
              La vérification s&apos;ouvre dans un nouvel onglet.
            </p>
          </>
        )}
      </div>

      {/* 28/11/2026 — ANCIEN formulaire maison (champs + dropzones + POST /kyc/submit)
          CONSERVÉ mais INACCESSIBLE : Sumsub est désormais l'unique parcours.
          Ne pas supprimer — repli volontairement neutralisé (aucun retour au
          formulaire en cas d'échec Sumsub). */}
      {false && (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4">
          <input
            className="w-full p-4 bg-gray-50 border border-black/5 rounded-2xl outline-none focus:border-[#FF7A00] text-xs font-bold"
            placeholder="Premye Non"
            onChange={(e) => setFormData({...formData, firstName: e.target.value})}
          />
          <input
            className="w-full p-4 bg-gray-50 border border-black/5 rounded-2xl outline-none focus:border-[#FF7A00] text-xs font-bold"
            placeholder="Siyati"
            onChange={(e) => setFormData({...formData, lastName: e.target.value})}
          />
        </div>

        <input
          className="w-full p-4 bg-gray-50 border border-black/5 rounded-2xl outline-none focus:border-[#FF7A00] text-xs font-bold"
          placeholder="Nimewo Telefòn / WhatsApp"
          onChange={(e) => setFormData({...formData, phone: e.target.value})}
        />
        <input
          className="w-full p-4 bg-gray-50 border border-black/5 rounded-2xl outline-none focus:border-[#FF7A00] text-xs font-bold"
          placeholder="Adrès Kay Konplè"
          onChange={(e) => setFormData({...formData, address: e.target.value})}
        />

        <div className="grid grid-cols-2 gap-4">
          <select
            className="w-full p-4 bg-gray-50 border border-black/5 rounded-2xl outline-none focus:border-[#FF7A00] text-xs font-bold"
            onChange={(e) => setFormData({...formData, idType: e.target.value})}
          >
            <option value="NIF">NIF</option>
            <option value="CIN">CIN</option>
            <option value="PASSPORT">Paspò</option>
          </select>
          <input
            className="w-full p-4 bg-gray-50 border border-black/5 rounded-2xl outline-none focus:border-[#FF7A00] text-xs font-bold"
            placeholder="Nimewo Dokiman"
            onChange={(e) => setFormData({...formData, idNumber: e.target.value})}
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="border-2 border-dashed border-gray-200 p-8 rounded-3xl text-center hover:bg-gray-50 cursor-pointer transition-all">
            <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">FOTO PYÈS (DEVAN)</p>
          </div>
          <div className="border-2 border-dashed border-gray-200 p-8 rounded-3xl text-center hover:bg-gray-50 cursor-pointer transition-all">
            <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">SELFIE AK PYÈS LA</p>
          </div>
        </div>

        <button
          onClick={handleSubmit}
          disabled={loading}
          className="w-full py-5 bg-[#0F121E] text-white rounded-3xl font-black uppercase italic tracking-widest text-xs hover:bg-[#FF7A00] transition-all flex items-center justify-center shadow-lg"
        >
          {loading ? (
            <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
          ) : (pricing.renaissancePricingEnabled ? "Soumèt GRATIS" : "Peye ~3,375 HTG & Soumèt")}
        </button>
      </div>
      )}
    </div>
  );
}

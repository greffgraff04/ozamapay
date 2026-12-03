// ── Téléchargement EN MÉMOIRE d'une image de document Sumsub ────────────────
// 3 déc 2026 — Décision CEO : les pièces d'identité de la vérification Sumsub ne
// sont plus stockées (ni ImageKit ni ailleurs). Elles sont récupérées à la
// demande, AU MOMENT de créer la carte, via l'API Sumsub (GET signé), en
// mémoire (Buffer → base64), sans aucune persistance.
//
// Ce module n'expose que des fonctions pures/sans état : il réutilise la
// signature sortante `signSumsubRequest` (fonction pure exportée par
// sumsub.service) SANS importer le service NestJS — donc aucune dépendance
// circulaire entre StrowalletModule et KycModule.
import { signSumsubRequest } from './sumsub.service';

const DEFAULT_BASE_URL = 'https://api.sumsub.com';

// Préfixe de référence stocké dans Kyc.idImage pour un KYC issu de Sumsub.
export const SUMSUB_IMAGE_PREFIX = 'sumsub:';

// Vrai si l'idImage du KYC est une référence Sumsub (`sumsub:{applicantId}`),
// par opposition à une URL ImageKit (ancien flux maison).
export function isSumsubImageRef(idImage: string | null | undefined): boolean {
  return !!idImage && idImage.startsWith(SUMSUB_IMAGE_PREFIX);
}

// Extrait l'applicantId d'une référence `sumsub:{applicantId}` (ou null).
export function parseSumsubApplicantId(idImage: string | null | undefined): string | null {
  if (!isSumsubImageRef(idImage)) return null;
  const id = (idImage as string).slice(SUMSUB_IMAGE_PREFIX.length).trim();
  return id || null;
}

// GET signé {base}/resources/inspections/{inspectionId}/resources/{imageId}
// Retourne le binaire de l'image (Buffer). JETTE sur config absente / HTTP
// non-ok / erreur réseau : l'appelant (création de carte) doit traiter cela
// comme un échec propre AVANT tout débit. Ne logue aucune donnée sensible.
export async function downloadSumsubIdDocImage(
  inspectionId: string,
  imageId: string,
): Promise<Buffer> {
  const appToken = process.env.SUMSUB_APP_TOKEN?.trim();
  const secret = process.env.SUMSUB_SECRET_KEY?.trim();
  if (!appToken || !secret) {
    throw new Error('Sumsub non configuré (APP_TOKEN/SECRET_KEY manquant)');
  }
  const baseUrl = process.env.SUMSUB_BASE_URL?.trim() || DEFAULT_BASE_URL;
  const method = 'GET';
  const body = '';
  const path =
    `/resources/inspections/${encodeURIComponent(inspectionId)}` +
    `/resources/${encodeURIComponent(imageId)}`;
  const ts = Math.floor(Date.now() / 1000);
  const sig = signSumsubRequest(secret, ts, method, path, body);

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'X-App-Token': appToken,
      'X-App-Access-Ts': String(ts),
      'X-App-Access-Sig': sig,
    },
  });
  if (!res.ok) {
    throw new Error(`Sumsub getIdDocImage HTTP ${res.status}`);
  }
  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

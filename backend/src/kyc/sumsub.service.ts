import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ImageKitService } from '../imagekit/imagekit.service';
import { MailService } from '../mail/mail.service';

// ── Sumsub integration — ENTIÈREMENT derrière SUMSUB_ENABLED ───────────────
// Rien ici ne touche au flux KYC maison existant (/kyc/submit, /kyc/status).
// Tant que SUMSUB_ENABLED !== 'true', generateWebSdkLink n'est jamais appelé
// (les endpoints renvoient 404) et aucune écriture en base n'est faite.

const DEFAULT_BASE_URL = 'https://api.sumsub.com';
const DEFAULT_LEVEL_NAME = 'id-and-liveness';

// Le flag est lu à chaque appel (pas de const au moment de l'import) pour que
// les tests et un éventuel changement d'env à chaud soient pris en compte.
export function isSumsubEnabled(): boolean {
  return process.env.SUMSUB_ENABLED === 'true';
}

// ── Signature des requêtes SORTANTES vers Sumsub ───────────────────────────
// X-App-Access-Sig = HMAC-SHA256(secret, ts + method + path + body)
// `path` inclut la query string, exactement comme envoyé dans la requête.
// Fonction pure, testable sans la couche HTTP.
export function signSumsubRequest(
  secret: string,
  ts: number,
  method: string,
  path: string,
  body: string,
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${ts}${method}${path}${body}`)
    .digest('hex');
}

// ── Vérification des webhooks ENTRANTS de Sumsub ───────────────────────────
// En-tête x-payload-digest = HMAC-SHA256(SUMSUB_WEBHOOK_SECRET, corps brut).
// Comparaison en temps constant. Fonction pure, testable sans la couche HTTP.
export function verifySumsubWebhookSignature(
  secret: string,
  rawBody: Buffer | string,
  digest: string,
): boolean {
  if (!secret || !digest) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(digest, 'hex');
  // Longueurs différentes → timingSafeEqual jette ; on court-circuite.
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ── Extraction des champs Kyc depuis un applicant Sumsub (GET …/one) ───────
// Pure, testable. Lit `info` puis `fixedInfo` en repli. Retourne null si les
// champs d'IDENTITÉ essentiels manquent (on ne crée alors aucune ligne Kyc).
// phone/adresse: repli sur '' si absents (colonnes NOT NULL). idImage/userPhoto:
// référence `sumsub:{applicantId}` (les images Sumsub ne sont pas des URLs publiques).
// `preferredIdDocType` (optionnel) : type du document RÉELLEMENT approuvé
// (ex. PASSPORT), déterminé via la liste idDocs `forApprovedImages=true`. Quand
// il est fourni et présent dans les documents du candidat, idType/idNumber sont
// pris sur CE document (cas Williamson : CIN refusée puis passeport approuvé —
// sans ça, idDocs[0] pourrait être la CIN refusée). Sinon, repli sur idDocs[0].
//
// `accountNames` (optionnel, 5 déc 2026) : prénom/nom DÉCLARÉS sur le compte
// (User.firstName/lastName). Utilisés UNIQUEMENT si Sumsub ne renvoie pas de
// lastName (cas des permis haïtiens : nom complet entier dans firstName) ET que
// le compte a les DEUX. On prend alors les deux du compte, sans mélanger avec
// le firstName Sumsub. Sinon comportement inchangé (lastName absent → null).
export function extractKycFieldsFromApplicant(
  applicant: any,
  applicantId: string,
  preferredIdDocType?: string | null,
  accountNames?: { firstName?: string | null; lastName?: string | null } | null,
): null | {
  firstName: string;
  lastName: string;
  dateOfBirth: Date;
  phoneNumber: string;
  idType: string;
  idNumber: string;
  idImage: string;
  userPhoto: string;
  line1: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
} {
  const info = applicant?.info || {};
  const fixed = applicant?.fixedInfo || {};
  const pick = (k: string) => info[k] ?? fixed[k] ?? null;

  let firstName = pick('firstName');
  let lastName = pick('lastName');
  const accountFirst = accountNames?.firstName?.trim();
  const accountLast = accountNames?.lastName?.trim();
  if (!lastName && accountFirst && accountLast) {
    firstName = accountFirst;
    lastName = accountLast;
  }
  const dob = pick('dob'); // "YYYY-MM-DD"
  const country = pick('country') || '';
  const phone = pick('phone') || '';

  const idDocs = (info.idDocs?.length ? info.idDocs : fixed.idDocs) || [];
  let idDoc = idDocs[0] || {};
  if (preferredIdDocType) {
    const match = idDocs.find(
      (d: any) =>
        String(d?.idDocType || '').toUpperCase() ===
        String(preferredIdDocType).toUpperCase(),
    );
    if (match) idDoc = match;
  }
  const idType = idDoc.idDocType || '';
  const idNumber = idDoc.number || '';

  const addresses = (info.addresses?.length ? info.addresses : fixed.addresses) || [];
  const addr = addresses[0] || {};
  const line1 = addr.street || addr.formattedAddress || '';
  const city = addr.town || '';
  const state = addr.state || '';
  const zipCode = addr.postCode || '';

  // Identité essentielle : sans ça, pas de création (évite un Kyc APPROVED vide).
  if (!firstName || !lastName || !dob || !idType || !idNumber || !country) {
    return null;
  }
  const dateOfBirth = new Date(dob);
  if (isNaN(dateOfBirth.getTime())) return null;

  return {
    firstName,
    lastName,
    dateOfBirth,
    phoneNumber: phone,
    idType,
    idNumber,
    idImage: `sumsub:${applicantId}`,
    userPhoto: `sumsub:${applicantId}`,
    line1,
    city,
    state,
    zipCode,
    country,
  };
}

// ── Références d'images à partir de la liste idDocs Sumsub ─────────────────
// Pure, testable. Prend en entrée le tableau renvoyé par getApplicantIdDocs()
// (GET /resources/applicants/{id}/info/idDocs?forApprovedImages=true). Retourne
// l'imageId du RECTO (1er doc non-SELFIE, imageIds[0]) et du selfie (doc SELFIE).
// L'inspectionId (pour le téléchargement) vient du payload webhook, pas d'ici.
export function extractImageRefs(idDocs: any[]): {
  idFrontImageId: string | null;
  idFrontDocType: string | null;
  selfieImageId: string | null;
} {
  const docs = Array.isArray(idDocs) ? idDocs : [];
  let idFrontImageId: string | null = null;
  let idFrontDocType: string | null = null;
  let selfieImageId: string | null = null;
  for (const d of docs) {
    const ids = Array.isArray(d?.imageIds) ? d.imageIds : [];
    if (!ids.length) continue;
    if (String(d?.idDocType || '').toUpperCase() === 'SELFIE') {
      if (selfieImageId == null) selfieImageId = String(ids[0]);
    } else if (idFrontImageId == null) {
      idFrontImageId = String(ids[0]);
      idFrontDocType = d?.idDocType ? String(d.idDocType) : null;
    }
  }
  return { idFrontImageId, idFrontDocType, selfieImageId };
}

// ── Clé d'idempotence au niveau ÉVÉNEMENT ──────────────────────────────────
// Pure, testable. Deux webhooks sont le "même événement" seulement si TOUS ces
// champs coïncident : type + applicantId + reviewAnswer (GREEN/RED) +
// reviewRejectType + un discriminant temporel/corrélation. Ainsi un GREEN qui
// suit un RED/RETRY sur le même applicant a TOUJOURS une clé différente (au
// minimum reviewAnswer change) → il est traité, et le KYC passe APPROVED.
// Le discriminant préfère correlationId, puis reviewResult.reviewDate, puis
// createdAtMs — les vrais payloads Sumsub en portent au moins un, ce qui
// distingue deux tours de revue au même verdict. Absent partout → '' (on
// retombe alors sur reviewAnswer/rejectType pour différencier).
export function buildSumsubEventKey(payload: any): string {
  const type = payload?.type ?? '';
  const applicantId = payload?.applicantId ?? '';
  const reviewAnswer = payload?.reviewResult?.reviewAnswer ?? '';
  const reviewRejectType = payload?.reviewResult?.reviewRejectType ?? '';
  const discriminator =
    payload?.correlationId ??
    payload?.reviewResult?.reviewDate ??
    (payload?.createdAtMs != null ? String(payload.createdAtMs) : '');
  return [type, applicantId, reviewAnswer, reviewRejectType, discriminator].join('|');
}

export type SumsubReviewOutcome =
  | 'user_not_found'
  | 'duplicate'
  | 'approved'
  | 'rejected'
  | 'created_approved'
  | 'sumsub_fetch_failed'
  | 'incomplete_applicant_data'
  | 'no_kyc_row'
  | 'already_approved'
  | 'noop';

@Injectable()
export class SumsubService {
  private readonly logger = new Logger('SumsubService');

  constructor(
    private readonly prisma: PrismaService,
    // 3 déc 2026 — PLUS utilisé par le flux Sumsub (les pièces ne sont plus
    // poussées sur ImageKit ; elles sont téléchargées en mémoire à la création
    // de carte). Conservé en injection pour compatibilité DI/tests existants.
    private readonly imagekit: ImageKitService,
    private readonly mailService: MailService,
  ) {}

  // Envoie le MÊME email d'approbation que le chemin admin (sendKycApproved),
  // de façon STRICTEMENT NON BLOQUANTE : un échec d'envoi est seulement loggé,
  // il ne jette jamais → le webhook répond 200, le KYC reste APPROVED, et
  // Sumsub ne relance pas. Appelé UNIQUEMENT sur une NOUVELLE approbation
  // (KYC qui vient de passer APPROVED), jamais sur un doublon ni sur un KYC
  // déjà approuvé (voir les points d'appel).
  private async sendApprovalEmailSafe(
    email: string | null | undefined,
    firstName: string | null | undefined,
    lastName: string | null | undefined,
  ): Promise<void> {
    if (!email) return;
    try {
      const name = `${firstName ?? ''} ${lastName ?? ''}`.trim();
      await this.mailService.sendKycApproved(email, name);
    } catch (e: any) {
      this.logger.error(
        `Sumsub: échec envoi email d'approbation KYC (non bloquant) — ${e?.message ?? e}`,
      );
    }
  }

  private get baseUrl(): string {
    return process.env.SUMSUB_BASE_URL?.trim() || DEFAULT_BASE_URL;
  }

  private get levelName(): string {
    return process.env.SUMSUB_LEVEL_NAME?.trim() || DEFAULT_LEVEL_NAME;
  }

  get enabled(): boolean {
    return isSumsubEnabled();
  }

  // Lit le corps d'erreur d'une réponse Sumsub et n'en renvoie QUE des champs
  // NON sensibles pour le log : description, code, correlationId (jamais le
  // token, le secret ni la signature). JSON → champs choisis, tronqué à 500
  // caractères ; sinon → 200 premiers caractères du texte brut.
  private async safeSumsubErrorDetail(res: Response): Promise<string> {
    try {
      const text = await res.text();
      try {
        const j: any = JSON.parse(text);
        return JSON.stringify({
          description: j?.description,
          code: j?.code,
          correlationId: j?.correlationId,
        }).slice(0, 500);
      } catch {
        return text.slice(0, 200);
      }
    } catch {
      return '(corps illisible)';
    }
  }

  // POST {base}/resources/sdkIntegrations/levels/{LEVEL}/websdkLink
  //        ?ttlInSecs=1800&externalUserId={userId}&lang={lang}  corps {}
  // Retourne l'URL du Web SDK reçue. Aucune écriture en base.
  async generateWebSdkLink(userId: string, lang: string): Promise<string> {
    const appToken = process.env.SUMSUB_APP_TOKEN?.trim();
    const secret = process.env.SUMSUB_SECRET_KEY?.trim();
    if (!appToken || !secret) {
      // Ne jamais logguer les valeurs — juste signaler l'absence de config.
      this.logger.error('Sumsub: SUMSUB_APP_TOKEN/SUMSUB_SECRET_KEY manquant(s)');
      throw new ServiceUnavailableException('Sumsub non configuré');
    }

    const method = 'POST';
    const body = '{}';
    const query =
      `?ttlInSecs=1800` +
      `&externalUserId=${encodeURIComponent(userId)}` +
      `&lang=${encodeURIComponent(lang)}`;
    // Le path signé doit être IDENTIQUE à celui réellement requêté.
    const path =
      `/resources/sdkIntegrations/levels/${encodeURIComponent(this.levelName)}` +
      `/websdkLink${query}`;
    const ts = Math.floor(Date.now() / 1000);
    const sig = signSumsubRequest(secret, ts, method, path, body);

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-App-Token': appToken,
        'X-App-Access-Ts': String(ts),
        'X-App-Access-Sig': sig,
      },
      body,
    });

    if (!res.ok) {
      // On logge UNIQUEMENT des champs d'erreur NON sensibles (description,
      // code, correlationId) — jamais token/secret/signature. Voir
      // safeSumsubErrorDetail().
      const detail = await this.safeSumsubErrorDetail(res);
      this.logger.error(`Sumsub websdkLink a échoué — HTTP ${res.status} — ${detail}`);
      throw new ServiceUnavailableException('Sumsub: génération du lien échouée');
    }

    const data: any = await res.json();
    if (!data?.url) {
      this.logger.error('Sumsub websdkLink: réponse sans `url`');
      throw new ServiceUnavailableException('Sumsub: réponse invalide');
    }
    await this.resetRejectedKycToPending(userId);
    return data.url as string;
  }

  // Nouvelle tentative après un refus : dès que le lien est généré, la ligne
  // Kyc REJECTED repasse PENDING, pour que l'app n'affiche plus l'ancien refus
  // (et que le client ne relance pas une vérification Sumsub facturée).
  // - Filtre status=REJECTED DANS la requête : un KYC APPROVED n'est jamais
  //   remis en attente, même en cas de course avec le webhook.
  // - updateMany ne crée aucune ligne : sans dossier Kyc, rien ne se passe.
  // - Seul `status` change : sumsubReviewRejectType / sumsubRejectLabels et
  //   reviewedAt restent en base pour l'historique.
  // - NON BLOQUANT : un échec est seulement loggé, le lien est quand même renvoyé.
  private async resetRejectedKycToPending(userId: string): Promise<void> {
    try {
      const { count } = await this.prisma.kyc.updateMany({
        where: { userId, status: 'REJECTED' },
        data: { status: 'PENDING' },
      });
      if (count > 0) {
        this.logger.log('Sumsub link: KYC REJECTED remis en PENDING (nouvelle tentative)');
      }
    } catch (e: any) {
      this.logger.error(
        `Sumsub link: échec de la remise en PENDING du KYC REJECTED — ${e?.message ?? e}`,
      );
    }
  }

  // Vérifie la signature d'un webhook entrant. true = authentique.
  verifyWebhook(rawBody: Buffer | string, digest?: string): boolean {
    const secret = process.env.SUMSUB_WEBHOOK_SECRET?.trim();
    if (!secret) {
      this.logger.error('Sumsub webhook: SUMSUB_WEBHOOK_SECRET manquant');
      return false;
    }
    return verifySumsubWebhookSignature(secret, rawBody, digest || '');
  }

  // ── GET signé {base}/resources/applicants/{applicantId}/one ────────────────
  // Récupère les données du candidat (nom, prénom, DOB, pays, document, et via
  // fixedInfo le téléphone/adresse). Jette sur config absente ou HTTP non-ok.
  async getApplicant(applicantId: string): Promise<any> {
    const appToken = process.env.SUMSUB_APP_TOKEN?.trim();
    const secret = process.env.SUMSUB_SECRET_KEY?.trim();
    if (!appToken || !secret) {
      this.logger.error('Sumsub: SUMSUB_APP_TOKEN/SUMSUB_SECRET_KEY manquant(s)');
      throw new ServiceUnavailableException('Sumsub non configuré');
    }

    const method = 'GET';
    const body = '';
    const path = `/resources/applicants/${encodeURIComponent(applicantId)}/one`;
    const ts = Math.floor(Date.now() / 1000);
    const sig = signSumsubRequest(secret, ts, method, path, body);

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        'X-App-Token': appToken,
        'X-App-Access-Ts': String(ts),
        'X-App-Access-Sig': sig,
      },
    });

    if (!res.ok) {
      const detail = await this.safeSumsubErrorDetail(res);
      this.logger.error(`Sumsub getApplicant a échoué — HTTP ${res.status} — ${detail}`);
      throw new ServiceUnavailableException('Sumsub: récupération applicant échouée');
    }
    return res.json();
  }

  // ── GET signé {base}/resources/applicants/{applicantId}/info/idDocs
  //        ?forApprovedImages=true
  // Liste les documents du candidat (chaque doc: idDocType + imageIds[]).
  // Normalise en tableau (réponse soit un tableau, soit { idDocs: [...] }).
  async getApplicantIdDocs(applicantId: string): Promise<any[]> {
    const appToken = process.env.SUMSUB_APP_TOKEN?.trim();
    const secret = process.env.SUMSUB_SECRET_KEY?.trim();
    if (!appToken || !secret) {
      this.logger.error('Sumsub: SUMSUB_APP_TOKEN/SUMSUB_SECRET_KEY manquant(s)');
      throw new ServiceUnavailableException('Sumsub non configuré');
    }

    const method = 'GET';
    const body = '';
    const path =
      `/resources/applicants/${encodeURIComponent(applicantId)}/info/idDocs` +
      `?forApprovedImages=true`;
    const ts = Math.floor(Date.now() / 1000);
    const sig = signSumsubRequest(secret, ts, method, path, body);

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        'X-App-Token': appToken,
        'X-App-Access-Ts': String(ts),
        'X-App-Access-Sig': sig,
      },
    });
    if (!res.ok) {
      const detail = await this.safeSumsubErrorDetail(res);
      this.logger.error(`Sumsub getApplicantIdDocs a échoué — HTTP ${res.status} — ${detail}`);
      throw new ServiceUnavailableException('Sumsub: listage idDocs échoué');
    }
    const data: any = await res.json();
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.idDocs)) return data.idDocs;
    return [];
  }

  // ── GET signé {base}/resources/inspections/{inspectionId}/resources/{imageId}
  // Renvoie le binaire de l'image (Buffer). Jette sur config absente / HTTP non-ok.
  async getIdDocImage(inspectionId: string, imageId: string): Promise<Buffer> {
    const appToken = process.env.SUMSUB_APP_TOKEN?.trim();
    const secret = process.env.SUMSUB_SECRET_KEY?.trim();
    if (!appToken || !secret) {
      this.logger.error('Sumsub: SUMSUB_APP_TOKEN/SUMSUB_SECRET_KEY manquant(s)');
      throw new ServiceUnavailableException('Sumsub non configuré');
    }

    const method = 'GET';
    const body = '';
    const path =
      `/resources/inspections/${encodeURIComponent(inspectionId)}` +
      `/resources/${encodeURIComponent(imageId)}`;
    const ts = Math.floor(Date.now() / 1000);
    const sig = signSumsubRequest(secret, ts, method, path, body);

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        'X-App-Token': appToken,
        'X-App-Access-Ts': String(ts),
        'X-App-Access-Sig': sig,
      },
    });
    if (!res.ok) {
      const detail = await this.safeSumsubErrorDetail(res);
      this.logger.error(`Sumsub getIdDocImage a échoué — HTTP ${res.status} — ${detail}`);
      throw new ServiceUnavailableException('Sumsub: récupération image échouée');
    }
    const arrayBuf = await res.arrayBuffer();
    return Buffer.from(arrayBuf);
  }

  // 3 déc 2026 — Décision CEO : on ne télécharge PLUS les pièces vers ImageKit à
  // l'approbation. On liste seulement les images APPROUVÉES (endpoint idDocs) pour
  // en extraire la référence (imageId du recto + type de document approuvé).
  // L'image elle-même est téléchargée en mémoire à la création de carte. Best
  // effort : un échec de listage NE bloque JAMAIS l'approbation (retourne des
  // références nulles, et on log un diagnostic SANS donnée personnelle).
  private async resolveApprovedImageRef(applicantId: string): Promise<{
    idFrontImageId: string | null;
    idFrontDocType: string | null;
    selfieImageId: string | null;
  }> {
    let idDocs: any[] = [];
    try {
      idDocs = await this.getApplicantIdDocs(applicantId);
    } catch (e: any) {
      this.logger.error(`Sumsub: échec listage idDocs — repli sans référence image: ${e?.message ?? e}`);
    }
    // Diagnostic PERMANENT, SANS donnée personnelle : nb de documents, leurs
    // idDocType, et le nombre d'imageIds par document.
    this.logger.log(
      `Sumsub idDocs: ${idDocs.length} document(s)` +
        (idDocs.length
          ? ' — ' +
            idDocs
              .map(
                (d: any, i: number) =>
                  `#${i} type=${d?.idDocType ?? '?'} images=${Array.isArray(d?.imageIds) ? d.imageIds.length : 0}`,
              )
              .join(' | ')
          : ''),
    );
    return extractImageRefs(idDocs);
  }

  // ── Traitement d'un webhook Sumsub `applicantReviewed` ─────────────────────
  // Idempotent, ne jette pas sur les cas normaux (user introuvable / doublon /
  // déjà approuvé). N'ÉCRASE JAMAIS un KYC déjà APPROVED (ancien flux inclus).
  // Utilise EXACTEMENT les mêmes champs que l'approbation existante
  // (Kyc.status + Kyc.reviewedAt) — pas de débit de frais, pas de commission.
  async processApplicantReviewed(payload: any): Promise<SumsubReviewOutcome> {
    const eventKey = buildSumsubEventKey(payload);

    // Idempotence au niveau ÉVÉNEMENT : on ne rejoue pas un événement
    // EXACTEMENT identique déjà traité. Un verdict différent (ex. GREEN après
    // un RED) a une autre clé → il n'est PAS vu comme doublon et sera traité.
    // On ne bloque que sur un précédent PROCESSED : un ERROR (échec transitoire)
    // laisse le retry Sumsub rejouer l'événement.
    const alreadyProcessed = await this.prisma.sumsubWebhookEvent
      .findFirst({ where: { eventKey, status: 'PROCESSED' } })
      .catch(() => null);
    if (alreadyProcessed) {
      this.logger.log('Sumsub webhook: événement déjà traité (même eventKey) — doublon ignoré');
      await this.recordWebhookEvent(payload, eventKey, 'DUPLICATE', 'duplicate');
      return 'duplicate';
    }

    const outcome = await this.handleApplicantReviewed(payload);
    // sumsub_fetch_failed / user_not_found : non terminaux — on journalise en
    // ERROR pour que le retry Sumsub (même eventKey) soit rejoué, pas bloqué.
    const status =
      outcome === 'sumsub_fetch_failed' || outcome === 'user_not_found' ? 'ERROR' : 'PROCESSED';
    await this.recordWebhookEvent(payload, eventKey, status, outcome);
    return outcome;
  }

  // Journalise chaque webhook applicantReviewed reçu (PROCESSED/DUPLICATE/ERROR).
  // NON BLOQUANT : un échec d'écriture est seulement loggé, il ne jette jamais →
  // le webhook répond quand même 200. Aucune donnée sensible (ni completion
  // link, ni token, ni signature) — uniquement des métadonnées de revue.
  private async recordWebhookEvent(
    payload: any,
    eventKey: string,
    status: 'PROCESSED' | 'DUPLICATE' | 'ERROR',
    outcome: SumsubReviewOutcome,
  ): Promise<void> {
    try {
      await this.prisma.sumsubWebhookEvent.create({
        data: {
          eventKey,
          applicantId: payload?.applicantId ?? null,
          externalUserId: payload?.externalUserId ?? null,
          type: payload?.type ?? null,
          reviewAnswer: payload?.reviewResult?.reviewAnswer ?? null,
          reviewRejectType: payload?.reviewResult?.reviewRejectType ?? null,
          rejectLabels: Array.isArray(payload?.reviewResult?.rejectLabels)
            ? payload.reviewResult.rejectLabels
            : [],
          status,
          outcome,
        },
      });
    } catch (e: any) {
      this.logger.error(
        `Sumsub webhook: échec journalisation SumsubWebhookEvent (non bloquant) — ${e?.message ?? e}`,
      );
    }
  }

  private async handleApplicantReviewed(payload: any): Promise<SumsubReviewOutcome> {
    const externalUserId: string | undefined = payload?.externalUserId;
    const applicantId: string | null = payload?.applicantId ?? null;
    const levelName: string | null = payload?.levelName ?? null;
    const reviewStatus: string | null = payload?.reviewStatus ?? null;
    const inspectionId: string | null = payload?.inspectionId ?? null;
    const reviewAnswer: string | undefined = payload?.reviewResult?.reviewAnswer;
    const rejectType: string | null = payload?.reviewResult?.reviewRejectType ?? null;
    const rejectLabels: string[] = Array.isArray(payload?.reviewResult?.rejectLabels)
      ? payload.reviewResult.rejectLabels
      : [];

    if (!externalUserId) {
      this.logger.warn('Sumsub webhook: externalUserId absent — ignoré');
      return 'user_not_found';
    }

    const user = await this.prisma.user.findUnique({
      where: { id: externalUserId },
      include: { kyc: true },
    });
    if (!user) {
      this.logger.warn(
        `Sumsub webhook: externalUserId introuvable (applicantId=${applicantId}) — ignoré, aucune écriture`,
      );
      return 'user_not_found';
    }

    // L'idempotence est désormais gérée EN AMONT par processApplicantReviewed()
    // via SumsubWebhookEvent (clé d'événement). L'ancienne déduplication sur
    // (applicantId + reviewStatus) est supprimée : elle traitait un GREEN
    // consécutif à un RED comme un doublon (reviewStatus="completed" dans les
    // deux cas) et laissait le KYC bloqué en PENDING.
    const kyc = user.kyc;

    // Marqueur d'idempotence + corrélation du dossier Sumsub. Écrit SEULEMENT
    // à la fin, une fois le traitement RÉELLEMENT terminé : si on l'écrivait
    // avant un échec getApplicant, la relance Sumsub serait vue comme un
    // doublon et la ligne Kyc ne serait jamais créée.
    const persistMeta = () =>
      this.prisma.user.update({
        where: { id: user.id },
        data: {
          sumsubApplicantId: applicantId,
          sumsubLevelName: levelName,
          sumsubReviewStatus: reviewStatus,
        },
      });

    if (reviewAnswer === 'GREEN') {
      if (kyc) {
        if (kyc.status === 'APPROVED') {
          // Déjà approuvé (ancien flux ou webhook précédent) — on ne réécrit pas.
          this.logger.log('Sumsub GREEN: KYC déjà APPROVED — non réécrit');
          await persistMeta();
          return 'already_approved';
        }
        // Alignement BEST-EFFORT sur le document APPROUVÉ (cas Williamson : CIN
        // refusée puis passeport approuvé → idType/idNumber/dateOfBirth/pays
        // doivent refléter le passeport). On enregistre aussi la référence image
        // (inspectionId + imageId) et on bascule idImage sur `sumsub:` pour que
        // la carte télécharge le BON document. L'approbation ne DOIT JAMAIS
        // échouer : toute erreur Sumsub est avalée → on approuve quand même.
        let align: Record<string, any> = {};
        if (applicantId) {
          try {
            const applicant = await this.getApplicant(applicantId);
            const refs = await this.resolveApprovedImageRef(applicantId);
            const f = extractKycFieldsFromApplicant(applicant, applicantId, refs.idFrontDocType);
            if (f && inspectionId && refs.idFrontImageId) {
              align = {
                idType: f.idType,
                idNumber: f.idNumber,
                dateOfBirth: f.dateOfBirth,
                country: f.country,
                idImage: `sumsub:${applicantId}`,
                sumsubInspectionId: inspectionId,
                sumsubImageId: refs.idFrontImageId,
              };
            } else {
              this.logger.warn(
                'Sumsub GREEN (Kyc existant): alignement document impossible (données/imageId/inspectionId manquants) — approbation seule, champs inchangés',
              );
            }
          } catch (e: any) {
            this.logger.error(
              `Sumsub GREEN (Kyc existant): échec récupération pour alignement — approbation seule — ${e?.message ?? e}`,
            );
          }
        }
        await this.prisma.kyc.update({
          where: { id: kyc.id },
          data: { status: 'APPROVED', reviewedAt: new Date(), ...align },
        });
        this.logger.log(
          `Sumsub GREEN: KYC approuvé (kycId=${kyc.id})${Object.keys(align).length ? ' + document aligné' : ''}`,
        );
        await persistMeta();
        // Nouvelle approbation (le KYC vient de passer de non-APPROVED à APPROVED).
        await this.sendApprovalEmailSafe(user.email, kyc.firstName, kyc.lastName);
        return 'approved';
      }

      // Flux Sumsub-first : aucune ligne Kyc → la créer depuis les données Sumsub.
      if (!applicantId) {
        this.logger.warn('Sumsub GREEN sans ligne Kyc ni applicantId — rien créé');
        await persistMeta();
        return 'no_kyc_row';
      }
      let applicant: any;
      try {
        applicant = await this.getApplicant(applicantId);
      } catch {
        // Échec de l'appel Sumsub → 200 sans AUCUNE écriture (pas même le
        // marqueur) pour que Sumsub réessaie le webhook.
        this.logger.error(
          'Sumsub GREEN: échec getApplicant — aucune écriture, 200 pour relance Sumsub',
        );
        return 'sumsub_fetch_failed';
      }
      // Référence image du document APPROUVÉ (type → sélection du bon document
      // pour idType/idNumber). AUCUN téléchargement/upload ici.
      const refs = await this.resolveApprovedImageRef(applicantId);

      // 5 déc 2026 — repli sur le prénom/nom DÉCLARÉS du compte si Sumsub n'a
      // pas de lastName (permis haïtien). Compte sans nom déclaré → inchangé.
      const sumsubHasLastName = !!(applicant?.info?.lastName ?? applicant?.fixedInfo?.lastName);
      const accountHasNames = !!(user.firstName?.trim() && user.lastName?.trim());
      const fields = extractKycFieldsFromApplicant(applicant, applicantId, refs.idFrontDocType, {
        firstName: user.firstName,
        lastName: user.lastName,
      });
      if (!sumsubHasLastName && accountHasNames && fields) {
        this.logger.log(
          'Sumsub GREEN: lastName absent chez Sumsub — prénom/nom déclarés du compte utilisés',
        );
      }
      if (!fields) {
        this.logger.warn(
          'Sumsub GREEN: données applicant incomplètes (identité/document) — aucune ligne Kyc créée',
        );
        await persistMeta();
        return 'incomplete_applicant_data';
      }

      // 3 déc 2026 — on n'uploade PLUS vers ImageKit. idImage/userPhoto restent la
      // référence `sumsub:{applicantId}` (voir extractKycFieldsFromApplicant) et on
      // persiste inspectionId + imageId du recto approuvé pour un téléchargement
      // en mémoire à la création de carte. Si l'inspectionId manque ou qu'aucune
      // image n'est listée, la référence reste nulle — l'approbation réussit
      // quand même (le cas échéant la carte échouera proprement plus tard).
      if (!inspectionId && refs.idFrontImageId) {
        this.logger.warn(
          'Sumsub: inspectionId absent du webhook — imageId non persisté (carte devra être reprise)',
        );
      }
      const imageRefData =
        inspectionId && refs.idFrontImageId
          ? { sumsubInspectionId: inspectionId, sumsubImageId: refs.idFrontImageId }
          : {};

      const created = await this.prisma.kyc.create({
        data: {
          userId: user.id,
          status: 'APPROVED',
          reviewedAt: new Date(),
          ...fields,
          ...imageRefData,
        },
      });
      this.logger.log(`Sumsub GREEN: ligne Kyc créée + APPROVED (kycId=${created.id})`);
      await persistMeta();
      // Nouvelle approbation (ligne Kyc créée directement en APPROVED).
      await this.sendApprovalEmailSafe(user.email, fields.firstName, fields.lastName);
      return 'created_approved';
    }

    if (reviewAnswer === 'RED') {
      if (!kyc) {
        // RED sans dossier : on n'invente pas de ligne Kyc, on garde la trace.
        this.logger.warn(
          'Sumsub RED: aucune ligne Kyc pour cet utilisateur — métadonnées enregistrées',
        );
        await persistMeta();
        return 'no_kyc_row';
      }
      if (kyc.status === 'APPROVED') {
        // NE JAMAIS écraser une approbation existante avec un rejet Sumsub.
        this.logger.warn('Sumsub RED: KYC déjà APPROVED — NON écrasé');
        await persistMeta();
        return 'already_approved';
      }
      await this.prisma.kyc.update({
        where: { id: kyc.id },
        data: {
          status: 'REJECTED',
          reviewedAt: new Date(),
          sumsubReviewRejectType: rejectType,
          sumsubRejectLabels: rejectLabels,
        },
      });
      this.logger.log(
        `Sumsub RED: KYC rejeté (kycId=${kyc.id}) rejectType=${rejectType ?? '?'} labels=[${rejectLabels.join(',')}]`,
      );
      await persistMeta();
      return 'rejected';
    }

    this.logger.log(
      `Sumsub applicantReviewed: reviewAnswer inattendu=${reviewAnswer ?? '?'} — métadonnées enregistrées, statut KYC inchangé`,
    );
    await persistMeta();
    return 'noop';
  }
}

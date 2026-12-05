import { Injectable, BadRequestException, NotFoundException, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { MailService } from '../mail/mail.service';
import { ZiiropayCorrelationService } from './ziiropay-correlation.service';
import { AlertCooldownService } from '../common/alert-cooldown/alert-cooldown.service';
import axios from 'axios';
import sharp from 'sharp';
import type { CardCreationPending } from '@prisma/client';
import { isStaging } from '../config/app-env';
import { debitWalletIfSufficient, InFlightKeyLock } from '../common/wallet/wallet-debit';
import { assertNoRealProviderCallInStaging, mockStrowalletResponse } from '../config/provider-mock';
// 3 déc 2026 — pièce d'identité Sumsub téléchargée EN MÉMOIRE à la création de
// carte (plus de stockage ImageKit). On importe des helpers PURS (pas le service
// NestJS) → aucune dépendance circulaire StrowalletModule ↔ KycModule.
import { isSumsubImageRef, downloadSumsubIdDocImage } from '../kyc/sumsub-image.util';
import {
  RENAISSANCE_PRICING_ENABLED,
  CARD_CREATION_FEE_HTG,
  CARD_INITIAL_BALANCE_USD,
  AGENT_FIRST_CARD_COMMISSION_HTG,
} from '../common/constants';

// 4 oct 2026 — tèks egzak Mr. Greffin bay pou kliyan an pandan cardkyc rete
// "pending" (pa yon echèk — wè pollPendingCardCreations()).
const PENDING_VERIFICATION_MESSAGE = 'Kreyasyon kat ankou...';
const PENDING_ADMIN_ALERT_AFTER_MS = 60 * 60 * 1000; // 1è

@Injectable()
export class StrowalletService {
  private readonly logger = new Logger(StrowalletService.name);
  private readonly BASE_URL_STROWALLET = 'https://strowallet.com/api/bitvcard';
  private readonly BASE_URL_ZIIROPAY = 'https://ziiropay.com/api/bitvcard';
  // 2 oct 2026 — FAZ 0 reparasyon: STROWALLET_PUBLIC_KEY (fòma "pub_...",
  // kle strowallet.com) pa menm kle ak dashboard ziiropay a (fòma hex 40
  // karaktè san prefiks) — konfime AN LIVE: ziiropay.com rejte cardkyc ak
  // "Invalid public key." lè STROWALLET_PUBLIC_KEY voye. 2 chan separe pou
  // 2 pwovidè yo.
  private readonly PUBLIC_KEY: string;
  private readonly ZIIROPAY_PUBLIC_KEY: string;
  private readonly MODE = 'live';

  // Migrasyon ZiiroPay (sept 2026) — 1 sèl flag pou routing pwogresif +
  // rollback pou wout ki PA ankò konfime (ex: create_litecard, cardkycstatus).
  // 'off' (default) = kòmpòtman idantik jodi a pou wout sa yo. 'read'/'full'
  // elaji sa yo si/lè yo konfime.
  private readonly ZIIROPAY_ROUTING_STAGE: 'off' | 'read' | 'full';
  private readonly ZIIROPAY_ENDPOINTS_READ = new Set(['fetch-nfccard-detail']);
  private readonly ZIIROPAY_ENDPOINTS_FULL = new Set([
    'fetch-nfccard-detail',
    'fund-withdraw-nfccard',
    'freezeactivate-nfc',
  ]);

  // 2 oct 2026 — FAZ 0 (koreksyon ijan, konfime AN LIVE): cardkyc sou
  // strowallet.com mouri (405 Method Not Allowed, pa gen altènativ ki mache).
  // create-nfc-card bezwen menm customer_id ki kreye pa cardkyc, kidonk 2 wout
  // sa yo DWE rete ansanm sou ziiropay.com — pa gen "altènativ strowallet.com"
  // ki fonksyonèl ankò pou flow kreyasyon kat la. fetch-nfccard-detail/
  // fund-withdraw-nfccard/freezeactivate-nfc swiv menm bò a: kat ki kreye sou
  // ziiropay.com pa rekonèt sou strowallet.com (404/erè konfime live), kidonk
  // yo DWE ziiropay.com tou pou kat yo ka itilizab apre kreyasyon. Sa a bypass
  // ZIIROPAY_ROUTING_STAGE pou 5 wout sa yo espesifikman — STAGE a rete pou
  // lòt wout bitvcard ki pa ankò konfime (pa gen chanjman valè STAGE a).
  // 4 oct 2026 — 'cardkycstatus' manke nan lis sa a: san li, nfcGet()
  // rezoud sou strowallet.com, ki pa konnen anyen sou customer ki kreye pa
  // cardkyc sou ziiropay.com (konfime AN LIVE — menm kategori pwoblèm ak
  // fetch-nfccard-detail/fund-withdraw-nfccard/freezeactivate-nfc pi wo a).
  // Obligatwa pou pollPendingCardCreations() ka mache kòrèkteman.
  private readonly ZIIROPAY_ALWAYS_ENDPOINTS = new Set([
    'cardkyc',
    'cardkycstatus',
    'create-nfc-card',
    'fetch-nfccard-detail',
    'fund-withdraw-nfccard',
    'freezeactivate-nfc',
  ]);

  private resolveBaseUrl(endpoint: string): string {
    if (this.ZIIROPAY_ALWAYS_ENDPOINTS.has(endpoint)) return this.BASE_URL_ZIIROPAY;
    if (this.ZIIROPAY_ROUTING_STAGE === 'full' && this.ZIIROPAY_ENDPOINTS_FULL.has(endpoint)) {
      return this.BASE_URL_ZIIROPAY;
    }
    if (this.ZIIROPAY_ROUTING_STAGE === 'read' && this.ZIIROPAY_ENDPOINTS_READ.has(endpoint)) {
      return this.BASE_URL_ZIIROPAY;
    }
    return this.BASE_URL_STROWALLET;
  }

  private isRoutedToZiiropay(endpoint: string): boolean {
    return this.resolveBaseUrl(endpoint) === this.BASE_URL_ZIIROPAY;
  }

  // StroWallet konfime (14 out 2026): "It's customer address we requested
  // for and not billing address" — tès AVS pi bonè (984f6f4) te fè yon move
  // konklizyon; adrès Wilmington te yon ERÈ. Sèvi ak VRÈ adrès Kyc kliyan an.
  // country DWE 3 karaktè (StroWallet konfime: "The country must be 3
  // characters.") — Kyc.country estoke alpha-2 ("HT"), konvèti an alpha-3.
  private readonly ISO_ALPHA2_TO_ALPHA3: Record<string, string> = { HT: 'HTI', DO: 'DOM' };

  resolveNfcCountry(country: string | null | undefined): string {
    if (!country) return 'HTI';
    return this.ISO_ALPHA2_TO_ALPHA3[country.toUpperCase()] || country;
  }

  // 4 oct 2026 — StroWallet rejte cardkyc ak "address1 is too short" (konfime
  // AN LIVE, field="address1", rule="address_length") san bay yon sèy
  // dokimante. Done reyèl: "PAUP" (4 karaktè) rejte, "Lamandou" (8 karaktè)
  // apwouve — 8 chwazi kòm sèy pridan, pa egzak limit StroWallet la (ki rete
  // enkoni ant 5-7). Piblik pou KycService.applyCorrectedAddress() ka reyitilize
  // menm verifikasyon an lè yon kliyan soumèt yon adrès korije.
  readonly MIN_ADDRESS_LENGTH = 8;

  isAddressTooShort(line1: string | null | undefined): boolean {
    return !line1 || line1.trim().length < this.MIN_ADDRESS_LENGTH;
  }

  // 8 oct 2026 — ZiiroPay rejte `city` ki gen yon chif ("City can contain only
  // letters, hyphens, apostrophes, periods, and spaces") — men chif la se souvan
  // yon seksyon kominal lejitim nan adrès Ayisyen (egzanp "Delmas 71", "Tabarre
  // 27"), pa yon erè soumisyon. Nou retire chif yo nan city epi ajoute l nan
  // line1 (chif pa dwe disparèt) — Kyc.city/line1 stoke nan DB a pa touche,
  // sèlman done yo voye bay founisè a transfòme. MAX_LINE1_LENGTH pa yon sèy
  // dokimante pa StroWallet — pi gwo line1 konfime k ap mache AN LIVE se 45
  // karaktè (wè scripts/one-off/_check-line1-length-distribution.ts), 100 se yon
  // maj pridan; si pa gen plas ase pou ajoute city a antye, nou koupe sifiks la
  // olye depase sèy la.
  readonly MAX_LINE1_LENGTH = 100;

  // 10 nov 2026 — ZiiroPay rejte city ki depase 20 karaktè ("City must be a
  // string or array type with a maximum length of '20'", konfime AN LIVE pou
  // kont jundecilien77@gmail.com, city 22 karaktè). Kyc.city pa touche, sèlman
  // valè voye bay founisè a koupe.
  readonly MAX_CITY_LENGTH = 20;

  // 11 nov 2026 — ZiiroPay aksepte sèlman lèt (ak aksan), tirè, apostwòf,
  // pwen, espas nan city ("City can contain only letters, hyphens,
  // apostrophes, periods, and spaces", konfime AN LIVE). Retire nenpòt lòt
  // senbòl. Vigil jere apa (menm lojik ak chif la pi ba): premye segman =
  // city, rès la ajoute nan line1 (egzanp "Delmas, Port-au-Prince" → city
  // "Delmas", line1 resevwa ", Port-au-Prince") — Kyc.city/line1 nan BDD a
  // pa touche, sèlman valè voye bay founisè a.
  private stripDisallowedCitySymbols(value: string): string {
    return value.replace(/[^\p{L}\s'.-]/gu, '');
  }

  private appendSegmentToLine1(currentLine1: string, segment: string): string {
    const trimmedSegment = segment.trim();
    if (!trimmedSegment || currentLine1.includes(trimmedSegment)) return currentLine1;
    const suffix = `, ${trimmedSegment}`;
    const available = this.MAX_LINE1_LENGTH - currentLine1.length;
    return available > 2 ? currentLine1 + suffix.slice(0, available) : currentLine1;
  }

  private splitCityOnComma(cityValue: string, line1Value: string): { city: string; line1: string } {
    const commaIndex = cityValue.indexOf(',');
    if (commaIndex === -1) return { city: cityValue, line1: line1Value };
    const before = cityValue.slice(0, commaIndex).trim();
    const after = cityValue.slice(commaIndex + 1).trim();
    if (!before) return { city: cityValue, line1: line1Value };
    return { city: before, line1: this.appendSegmentToLine1(line1Value, after) };
  }

  sanitizeCityForProvider(
    city: string | null | undefined,
    line1: string | null | undefined,
  ): { city: string; line1: string } {
    const finalize = (c: string, l: string) => ({
      city: c.replace(/\s+/g, ' ').trim().slice(0, this.MAX_CITY_LENGTH),
      line1: l,
    });
    const safeCity = city || '';
    const safeLine1 = line1 || '';

    if (!/\d/.test(safeCity)) {
      const split = this.splitCityOnComma(safeCity, safeLine1);
      return finalize(this.stripDisallowedCitySymbols(split.city), split.line1);
    }

    const cleanCity = safeCity.replace(/\d+/g, '').replace(/\s+/g, ' ').trim();
    if (!cleanCity) return finalize(safeCity, safeLine1);

    const trimmedCity = safeCity.trim();
    if (safeLine1.includes(trimmedCity)) {
      const split = this.splitCityOnComma(cleanCity, safeLine1);
      return finalize(this.stripDisallowedCitySymbols(split.city), split.line1);
    }

    const lineWithDigitSuffix = this.appendSegmentToLine1(safeLine1, trimmedCity);
    const split = this.splitCityOnComma(cleanCity, lineWithDigitSuffix);
    return finalize(this.stripDisallowedCitySymbols(split.city), split.line1);
  }

  // 27 nov 2026 — ZiiroPay egzije postal_code ("Postal code is required").
  // Anpil Kyc gen zipCode vid (ansyen fòm nan pa t kolekte l). Olye nou jete
  // yon echèk garanti, nou DEDUI kòd postal la apati city a — SÈLMAN nan moman
  // kreyasyon kat la (resolveProviderPostalCode()). Kyc nan BDD a PA touche.
  // Konparezon san sansib kas ni aksan (normalizeCityKey).
  readonly HAITI_CITY_POSTAL: Record<string, string> = {
    'port-au-prince': 'HT6110',
    'petion-ville': 'HT6140',
    delmas: 'HT6120',
    carrefour: 'HT6130',
    jacmel: 'HT9110',
    'les cayes': 'HT8110',
    'cap-haitien': 'HT1110',
    gonaives: 'HT4110',
    'saint-marc': 'HT5110',
    jeremie: 'HT7110',
    hinche: 'HT3110',
    'port-de-paix': 'HT2110',
    'fort-liberte': 'HT1210',
    miragoane: 'HT7210',
  };
  readonly DEFAULT_HAITI_POSTAL = 'HT6110';

  // 30 nov 2026 — ZiiroPay exige aussi un `state` non vide ("The state field
  // is required", confirmé live pour bobbs888 dont le formulaire maison avait
  // laissé state=""). Symétrique à HAITI_CITY_POSTAL : mêmes clés (via
  // normalizeCityKey), département d'Haïti correspondant. Ville inconnue →
  // DEFAULT_HAITI_DEPARTMENT. Sert UNIQUEMENT au payload fournisseur (jamais écrit en BDD).
  readonly HAITI_CITY_DEPARTMENT: Record<string, string> = {
    'port-au-prince': 'Ouest',
    'petion-ville': 'Ouest',
    delmas: 'Ouest',
    carrefour: 'Ouest',
    jacmel: 'Sud-Est',
    'les cayes': 'Sud',
    'cap-haitien': 'Nord',
    gonaives: 'Artibonite',
    'saint-marc': 'Artibonite',
    jeremie: "Grand'Anse",
    hinche: 'Centre',
    'port-de-paix': 'Nord-Ouest',
    'fort-liberte': 'Nord-Est',
    miragoane: 'Nippes',
  };
  readonly DEFAULT_HAITI_DEPARTMENT = 'Ouest';

  // Format accepté par ZiiroPay pour postal_code : 3 à 12 caractères
  // alphanumériques, espaces et tirets. Un zip hors format (ex. "13") était
  // envoyé tel quel et rejeté — désormais traité comme vide (repli ville).
  readonly POSTAL_CODE_FORMAT = /^[A-Za-z0-9 -]{3,12}$/;

  // Minuscule, sans accents, sans chiffres/symboles (garde lettres/espaces/tirets).
  // Ex: "Pétion-Ville" → "petion-ville", "Delmas 71" → "delmas".
  private normalizeCityKey(city: string | null | undefined): string {
    return (city || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Si zipCode rempli ET au bon format (POSTAL_CODE_FORMAT) → on le garde tel
  // quel. Sinon (vide OU format invalide, ex. "13" rejeté "3 to 12 characters")
  // → repli sur la ville ; ville inconnue → DEFAULT_HAITI_POSTAL (HT6110).
  // 30 nov 2026 — avant, tout zip non vide était envoyé aveuglément et un zip
  // hors format causait un rejet fournisseur. BDD jamais modifiée.
  resolveProviderPostalCode(
    zipCode: string | null | undefined,
    city: string | null | undefined,
  ): { code: string; usedFallback: boolean; matchedCity: boolean } {
    const trimmed = (zipCode || '').trim();
    if (trimmed && this.POSTAL_CODE_FORMAT.test(trimmed)) {
      return { code: trimmed, usedFallback: false, matchedCity: false };
    }
    const mapped = this.HAITI_CITY_POSTAL[this.normalizeCityKey(city)];
    return mapped
      ? { code: mapped, usedFallback: true, matchedCity: true }
      : { code: this.DEFAULT_HAITI_POSTAL, usedFallback: true, matchedCity: false };
  }

  // Symétrique à resolveProviderPostalCode(). Si `state` rempli → gardé tel quel
  // (trimmé). Sinon déduit le département depuis la ville ; ville inconnue →
  // DEFAULT_HAITI_DEPARTMENT ("Ouest"). Protège les DEUX chemins KYC (formulaire
  // maison où state est optionnel, et Sumsub quand addr.state est absent) car
  // les deux alimentent user.kyc.state, lu ici. BDD jamais modifiée.
  resolveProviderState(
    state: string | null | undefined,
    city: string | null | undefined,
  ): { value: string; usedFallback: boolean; matchedCity: boolean } {
    const trimmed = (state || '').trim();
    if (trimmed) return { value: trimmed, usedFallback: false, matchedCity: false };
    const mapped = this.HAITI_CITY_DEPARTMENT[this.normalizeCityKey(city)];
    return mapped
      ? { value: mapped, usedFallback: true, matchedCity: true }
      : { value: this.DEFAULT_HAITI_DEPARTMENT, usedFallback: true, matchedCity: false };
  }

  // Fee constants
  private readonly CARD_CREATION_FEE_USD = 2.50;
  private readonly CARD_RECHARGE_FEE_FLAT_USD = 1.90;
  private readonly CARD_RECHARGE_FEE_PCT = 0.019;
  private readonly OZAMAPAY_RECHARGE_FEE_PCT = 0.02;
  private readonly MASTER_ID = process.env.OZAMAPAY_MASTER_ID as string;

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private mailService: MailService,
    private ziiropayCorrelationService: ZiiropayCorrelationService,
    private alertCooldown: AlertCooldownService,
  ) {
    this.PUBLIC_KEY = this.config.get<string>('STROWALLET_PUBLIC_KEY') ?? '';
    this.ZIIROPAY_PUBLIC_KEY = this.config.get<string>('ZIIROPAY_PUBLIC_KEY') ?? '';
    const stage = this.config.get<string>('ZIIROPAY_ROUTING_STAGE');
    this.ZIIROPAY_ROUTING_STAGE = stage === 'read' || stage === 'full' ? stage : 'off';
  }

  // ─── HELPER ────────────────────────────────────────────────────────────────

  async getExchangeRate(): Promise<number> {
    // 9 okt 2026 — CARD_RATE te yon kle jele depi me (pa gen kontwòl admin,
    // pa gen istorik), alòske USD_HTG se vrè referans aktyèl la, deja itilize
    // pa giftcards/wallet/admin AK pa app mobil la pou menm aperçu rechaj sa
    // a — switch la aliyen backend la ak tout rès sistèm nan, san release mobil.
    const rate = await this.prisma.rate.findUnique({
      where: { key: 'USD_HTG' },
    });
    if (!rate) throw new BadRequestException('Taux de change USD introuvable');
    return Number(rate.value);
  }

  private async nfcPost(endpoint: string, params: Record<string, string>) {
    const base = this.resolveBaseUrl(endpoint);
    // ziiropay.com 301-redirects trailing-slash URLs to the slash-less form —
    // Axios follows 301s by converting POST to GET, which silently corrupts
    // the request. strowallet.com needs the trailing slash; ziiropay.com must
    // not have one.
    const url = base === this.BASE_URL_ZIIROPAY ? `${base}/${endpoint}` : `${base}/${endpoint}/`;
    // 4 oct 2026 — id_front_image (base64, jiska ~1MB konfime pa StroWallet)
    // PA DWE janm ale nan URL/query string la (sa a se egzakteman sa ki te
    // lakòz 414 "Request-URI Too Large" nou te wè pi bonè). Retire l apa epi
    // voye l nan kò (body) requête POST la kòm form-urlencoded — tout lòt chan
    // yo rete nan query string tankou avan, paske sa deja teste AN LIVE san
    // pwoblèm pou tout lòt wout yo (fund-withdraw-nfccard, create-nfc-card,
    // elatriye). Laravel (backend StroWallet/ZiiroPay) li chan ni nan body ni
    // nan query san distenksyon, kidonk separasyon sa a san danje.
    const { id_front_image, ...restParams } = params;
    // ziiropay.com konfime AN LIVE (2 oct 2026): "mode" fè cardkyc rejte nèt
    // ({"errors":{"mode":["The selected mode is invalid."]}}) — chan an pa
    // itilize sou ziiropay.com ditou (kle dashboard la detèmine live/sandbox).
    // Tout 5 wout "always ziiropay" yo teste AN LIVE san "mode" — omèt li pou
    // yo tout, pa sèlman cardkyc, pou rete koheran ak sa ki konfime.
    const payload =
      base === this.BASE_URL_ZIIROPAY
        ? { public_key: this.ZIIROPAY_PUBLIC_KEY, ...restParams }
        : { public_key: this.PUBLIC_KEY, mode: this.MODE, ...restParams };
    const body = id_front_image !== undefined ? new URLSearchParams({ id_front_image }) : null;
    let data: any;
    if (isStaging()) {
      data = mockStrowalletResponse(endpoint);
    } else {
      try {
        assertNoRealProviderCallInStaging('StroWallet/ZiiroPay');
        ({ data } = await axios.post(url, body, { params: payload }));
      } catch (error: any) {
        const detail = error?.response?.data;
        this.logger.error(`Strowallet API error [${endpoint}]: ${JSON.stringify(detail) ?? error?.message}`);
        throw this.strowalletFailure(detail ?? error?.message);
      }
    }
    if (data?.success === false || data?.status === false) {
      this.logger.error(`Strowallet error [${endpoint}]: ${JSON.stringify(data)}`);
      throw this.strowalletFailure(data);
    }
    return data;
  }

  // Kliyan an toujou wè mesaj jenerik la (BadRequestException.message) — pa
  // janm mesaj brit StroWallet la. `strowalletDetail` se yon chan siplemantè,
  // admin-sèlman, pou call site yo ka anrejistre l nan CardCreationFailure.
  private strowalletFailure(detail: unknown): BadRequestException {
    const err = new BadRequestException('Nou rankontre yon pwoblèm teknik. Tanpri eseye ankò pita oswa kontakte sipò OZAMAPAY.');
    (err as any).strowalletDetail = typeof detail === 'string' ? detail : JSON.stringify(detail);
    return err;
  }

  // Maske kle API ak nimewo kat anvan yo rive nan console.error — pa janm
  // ekri sekrè oswa PAN brit nan log yo.
  private redactSensitive(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((v) => this.redactSensitive(v));
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        out[k] = /key|secret|card.?number|\bpan\b|cvv/i.test(k) ? '[REDACTED]' : this.redactSensitive(v);
      }
      return out;
    }
    return value;
  }

  // Lis blanch chan NON-PÈSONÈL yo ka sòti nan repons cardkyc StroWallet la.
  // Nenpòt lòt chan (non, dat nesans, ID, adrès, telefòn, imèl, elatriye) pa
  // dwe janm rive nan log — pou chan enkoni nou sèlman note non chan an.
  private readonly KYC_LOG_ALLOWLIST = ['status', 'message', 'reason', 'comment', 'rejectlabels', 'rejectreasons', 'error', 'errors'];

  private summarizeKycResponseForLog(kycResponse: unknown): Record<string, unknown> {
    const payload = (kycResponse as any)?.response ?? (kycResponse as any)?.data ?? kycResponse;
    const summary: Record<string, unknown> = {};
    const unknownFields: string[] = [];
    if (payload && typeof payload === 'object') {
      for (const [k, v] of Object.entries(payload as Record<string, unknown>)) {
        const normalized = k.toLowerCase().replace(/[_-]/g, '');
        if (this.KYC_LOG_ALLOWLIST.includes(normalized)) {
          summary[k] = this.redactSensitive(v);
        } else {
          unknownFields.push(k);
        }
      }
    }
    if (unknownFields.length) summary.unknownFields = unknownFields;
    return summary;
  }

  // 11 nov 2026 — menm lis blanch ak summarizeKycResponseForLog() (status/
  // message/reason/comment/rejectLabels/rejectReasons/error/errors), men pou
  // SOVE nan CardCreationFailure.providerReason (pa sèlman log). `detail` ka
  // swa yon objè brit (statusResponse soti nan cardkycstatus) swa yon string
  // (err.strowalletDetail — li menm ka yon JSON.stringify oswa yon mesaj
  // tèks plat tankou `cardkyc status="rejected", pa "approved"`). Retire
  // unknownFields (sa a se non chan sèlman, men pa fè pati lis blanch la
  // egzakteman — nou rete estrik: SÈLMAN 8 chan yo). Jamais completion_link/
  // kyc_id/reference/customer_id/email (yo tonbe nan unknownFields, jete).
  extractProviderReasonFromDetail(detail: unknown): string | null {
    let parsed: unknown = detail;
    if (typeof detail === 'string') {
      try {
        parsed = JSON.parse(detail);
      } catch {
        parsed = { message: detail };
      }
    }
    const { unknownFields, ...allowlisted } = this.summarizeKycResponseForLog(parsed);
    if (!Object.keys(allowlisted).length) return null;
    return JSON.stringify(allowlisted).slice(0, 1000);
  }

  // StroWallet konfime (2026-08-08): echèk "Using fake details" — adrès Miami
  // ak telefòn Ameriken fiktif nou te itilize a se rezon prensipal echèk
  // create-nfc-card yo. Rezoud vrè non/telefòn kliyan an pou payload StroWallet
  // — itilize pa createAndFundCard ak createReplacementCard pou yo rete koheran.
  private resolveNfcIdentity(user: {
    name: string | null;
    phone: string | null;
    kyc: { phoneNumber?: string | null; firstName?: string | null; lastName?: string | null } | null;
  }) {
    // StroWallet konfime (14 out 2026): "Name should not have space" pou
    // last_name — men ~8% kliyan Ayisyen gen non fanmi 2 mo (egzanp "JEAN
    // PIERRE", "ST FLEUR"). Sèvi ak Kyc.firstName/lastName (verifye pa ajan
    // kont dokiman ID a pandan revizyon KYC) olye de devine lòd mo nan
    // user.name, ki ka estoke "SIREN Non1 Non2" (non fanmi DEVAN) pou kèk
    // kliyan — sa te bay yon last_name FO (yon mo ki soti nan prenon an).
    let firstName: string;
    let lastName: string;
    if (user.kyc?.firstName && user.kyc?.lastName) {
      firstName = user.kyc.firstName.trim();
      lastName = user.kyc.lastName.trim().replace(/\s+/g, '-');
    } else {
      // Fallback: user.name pa gen okenn garanti lòd, men se sèl sous ki
      // rete si Kyc pa gen firstName/lastName ranpli.
      const nameParts = (user.name || 'OZAMA USER').trim().split(/\s+/).filter(Boolean);
      lastName = nameParts[nameParts.length - 1] || 'USER';
      firstName = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : lastName;
    }

    // Kyc.phoneNumber se vrè sous done a (kolekte pandan KYC, 93% ranpli);
    // User.phone se yon chan segondè ki ra ranpli (2.8%), sitou pou nimewo
    // etranje. Fòma entènasyonal san '+' StroWallet mande.
    const rawPhone = (user.kyc?.phoneNumber && user.kyc.phoneNumber.trim() !== '')
      ? user.kyc.phoneNumber
      : user.phone;
    if (!rawPhone) {
      throw new BadRequestException(
        'Ou dwe genyen yon nimewo telefòn valid nan pwofil ou pou kreye yon kat vityèl. Tanpri mete l ajou.'
      );
    }
    const digits = rawPhone.replace(/[^\d]/g, '');
    const phone = digits.length === 8 ? `509${digits}` : digits;
    const dialCode = this.resolveDialCode(digits);

    return { firstName, lastName, phone, dialCode };
  }

  // 2 oct 2026 — FAZ 0: dial_code te hardcode '+509' pou TOUT kliyan, menm
  // lè nimewo telefòn yo se yon vrè nimewo etranje (ex: kliyan dyaspora ak
  // yon selilè Ameriken) — sa voye yon enkoyerans bay cardkyc (dial_code
  // ≠ peyi vrè nimewo a), ki ka kontribye nan yon rejè. Menm sipozisyon ak
  // rès `resolveNfcIdentity()`: 8 chif = nimewo lokal ayisyen san kòd peyi
  // (509 ajoute separeman pi wo). Lòt longè sipoze gen pwòp kòd peyi li deja
  // ladan — dedwi l nan yon lis prefiks rekonèt, PI LONG anvan pi kout (pou
  // '1' pa match anvan '33' pa egzanp). Lis la pa egzostif — ajoute plis
  // kòd si lòt peyi parèt nan baz kliyan nou an. '+509' rete defo si pa gen
  // match (prezève ansyen kòmpòtman pou ka ki pa idantifye).
  private readonly KNOWN_DIAL_CODE_PREFIXES = ['509', '33', '49', '44', '34', '55', '56', '1'];

  resolveDialCode(digits: string): string {
    if (digits.length === 8) return '+509';
    if (digits.length === 10 && /^(809|829|849)/.test(digits)) return '+1';
    const match = this.KNOWN_DIAL_CODE_PREFIXES.find((code) => digits.startsWith(code));
    return match ? `+${match}` : '+509';
  }

  // 10 nov 2026 — ZiiroPay rejte client ki poko gen 18 an ("Customer must be
  // at least 18 years old", konfime AN LIVE) — kalkil kalandriye (pa senpleman
  // ane - ane) pou jou/mwa fèt la konte kòrèkteman.
  calculateAgeYears(dateOfBirth: Date | string): number {
    const dob = new Date(dateOfBirth);
    const now = new Date();
    let age = now.getFullYear() - dob.getFullYear();
    const hasHadBirthdayThisYear =
      now.getMonth() > dob.getMonth() ||
      (now.getMonth() === dob.getMonth() && now.getDate() >= dob.getDate());
    if (!hasHadBirthdayThisYear) age--;
    return age;
  }

  // 10 nov 2026 — ZiiroPay rejte last_name/first_name ak ponktiyasyon ("last_name
  // must use English letters only", konfime AN LIVE pou kont justeemerson@gmail.com,
  // lastName="E.Juste"). Retire ponktiyasyon (pwen, vigil, apostwòf, elatriye) men
  // kenbe lèt (ansanm ak aksan — pa chanje sa), espas ak tirè. Kyc.firstName/
  // lastName nan BDD a pa touche, sèlman valè voye bay founisè a. Kolapse espas
  // miltip ki ta rete apre retire senbòl yo (egzanp "D'Angelo, Jr." → "D Angelo
  // Jr" san kolapse, pa "DAngelo Jr").
  sanitizeNameForProvider(name: string): string {
    return name
      .replace(/[^\p{L}\s-]/gu, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // 10 nov 2026 — verifikasyon (wè kyc.controller.ts: PATCH
  // /kyc/address egziste men "pa gen UI mobil/web ki itilize l kounye a";
  // CreateKycDto pa gen chan pou firstName/lastName apre APPROVED, e
  // KycService.submitKyc jete 'KYC deja apwouve' si kont la deja APPROVED) —
  // yon kliyan PA KA korije zip ni non li nan pwofil li apre apwobasyon,
  // kidonk mesaj sa yo pa dwe envite l "ajoute"/"korije" yon bagay li pa ka
  // touche — yo dwe redirije l bay sipò OZAMAPAY.
  readonly KYC_FIELD_NEEDS_SUPPORT_MESSAGE =
    'Nou pa ka kreye kat la ak enfòmasyon sa yo. Tanpri kontakte sipò OZAMAPAY, nou pral ede w korije l.';

  // 10 nov 2026 — tradui SÈLMAN mesaj rejè cardkyc ki gen yon rezon idantifye
  // (4 ka). `null` = pa gen match → call site dwe kenbe erè orijinal la san
  // chanjman (pa gen mesaj jenerik defo isit la ankò).
  translateCardkycRejectionMessage(detail: unknown): string | null {
    const text = typeof detail === 'string' ? detail : JSON.stringify(detail ?? '');
    if (/at least 18 years old/i.test(text)) {
      return 'Ou dwe gen omwen 18 an pou kreye yon kat.';
    }
    if (/English letters only/i.test(text)) {
      return this.KYC_FIELD_NEEDS_SUPPORT_MESSAGE;
    }
    if (/Postal code is required/i.test(text)) {
      return this.KYC_FIELD_NEEDS_SUPPORT_MESSAGE;
    }
    if (/already matches this phone under a different email/i.test(text)) {
      return 'Nimewo telefòn sa a deja asosye ak yon lòt kont. Kontakte sipò OZAMAPAY.';
    }
    return null;
  }

  // cardkyc (ziiropay.com) mande id_front_image an Base64. 4 oct 2026 —
  // StroWallet konfime OFISYÈLMAN (pa sipò) ke vrè sèy la se yon string
  // base64 ki PA depase 1MB (~1,398,000 karaktè), PA 8,000 karaktè nou te
  // sipoze a pi bonè. 8,000 te yon sèy fo bati sou erè 414 nou te wè AN
  // LIVE 2 oct 2026 — erè sa a te lakòz pa yon BUG SEPARE (id_front_image
  // ki t ap pase nan URL/query string olye kò/body requête a, wè nfcPost())
  // ki te konprese imaj la SAN rezon jiska 25-30% kalite, sa ki te lakòz
  // ziiropay/Sumsub rejte ak "DATANOTREADABLE" (konfime AN LIVE pou kont
  // oliviergreffin20@gmail.com) — menm kategori rejè ak "PHOTOS_INSATISFAISANTES"
  // nou wè pou lòt kliyan nan dashboard la. Kounye a id_front_image ale nan
  // body (pa URL), kidonk pa gen limit pratik liye ak longè URL ankò — sèy la
  // se vrè limit StroWallet la (1MB), ak yon maj sekirite.
  private readonly ID_FRONT_IMAGE_BASE64_THRESHOLD = 1_200_000;

  // 4 oct 2026 — itilize sèlman nan ka ra kote imaj orijinal la (anvan menm
  // konvèsyon) depase 1MB base64 (~900KB done brit). 800px/kalite 85% bay yon
  // imaj klè, byen lizib pou OCR Sumsub, pandan li rete byen anba sèy 1MB la.
  private readonly ID_FRONT_IMAGE_RESIZE_WIDTH = 800;
  private readonly ID_FRONT_IMAGE_JPEG_QUALITY = 85;

  // 3 déc 2026 — accepte désormais la ligne Kyc (pas seulement l'URL). Deux cas :
  //  • KYC Sumsub (idImage = `sumsub:{applicantId}`) → télécharge la pièce
  //    APPROUVÉE EN MÉMOIRE via l'API Sumsub (inspectionId + imageId stockés à
  //    l'approbation). Aucun stockage. Si Sumsub ne répond pas / référence
  //    incomplète → échec PROPRE (BadRequest) AVANT tout débit : l'appelant
  //    (createAndFundCard) débite le wallet APRÈS cet appel.
  //  • Ancien KYC maison → GET de l'URL ImageKit (comportement inchangé).
  private async resolveIdFrontImageBase64(
    kyc:
      | { idImage?: string | null; sumsubInspectionId?: string | null; sumsubImageId?: string | null }
      | null
      | undefined,
  ): Promise<string> {
    const originalBuffer = await this.loadIdFrontBuffer(kyc);
    return this.compressIdFrontImageBase64(originalBuffer);
  }

  private async loadIdFrontBuffer(
    kyc:
      | { idImage?: string | null; sumsubInspectionId?: string | null; sumsubImageId?: string | null }
      | null
      | undefined,
  ): Promise<Buffer> {
    const idImage = kyc?.idImage || '';
    if (isSumsubImageRef(idImage)) {
      const inspectionId = kyc?.sumsubInspectionId;
      const imageId = kyc?.sumsubImageId;
      if (!inspectionId || !imageId) {
        this.logger.error(
          '[kyc-image] référence vérification incomplète (inspectionId/imageId manquant) — carte refusée AVANT tout débit',
        );
        throw new BadRequestException(
          'Verifikasyon idantite w poko konplètman pare pou kreye kat la. Tanpri kontakte sipò OZAMAPAY.',
        );
      }
      try {
        return await downloadSumsubIdDocImage(inspectionId, imageId);
      } catch (e: any) {
        this.logger.error(
          `[kyc-image] échec téléchargement photo pièce d'identité — carte refusée AVANT tout débit — ${e?.message ?? e}`,
        );
        throw new BadRequestException(
          'Nou pa ka jwenn foto pyès idantite w kounye a. Tanpri eseye ankò nan kèk minit — anyen pa debite.',
        );
      }
    }
    // Ancien KYC maison : la pièce est une URL (ImageKit).
    const imageResp = await axios.get(idImage, { responseType: 'arraybuffer' });
    return Buffer.from(imageResp.data as ArrayBuffer);
  }

  private async compressIdFrontImageBase64(originalBuffer: Buffer): Promise<string> {
    const originalBase64 = originalBuffer.toString('base64');
    if (originalBase64.length <= this.ID_FRONT_IMAGE_BASE64_THRESHOLD) {
      return originalBase64;
    }
    const resizedBuffer = await sharp(originalBuffer)
      .resize({ width: this.ID_FRONT_IMAGE_RESIZE_WIDTH, withoutEnlargement: true })
      .jpeg({ quality: this.ID_FRONT_IMAGE_JPEG_QUALITY })
      .toBuffer();
    const resizedBase64 = resizedBuffer.toString('base64');
    this.logger.log(`id_front_image konprese: ${originalBase64.length} -> ${resizedBase64.length} karaktè base64`);
    return resizedBase64;
  }

  private async nfcGet(endpoint: string, params: Record<string, string>) {
    const base = this.resolveBaseUrl(endpoint);
    // Same trailing-slash 301 quirk as nfcPost() — harmless for GET (method
    // is preserved across the redirect) but kept consistent for both.
    const url = base === this.BASE_URL_ZIIROPAY ? `${base}/${endpoint}` : `${base}/${endpoint}/`;
    // Menm rezon ak nfcPost() — "mode" omèt pou wout ziiropay.com yo.
    const payload =
      base === this.BASE_URL_ZIIROPAY
        ? { public_key: this.ZIIROPAY_PUBLIC_KEY, ...params }
        : { public_key: this.PUBLIC_KEY, mode: this.MODE, ...params };
    let data: any;
    if (isStaging()) {
      data = mockStrowalletResponse(endpoint);
    } else {
      try {
        assertNoRealProviderCallInStaging('StroWallet/ZiiroPay');
        ({ data } = await axios.get(url, { params: payload }));
      } catch (error: any) {
        this.logger.error(`Strowallet GET error [${endpoint}]: ${error?.message}`);
        throw new BadRequestException('Nou rankontre yon pwoblèm teknik. Tanpri eseye ankò pita oswa kontakte sipò OZAMAPAY.');
      }
    }
    if (data?.success === false || data?.status === false) {
      this.logger.error(`Strowallet GET failed [${endpoint}]: ${JSON.stringify(data)}`);
      throw new BadRequestException('Nou rankontre yon pwoblèm teknik. Tanpri eseye ankò pita oswa kontakte sipò OZAMAPAY.');
    }
    return data;
  }

  // Yon itilizatè pa ta dwe janm gen 2 kat StroWallet ki kalifye pou
  // ACTIVE/FROZEN an menm tan, men sa rive (egzanp: race condition
  // doub-kreyasyon, 8 out) — `findFirst` san orderBy sou yon enum PA garanti
  // ki ranje l retounen, kidonk yon kat FROZEN "fantom" ka parèt olye vrè
  // kat ACTIVE la. Toujou priyorize ACTIVE anvan FROZEN pou anpeche sa.
  //
  // 31 out 2026 — filtre pa provider: yon itilizatè ka gen 1 kat StroWallet
  // + 1 kat BSICards an menm tan kounye a (wè BSICardsService pou menm
  // chanjman an). San filt sa a, yon aksyon StroWallet (freeze, fund, get
  // secret details) ta ka pran kat BSICards la pa erè.
  private async findActiveOrFrozenCard(userId: string) {
    return (
      (await this.prisma.virtualCard.findFirst({ where: { userId, provider: 'STROWALLET_NFC', status: 'ACTIVE' } })) ??
      (await this.prisma.virtualCard.findFirst({ where: { userId, provider: 'STROWALLET_NFC', status: 'FROZEN' } }))
    );
  }

  // Anrejistre echèk create-nfc-card (admin-sèlman, wè CardCreationFailure nan
  // schema.prisma) epi alète ekip la lè yon kliyan rive omwen 2 echèk
  // konsekitif san okenn siksè ant yo. Cooldown pa itilizatè (3h) ranplase
  // ansyen `=== 2` a (ki te voye YON SÈL alèt pou tout tan, menm si pwoblèm
  // nan te kontinye) — kounye a li re-alète chak 3h si echèk yo pèsiste.
  private async recordCardCreationFailure(
    userId: string,
    email: string,
    context: 'CREATE' | 'REPLACEMENT',
    errorMessage: string,
    providerReason?: string | null,
  ): Promise<void> {
    // 11 nov 2026 — providerReason pwoteje: si migrasyon
    // add_card_creation_failure_provider_reason poko aplike (chan pa
    // egziste ankò nan BDD), ekri a ta echwe san sa a — re-eseye san chan
    // an olye kite tout echèk kardkyc rete san anrejistre.
    try {
      await this.prisma.cardCreationFailure.create({
        data: { userId, email, context, errorMessage, ...(providerReason ? { providerReason } : {}) },
      });
    } catch (err: any) {
      if (!providerReason) throw err;
      this.logger.warn(
        `[CardCreationFailure] Ekriti ak providerReason echwe (migrasyon posib poko aplike) — re-eseye san li: ${err?.message}`,
      );
      await this.prisma.cardCreationFailure.create({ data: { userId, email, context, errorMessage } });
    }

    const lastCard = await this.prisma.virtualCard.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const consecutiveFailures = await this.prisma.cardCreationFailure.count({
      where: { userId, ...(lastCard ? { createdAt: { gt: lastCard.createdAt } } : {}) },
    });

    if (consecutiveFailures >= 2) {
      const canSend = await this.alertCooldown.shouldSend(`card-creation-failure:${userId}`);
      if (canSend) {
        const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
        if (user) {
          await this.mailService.sendCardCreationFailureAlert(user.email, user.name, userId, context, errorMessage);
        }
      }
    }
  }

  // ─── HEALTH CHECK ────────────────────────────────────────────────────────────

  async checkHealth(): Promise<{ status: 'ok' | 'error'; message?: string }> {
    // 2 oct 2026 — resolveBaseUrl('fetch-nfccard-detail') toujou retounen
    // ziiropay.com kounye a (ZIIROPAY_ALWAYS_ENDPOINTS), kidonk kle a dwe
    // ZIIROPAY_PUBLIC_KEY — pa STROWALLET_PUBLIC_KEY, menmsi non fonksyon
    // sa a ta sijere strowallet.com. Trailing-slash/mode PA touche isit la
    // (menm egzansyon ak ziiropay-correlation.service.ts — tikè separe).
    const url = `${this.resolveBaseUrl('fetch-nfccard-detail')}/fetch-nfccard-detail/`;
    try {
      await axios.get(url, {
        params: { public_key: this.ZIIROPAY_PUBLIC_KEY, mode: this.MODE, card_id: 'health-check' },
        timeout: 10000,
      });
      return { status: 'ok' };
    } catch (error: any) {
      // Any HTTP response from Strowallet (even 4xx) means the API is reachable
      if (error?.response) return { status: 'ok' };
      this.logger.warn(`Strowallet health check failed: ${error?.message}`);
      return { status: 'error', message: 'Strowallet unreachable' };
    }
  }

  // ─── 1. CREATE NFC CARD (otomatik, pa bezwen compliance review) ─────────────

  // Odit sekirite n°6 — yon sèl kreyasyon kat an kou alafwa pou menm kliyan
  // an (web, app oswa relans otomatik apre koreksyon adrès). Yon dezyèm
  // demann pandan premye a ap travay refize ak mesaj "kreyasyon an kou" ki
  // te deja egziste a.
  private readonly cardCreationLock = new InFlightKeyLock();

  async createAndFundCard(userId: string, amountUsd: number) {
    if (!this.cardCreationLock.tryAcquire(userId)) {
      throw new BadRequestException(PENDING_VERIFICATION_MESSAGE);
    }
    try {
      return await this.createAndFundCardLocked(userId, amountUsd);
    } finally {
      this.cardCreationLock.release(userId);
    }
  }

  private async createAndFundCardLocked(userId: string, amountUsd: number) {
    amountUsd = Number(amountUsd);
    if (!Number.isFinite(amountUsd) || amountUsd < 3 || amountUsd > 500) {
      throw new BadRequestException('Montan dwe ant $3 ak $500');
    }

    // Verifye pa gen kat StroWallet ki poko rezoud — ACTIVE/FROZEN (kat ki egziste toujou) oswa
    // PENDING_RECHARGE (CardTerminationService ap toujou veye l, pa dwe gen 2 kreyasyon
    // pou menm kliyan an). TERMINATED/REPLACED san sa yo vle di lifecycle a fin rezoud,
    // OK pou kliyan an kreye yon nouvo kat li menm. Filtre pa provider (31 out 2026) —
    // yon kat BSICards aktif pa dwe bloke kreyasyon yon kat StroWallet.
    const existing = await this.prisma.virtualCard.findFirst({
      where: { userId, provider: 'STROWALLET_NFC', status: { in: ['ACTIVE', 'FROZEN', 'PENDING_RECHARGE'] } },
    });
    if (existing) throw new BadRequestException('Ou genyen yon kat vityèl deja');

    // Odit sekirite n°6 — yon kreyasyon "pending" (cardkyc an verifikasyon,
    // wallet deja debite) poko rezoud : pa kite yon dezyèm kreyasyon pati,
    // sa ta bay de kat (e de debi) pou menm kliyan an.
    const unresolvedPending = await this.prisma.cardCreationPending.findFirst({
      where: { userId, resolvedAt: null },
    });
    if (unresolvedPending) throw new BadRequestException(PENDING_VERIFICATION_MESSAGE);

    // Jwenn done itilizatè
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { wallet: true, kyc: true },
    });
    if (!user?.wallet) throw new NotFoundException('Wallet introuvable');
    if (!user.kyc || user.kyc.status !== 'APPROVED') {
      throw new BadRequestException('KYC ou dwe apwouve pou kreye yon kat');
    }

    // 4 oct 2026 — tcheke anvan nenpòt apèl/debi, pa apre — evite yon rejè
    // cardkyc garanti ("address1 is too short") ki ta gaspiye yon tantativ
    // KYC san rezon. Wè recordAddressBlock() ak isAddressTooShort().
    if (this.isAddressTooShort(user.kyc.line1)) {
      await this.recordAddressBlockAndNotify({
        userId,
        email: user.email,
        name: user.name || 'OZAMA USER',
        amountUsd,
        context: 'CREATE',
      });
      throw new BadRequestException(
        'Adrès ou nan pwofil la twò kout/enkonplè pou n kreye kat la. Nou voye yon imèl ba ou ak enstriksyon pou korije l — pa gen okenn frè, KYC ou rete apwouve.',
      );
    }

    // 10 nov 2026 — menm rezon ak isAddressTooShort() pi wo a: tcheke anvan
    // nenpòt apèl/debi, pa apre — evite rejè cardkyc garanti yo (laj < 18 an,
    // kòd postal vid) ki ta gaspiye yon tantativ KYC san rezon.
    const ageYears = this.calculateAgeYears(user.kyc.dateOfBirth);
    // dat nesans envalid (NaN) oswa yon laj enposib (<1, egzanp dat nan
    // lavni oswa done korompi) — mesaj "18 an" pa ta gen sans la, dirije l
    // bay sipò olye.
    if (Number.isNaN(ageYears) || ageYears < 1) {
      throw new BadRequestException('Dat nesans ou a pa parèt kòrèk. Tanpri kontakte sipò OZAMAPAY.');
    }
    if (ageYears < 18) {
      throw new BadRequestException('Ou dwe gen omwen 18 an pou kreye yon kat.');
    }
    // Kliyan an PA ka korije zip li nan pwofil li apre apwobasyon KYC (wè
    // KYC_FIELD_NEEDS_SUPPORT_MESSAGE pi wo a) — redirije bay sipò olye envite
    // l "ajoute" yon bagay li pa gen aksè pou chanje.
    // 27 nov 2026 — zipCode vid ne doit plus bloquer la création de carte
    // ("Postal code is required"). On le déduit de la ville à CE moment
    // uniquement (resolveProviderPostalCode()) — Kyc en BDD jamais modifié.
    const postal = this.resolveProviderPostalCode(user.kyc.zipCode, user.kyc.city);
    if (postal.usedFallback) {
      this.logger.warn(
        `[postal-fallback] CREATE: zipCode vid — city="${user.kyc.city ?? ''}" → ${postal.code}` +
          (postal.matchedCity ? '' : ' (défaut, ville inconnue)'),
      );
    }
    const trimmedPostalCode = postal.code;

    // 30 nov 2026 — même logique que le code postal pour `state` (ZiiroPay
    // "state field required"). state vide → déduit du département de la ville,
    // uniquement pour le payload fournisseur. Kyc en BDD jamais modifié.
    const stateResolved = this.resolveProviderState(user.kyc.state, user.kyc.city);
    if (stateResolved.usedFallback) {
      this.logger.warn(
        `[state-fallback] CREATE: state vide — city="${user.kyc.city ?? ''}" → ${stateResolved.value}` +
          (stateResolved.matchedCity ? '' : ' (défaut, ville inconnue)'),
      );
    }

    // Renaissance pricing — detèmine si kliyan an elijib pou kat gratis "manm
    // fondatè" (li te peye ansyen frè KYC a e li pa gen OKENN kat, nenpòt estati,
    // jiska kounye a). San flag la, konpòtman ansyen an rete EGZAKTEMAN menm jan.
    let founderFreeGrant = false;
    if (RENAISSANCE_PRICING_ENABLED) {
      const anyCardEver = await this.prisma.virtualCard.findFirst({ where: { userId } });
      if (!anyCardEver) {
        const paidOldKyc = await this.prisma.transaction.findFirst({
          where: { title: 'Frè KYC', senderWalletId: user.wallet.id },
        });
        founderFreeGrant = !!paidOldKyc;
      }
      if (founderFreeGrant) {
        // Kado a se egzakteman $3 — n ap inyore montan kliyan te mande a.
        amountUsd = CARD_INITIAL_BALANCE_USD;
      }
    }

    // Kalkile total an HTG — frè $2.50 kreyasyon absòbe pa OZAMAPAY, pa itilizatè
    // (ansyen konpòtman, lè RENAISSANCE_PRICING_ENABLED=false).
    const exchangeRate = await this.getExchangeRate();
    let totalHtg: number;
    let cardCreationFeeHtg = 0;
    let topUpHtg = 0;
    if (!RENAISSANCE_PRICING_ENABLED) {
      totalHtg = Math.ceil(amountUsd * exchangeRate);
    } else if (founderFreeGrant) {
      totalHtg = 0; // Pa gen debi kliyan — $3 la finanse pa OZAMAPAY, wè pi ba.
    } else {
      cardCreationFeeHtg = CARD_CREATION_FEE_HTG;
      const topUpUsd = Math.max(0, amountUsd - CARD_INITIAL_BALANCE_USD);
      topUpHtg = topUpUsd > 0 ? Math.ceil(topUpUsd * exchangeRate) : 0;
      totalHtg = cardCreationFeeHtg + topUpHtg;
    }

    if (Number(user.wallet.balance) < totalHtg) {
      throw new BadRequestException(
        `Balans ennsifizan. Ou bezwen ${totalHtg} HTG (depò $${amountUsd})`
      );
    }

    const { firstName, lastName, phone, dialCode } = this.resolveNfcIdentity(user);
    // 10 nov 2026 — retire ponktiyasyon nan non/siyati pou cardkyc (wè
    // sanitizeNameForProvider() pi wo a) — Kyc.firstName/lastName pa touche.
    const providerFirstName = this.sanitizeNameForProvider(firstName);
    const providerLastName = this.sanitizeNameForProvider(lastName);

    // Fòmate dat nesans KYC an ISO (YYYY-MM-DD) — fòma cardkyc dokiman
    // readme.io mande ("Date of birth in YYY-MM-DD").
    const isoDob = user.kyc.dateOfBirth
      ? new Date(user.kyc.dateOfBirth).toISOString().slice(0, 10)
      : '1990-01-01';

    // 2 oct 2026 — FAZ 0: id_front_image dwe Base64 (pa URL — li ale nan body
    // requête a, wè nfcPost()); konprese sèlman si li depase vrè limit
    // StroWallet la (1MB, wè resolveIdFrontImageBase64()).
    const idFrontImageBase64 = await this.resolveIdFrontImageBase64(user.kyc);

    // 8 oct 2026 — wè sanitizeCityForProvider(): retire chif nan city (rejte pa
    // ZiiroPay), ajoute l nan line1 voye bay founisè a. Kyc.city/line1 stoke nan
    // DB a pa touche.
    const { city: providerCity, line1: providerLine1 } = this.sanitizeCityForProvider(
      user.kyc.city,
      user.kyc.line1,
    );

    const cardkycParams = {
      first_name: providerFirstName,
      last_name: providerLastName,
      // StroWallet konfime (2026-08-07): pou kliyan Ayisyen, soumèt kat idantite
      // nasyonal la kòm si se te yon paspò — 'national_id' egzije yon fòma NIN
      // Nijeryen (11 chif) ki pa matche fòma Ayisyen an.
      id_type: 'passport',
      id_number: user.kyc.idNumber || '00000000',
      id_front_image: idFrontImageBase64,
      email: user.email,
      // Fòma entènasyonal san '+' (dokiman readme.io) — `phone` deja nan fòma
      // sa a (509XXXXXXXX) pa resolveNfcIdentity().
      phone_number: phone,
      date_of_birth: isoDob,
      // 2 oct 2026 — FAZ 0: dedwi (pa hardcode) — wè resolveDialCode().
      dial_code: dialCode,
      line1: (providerLine1 || '').trim(),
      city: providerCity,
      state: stateResolved.value,
      postal_code: trimmedPostalCode,
      country: this.resolveNfcCountry(user.kyc.country),
      // Chan biznis cardkyc egzije (konfime AN LIVE 2 oct 2026) ki Kyc nou an
      // pa kolekte jodi a — valè jenerik validé AN LIVE (statu "approved"
      // resevwa ak menm valè sa yo), pa done pèsonalize pou chak kliyan.
      occupation: 'Business Owner',
      employment_status: 'self_employed',
      account_purpose: 'personal_use',
      annual_salary: '50000',
      expected_monthly_volume: '5000',
      place_of_birth: providerCity || 'Port-au-Prince',
    };

    // ── Etap 1: Debi wallet sèlman (transaction 1) ──────────────────────────
    // Odit sekirite n°6 — debi KONDISYONÈL atomik (balance >= totalHtg nan
    // WHERE UPDATE a), AVAN nenpòt apèl founisè. Si li pa pase → menm mesaj
    // balans ensifizan an, pa gen apèl founisè, pa gen anyen pou ranbouse.
    const debited = await this.prisma.$transaction((tx) =>
      debitWalletIfSufficient(tx, { userId }, totalHtg),
    );
    if (!debited) {
      throw new BadRequestException(
        `Balans ennsifizan. Ou bezwen ${totalHtg} HTG (depò $${amountUsd})`
      );
    }

    // ── Etap 2: Apèl HTTP ziiropay.com DEYÒ transaction — 2 etap: cardkyc
    // (jwenn/kreye customer_id) epi create-nfc-card (ak customer_id sa a).
    // Restriktire 2 oct 2026 (FAZ 0) — ansyen flow 1-apèl la (tout chan KYC
    // dirèkteman nan create-nfc-card) pa fonksyone ankò: cardkyc sou
    // strowallet.com mouri (405), e create-nfc-card bezwen yon customer_id
    // ki kreye pa cardkyc sou ziiropay.com. Flow sa a konfime AN LIVE.
    let cardId: string;
    try {
      const kycResponse = await this.nfcPost('cardkyc', cardkycParams);
      const customerId =
        kycResponse?.response?.customer_id || kycResponse?.data?.customer_id || kycResponse?.customer_id;
      const kycStatus = kycResponse?.response?.status || kycResponse?.data?.status || kycResponse?.status;
      if (!customerId) throw this.strowalletFailure('cardkyc pa retounen customer_id');
      // 4 oct 2026 — "pending" se yon eta TRANZITWA konfime AN LIVE (rezoud
      // tèt li "approved" kèk minit pita san okenn aksyon) — PA yon echèk.
      // Kenbe wallet debite a, kite pollPendingCardCreations() (chak 30s)
      // konplete kreyasyon an lè cardkyc finalman rezoud.
      if (kycStatus === 'pending') {
        await this.recordPendingCardCreation({
          userId,
          email: user.email,
          customerId,
          name: user.name || 'OZAMA USER',
          amountUsd,
          context: 'CREATE',
          totalHtg,
        });
        return { status: 'PENDING_VERIFICATION' as const, message: PENDING_VERIFICATION_MESSAGE };
      }
      if (kycStatus !== 'approved') {
        console.error('[StroWallet] cardkyc status pa "approved"', {
          userId,
          kycResponse: this.summarizeKycResponseForLog(kycResponse),
        });
        throw this.strowalletFailure(`cardkyc status="${kycStatus}", pa "approved"`);
      }

      const cardResponse = await this.nfcPost('create-nfc-card', {
        customer_id: customerId,
        name: user.name || 'OZAMA USER',
        amount: String(amountUsd),
      });
      cardId = cardResponse?.response?.card_id || cardResponse?.data?.card_id || cardResponse?.card_id;
      if (!cardId) throw this.strowalletFailure('create-nfc-card pa retounen card_id');
    } catch (err) {
      // ── Etap 3: Strowallet echwe → renmbi wallet (NOUVO transaction) ────────
      await this.prisma.$transaction(async (tx) => {
        await tx.wallet.update({
          where: { userId },
          data: { balance: { increment: totalHtg } },
        });
        await tx.transaction.create({
          data: {
            senderWalletId: user.wallet!.id,
            type: 'CARD',
            amount: totalHtg,
            netAmount: totalHtg,
            fee: 0,
            status: 'FAILED',
            description: `Kreyasyon kat vityèl NFC $${amountUsd} ECHWE — renmbi otomatik fèt`,
            reference: `CARD-CREATE-FAIL-${Date.now()}`,
          },
        });
      });
      const strowalletDetail = (err as any)?.strowalletDetail ?? (err as any)?.message ?? 'unknown';
      await this.recordCardCreationFailure(userId, user.email, 'CREATE', strowalletDetail, this.extractProviderReasonFromDetail(strowalletDetail));
      // Si pa gen tradiksyon ki matche, kenbe erè orijinal la san chanjman
      // (menm mesaj jenerik ki te deja la, pa yon nouvo).
      const translatedMessage = this.translateCardkycRejectionMessage(strowalletDetail);
      if (translatedMessage) throw new BadRequestException(translatedMessage);
      throw err;
    }

    // ── Etap 4: Strowallet siksè → kreye VirtualCard + Transaction (NOUVO transaction) ──
    const virtualCard = await this.prisma.$transaction(async (tx) => {
      const card = await tx.virtualCard.create({
        data: {
          userId,
          cardId,
          balance: amountUsd,
          currency: 'USD',
          provider: 'STROWALLET_NFC',
          status: 'ACTIVE',
          isFounderFreeCard: RENAISSANCE_PRICING_ENABLED && founderFreeGrant,
        },
      });

      if (!RENAISSANCE_PRICING_ENABLED) {
        // Ansyen konpòtman an, EGZAKTEMAN menm jan.
        await tx.transaction.create({
          data: {
            senderWalletId: user.wallet!.id,
            type: 'CARD',
            amount: totalHtg,
            netAmount: totalHtg,
            fee: 0,
            status: 'COMPLETED',
            description: `Kreye kat vityèl NFC — $${amountUsd}`,
            reference: `CARD-CREATE-${cardId}`,
          },
        });
        return card;
      }

      if (founderFreeGrant) {
        // Kado "manm fondatè" — $3 finanse pa OZAMAPAY. Ekriti sou wallet
        // MASTER (pa sou kliyan an, li pa peye anyen) pou gen yon tras kont
        // konpable klè separe de frè kreyasyon kat òdinè a.
        const masterWallet = await tx.wallet.findUnique({ where: { userId: this.MASTER_ID } });
        const founderGiftHtg = Math.ceil(CARD_INITIAL_BALANCE_USD * exchangeRate);
        if (masterWallet) {
          const giftTx = await tx.transaction.create({
            data: {
              senderWalletId: masterWallet.id,
              type: 'CARD',
              amount: founderGiftHtg,
              netAmount: founderGiftHtg,
              fee: 0,
              status: 'COMPLETED',
              title: 'Kat gratis manm fondatè',
              description: `OZAMAPAY ofri $${CARD_INITIAL_BALANCE_USD} pou premye kat kliyan ki te peye ansyen KYC a`,
              reference: `CARD-FOUNDER-FREE-${cardId}`,
            },
          });
          const masterBalanceBefore = Number(masterWallet.balance);
          await tx.wallet.update({
            where: { id: masterWallet.id },
            data: { balance: { decrement: founderGiftHtg } },
          });
          await tx.ledgerEntry.create({
            data: {
              walletId: masterWallet.id,
              transactionId: giftTx.id,
              type: 'DEBIT',
              amount: founderGiftHtg,
              balanceBefore: masterBalanceBefore,
              balanceAfter: masterBalanceBefore - founderGiftHtg,
              description: 'Kado kat gratis manm fondatè',
            },
          });
        }
        return card;
      }

      // Frè kreyasyon kat (1500 HTG), separe de rechaj opsyonèl la (si kliyan
      // chwazi chaje plis pase $3 lè kreyasyon an).
      const walletBalanceBeforeFee = Number(user.wallet!.balance);
      const feeTx = await tx.transaction.create({
        data: {
          senderWalletId: user.wallet!.id,
          type: 'CARD',
          amount: cardCreationFeeHtg,
          netAmount: cardCreationFeeHtg,
          fee: 0,
          status: 'COMPLETED',
          title: 'Frè kreyasyon kat',
          description: `Frè kreyasyon kat vityèl NFC (${CARD_CREATION_FEE_HTG} HTG, kat gen $${CARD_INITIAL_BALANCE_USD} enisyal)`,
          reference: `CARD-CREATE-FEE-${cardId}`,
        },
      });
      await tx.ledgerEntry.create({
        data: {
          walletId: user.wallet!.id,
          transactionId: feeTx.id,
          type: 'DEBIT',
          amount: cardCreationFeeHtg,
          balanceBefore: walletBalanceBeforeFee,
          balanceAfter: walletBalanceBeforeFee - cardCreationFeeHtg,
          description: 'Frè kreyasyon kat',
        },
      });

      if (topUpHtg > 0) {
        const topUpTx = await tx.transaction.create({
          data: {
            senderWalletId: user.wallet!.id,
            type: 'CARD',
            amount: topUpHtg,
            netAmount: topUpHtg,
            fee: 0,
            status: 'COMPLETED',
            title: 'Rechaj kat lè kreyasyon',
            description: `Rechaj $${amountUsd - CARD_INITIAL_BALANCE_USD} sou kat la lè kreyasyon`,
            reference: `CARD-CREATE-TOPUP-${cardId}`,
          },
        });
        await tx.ledgerEntry.create({
          data: {
            walletId: user.wallet!.id,
            transactionId: topUpTx.id,
            type: 'DEBIT',
            amount: topUpHtg,
            balanceBefore: walletBalanceBeforeFee - cardCreationFeeHtg,
            balanceAfter: walletBalanceBeforeFee - totalHtg,
            description: 'Rechaj kat lè kreyasyon',
          },
        });
      }

      // Komisyon AGENT_FIRST_CARD_COMMISSION_HTG (200 HTG) — yon sèl fwa pa
      // kliyan, sèlman pou premye kat PEYAN (pa pou kado manm fondatè a). Gad
      // anti-doublon reyèl la se l'index inik pasyèl sou Commission(userId)
      // WHERE type='FIRST_CARD' (wè migration.sql) — tcheke anvan kreye
      // anpeche yon erè brital nan tranzaksyon an pou ka komen kote pa gen
      // agent referan.
      if (user.referredByAgentId) {
        const alreadyPaid = await tx.commission.findFirst({
          where: { userId, type: 'FIRST_CARD' },
        });
        if (!alreadyPaid) {
          const agentRecord = await tx.agent.findUnique({
            where: { id: user.referredByAgentId },
            include: { wallet: true },
          });
          if (agentRecord?.wallet) {
            await tx.agentWallet.update({
              where: { agentId: user.referredByAgentId },
              data: { balance: { increment: AGENT_FIRST_CARD_COMMISSION_HTG } },
            });
            await tx.agent.update({
              where: { id: user.referredByAgentId },
              data: { totalCommission: { increment: AGENT_FIRST_CARD_COMMISSION_HTG } },
            });
            await tx.commission.create({
              data: {
                agentId: user.referredByAgentId,
                userId,
                amount: AGENT_FIRST_CARD_COMMISSION_HTG,
                type: 'FIRST_CARD',
                transactionId: feeTx.id,
              },
            });
          }
        }
      }

      return card;
    });

    return {
      message: 'Kat vityèl NFC kreye avèk siksè! Google Pay & Apple Pay aktive.',
      card: virtualCard,
    };
  }

  // ─── 1b. CREATE REPLACEMENT CARD (apre terminasyon, deja finanse) ───────────
  // Itilize pa CardTerminationService: pa gen verifikasyon "kat deja egziste",
  // ni debi wallet — lajan an soti nan pool StroWallet (balans ranbouse a).
  // 4 oct 2026 — oldCardId/feeDeductedHtg ajoute pou pollPendingCardCreations()
  // ka konplete (make REPLACED) oswa ranbouse frè a pita si cardkyc reyèlman
  // rejte apre yon peryòd "pending" (wè CardTerminationService.finalizeReplacement()).
  async createReplacementCard(userId: string, fundAmountUsd: number, oldCardId?: string, feeDeductedHtg: number = 0) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { kyc: true },
    });
    if (!user) throw new NotFoundException('Itilizatè introuvable');

    const { firstName, lastName, phone, dialCode } = this.resolveNfcIdentity(user);

    // 2 oct 2026 — FAZ 0: menm restriktirasyon 2-etap ak createAndFundCard()
    // (cardkyc -> create-nfc-card ak customer_id), menm rezon (wè pli wo).
    const isoDob = user.kyc?.dateOfBirth
      ? new Date(user.kyc.dateOfBirth).toISOString().slice(0, 10)
      : '1990-01-01';

    const idFrontImageBase64 = await this.resolveIdFrontImageBase64(user.kyc);

    // 8 oct 2026 — wè sanitizeCityForProvider() (menm rezon ak createAndFundCard()).
    const { city: providerCity, line1: providerLine1 } = this.sanitizeCityForProvider(
      user.kyc?.city,
      user.kyc?.line1,
    );

    // 27 nov 2026 — même repli code postal que createAndFundCard (zipCode vid
    // → déduit de la ville à la création uniquement, BDD non modifiée).
    const replacementPostal = this.resolveProviderPostalCode(user.kyc?.zipCode, user.kyc?.city);
    if (replacementPostal.usedFallback) {
      this.logger.warn(
        `[postal-fallback] REPLACEMENT: zipCode vid — city="${user.kyc?.city ?? ''}" → ${replacementPostal.code}` +
          (replacementPostal.matchedCity ? '' : ' (défaut, ville inconnue)'),
      );
    }

    // 30 nov 2026 — même repli `state` que createAndFundCard (state vide →
    // département déduit de la ville, payload uniquement, BDD non modifiée).
    const replacementState = this.resolveProviderState(user.kyc?.state, user.kyc?.city);
    if (replacementState.usedFallback) {
      this.logger.warn(
        `[state-fallback] REPLACEMENT: state vide — city="${user.kyc?.city ?? ''}" → ${replacementState.value}` +
          (replacementState.matchedCity ? '' : ' (défaut, ville inconnue)'),
      );
    }

    const cardkycParams = {
      first_name: firstName,
      last_name: lastName,
      // StroWallet konfime (2026-08-07): pou kliyan Ayisyen, soumèt kat idantite
      // nasyonal la kòm si se te yon paspò — 'national_id' egzije yon fòma NIN
      // Nijeryen (11 chif) ki pa matche fòma Ayisyen an.
      id_type: 'passport',
      id_number: user.kyc?.idNumber || '00000000',
      id_front_image: idFrontImageBase64,
      email: user.email,
      phone_number: phone,
      date_of_birth: isoDob,
      // 2 oct 2026 — FAZ 0: dedwi (pa hardcode) — wè resolveDialCode().
      dial_code: dialCode,
      line1: providerLine1,
      city: providerCity,
      state: replacementState.value,
      postal_code: replacementPostal.code,
      country: this.resolveNfcCountry(user.kyc?.country),
      occupation: 'Business Owner',
      employment_status: 'self_employed',
      account_purpose: 'personal_use',
      annual_salary: '50000',
      expected_monthly_volume: '5000',
      place_of_birth: providerCity || 'Port-au-Prince',
    };

    let cardId: string;
    try {
      const kycResponse = await this.nfcPost('cardkyc', cardkycParams);
      const customerId =
        kycResponse?.response?.customer_id || kycResponse?.data?.customer_id || kycResponse?.customer_id;
      const kycStatus = kycResponse?.response?.status || kycResponse?.data?.status || kycResponse?.status;
      if (!customerId) throw this.strowalletFailure('cardkyc pa retounen customer_id');
      if (kycStatus === 'pending') {
        await this.recordPendingCardCreation({
          userId,
          email: user.email,
          customerId,
          name: user.name || 'OZAMA USER',
          amountUsd: fundAmountUsd,
          context: 'REPLACEMENT',
          oldCardId,
          feeDeductedHtg,
        });
        return { status: 'PENDING_VERIFICATION' as const, message: PENDING_VERIFICATION_MESSAGE };
      }
      if (kycStatus !== 'approved') {
        console.error('[StroWallet] cardkyc status pa "approved"', {
          userId,
          kycResponse: this.summarizeKycResponseForLog(kycResponse),
        });
        throw this.strowalletFailure(`cardkyc status="${kycStatus}", pa "approved"`);
      }

      const cardResponse = await this.nfcPost('create-nfc-card', {
        customer_id: customerId,
        name: user.name || 'OZAMA USER',
        amount: String(fundAmountUsd),
      });
      cardId = cardResponse?.response?.card_id || cardResponse?.data?.card_id || cardResponse?.card_id;
      if (!cardId) throw this.strowalletFailure('create-nfc-card pa retounen card_id pou kat ranplasman an');
    } catch (err) {
      const strowalletDetail = (err as any)?.strowalletDetail ?? (err as any)?.message ?? 'unknown';
      await this.recordCardCreationFailure(
        userId,
        user.email,
        'REPLACEMENT',
        strowalletDetail,
        this.extractProviderReasonFromDetail(strowalletDetail),
      );
      throw err;
    }

    return this.prisma.virtualCard.create({
      data: {
        userId,
        cardId,
        balance: fundAmountUsd,
        currency: 'USD',
        provider: 'STROWALLET_NFC',
        status: 'ACTIVE',
      },
    });
  }

  // ─── 1c. ADRÈS TWÒ KOUT — deteksyon pwoaktif (4 oct 2026) ───────────────────
  // Yon sèl CardCreationAddressBlock pa rezoud pou chak (userId, context) —
  // evite voye plizyè imèl si kliyan an eseye kreye kat la plizyè fwa anvan
  // li korije adrès la. Wè KycService.applyCorrectedAddress() pou relanse a.
  async recordAddressBlockAndNotify(data: {
    userId: string;
    email: string;
    name: string;
    amountUsd: number;
    context: 'CREATE' | 'REPLACEMENT';
    oldCardId?: string;
  }): Promise<void> {
    const existing = await this.prisma.cardCreationAddressBlock.findFirst({
      where: { userId: data.userId, context: data.context, resolvedAt: null },
    });
    if (existing) {
      this.logger.log(`[CardCreationAddressBlock] Deja egziste pou userId=${data.userId} context=${data.context} — pa reenvwaye imèl.`);
      return;
    }
    await this.prisma.cardCreationAddressBlock.create({ data });
    await this.mailService.sendAddressTooShortNotice(data.email, data.name).catch((err: any) => {
      this.logger.error(`[CardCreationAddressBlock] Echèk voye imèl pou ${data.email}: ${err?.message}`);
    });
    this.logger.log(`[CardCreationAddressBlock] Anrejistre + imèl voye pou userId=${data.userId} context=${data.context}`);
  }

  // ─── 1d. CARDKYC "PENDING" — polling asenkwòn (4 oct 2026) ──────────────────
  // Wè kòmantè pi wo nan createAndFundCard()/createReplacementCard() ak
  // schema.prisma (CardCreationPending) pou kontèks konplè.

  private async recordPendingCardCreation(data: {
    userId: string;
    email: string;
    customerId: string;
    name: string;
    amountUsd: number;
    context: 'CREATE' | 'REPLACEMENT';
    totalHtg?: number;
    oldCardId?: string;
    feeDeductedHtg?: number;
  }): Promise<void> {
    await this.prisma.cardCreationPending.create({ data });
    this.logger.log(`[CardCreationPending] Anrejistre id=${data.customerId} userId=${data.userId} context=${data.context} — cardkyc "pending"`);
  }

  private isPollingPendingCardCreations = false;

  @Cron(CronExpression.EVERY_30_SECONDS)
  async pollPendingCardCreations(): Promise<void> {
    if (isStaging()) {
      this.logger.log('[staging] pollPendingCardCreations sote — koupe pou staging.');
      return;
    }
    if (this.isPollingPendingCardCreations) return;
    this.isPollingPendingCardCreations = true;

    try {
      const pending = await this.prisma.cardCreationPending.findMany({ where: { resolvedAt: null } });
      for (const p of pending) {
        try {
          await this.resolvePendingCardCreation(p);
        } catch (err: any) {
          this.logger.error(`[CardCreationPending] Echèk tcheke id=${p.id}: ${err?.message}`);
        }
      }
    } finally {
      this.isPollingPendingCardCreations = false;
    }
  }

  private async resolvePendingCardCreation(p: CardCreationPending): Promise<void> {
    const statusResponse = await this.nfcGet('cardkycstatus', { email: p.email });
    const kycStatus =
      statusResponse?.data?.status || statusResponse?.response?.status || statusResponse?.status;

    await this.prisma.cardCreationPending.update({ where: { id: p.id }, data: { attempts: { increment: 1 } } });

    if (kycStatus === 'approved') {
      const customerId =
        statusResponse?.data?.customer_id || statusResponse?.response?.customer_id || p.customerId;
      try {
        const cardResponse = await this.nfcPost('create-nfc-card', {
          customer_id: customerId,
          name: p.name,
          amount: String(p.amountUsd),
        });
        const cardId = cardResponse?.response?.card_id || cardResponse?.data?.card_id || cardResponse?.card_id;
        if (!cardId) throw this.strowalletFailure('create-nfc-card pa retounen card_id (background apre pending)');

        if (p.context === 'REPLACEMENT') {
          await this.completeReplacementPendingSuccess(p, cardId);
        } else {
          await this.completeCreatePendingSuccess(p, cardId);
        }
        await this.prisma.cardCreationPending.update({ where: { id: p.id }, data: { resolvedAt: new Date() } });
        this.logger.log(`[CardCreationPending] Rezoud APWOUVE id=${p.id} cardId=${cardId}`);
      } catch (err: any) {
        const detail = err?.strowalletDetail ?? err?.message ?? 'unknown';
        await this.handlePendingCreationFailure(p, detail, this.extractProviderReasonFromDetail(detail));
      }
      return;
    }

    if (kycStatus && kycStatus !== 'pending') {
      // Rejte (oswa nenpòt lòt estati final ki pa "approved"/"pending").
      await this.handlePendingCreationFailure(
        p,
        `cardkyc status="${kycStatus}" (background poll)`,
        this.extractProviderReasonFromDetail(statusResponse),
      );
      return;
    }

    // Toujou "pending" — alète admin yon sèl fwa si sa depase 1è, san deklare
    // okenn echèk bay kliyan an (sou demand Mr. Greffin, 4 oct 2026).
    const ageMs = Date.now() - p.createdAt.getTime();
    if (ageMs > PENDING_ADMIN_ALERT_AFTER_MS && !p.adminAlertSentAt) {
      const user = await this.prisma.user.findUnique({ where: { id: p.userId }, select: { name: true, email: true } });
      if (user) {
        await this.mailService.sendCardCreationPendingStuckAlert(
          user.email,
          user.name,
          p.userId,
          p.customerId,
          p.context,
          Math.round(ageMs / 60000),
        );
      }
      await this.prisma.cardCreationPending.update({ where: { id: p.id }, data: { adminAlertSentAt: new Date() } });
    }
  }

  private async completeCreatePendingSuccess(p: CardCreationPending, cardId: string): Promise<void> {
    const amountUsd = Number(p.amountUsd);
    const totalHtg = Number(p.totalHtg ?? 0);
    await this.prisma.$transaction(async (tx) => {
      await tx.virtualCard.create({
        data: {
          userId: p.userId,
          cardId,
          balance: amountUsd,
          currency: 'USD',
          provider: 'STROWALLET_NFC',
          status: 'ACTIVE',
        },
      });
      const wallet = await tx.wallet.findUnique({ where: { userId: p.userId } });
      await tx.transaction.create({
        data: {
          senderWalletId: wallet!.id,
          type: 'CARD',
          amount: totalHtg,
          netAmount: totalHtg,
          fee: 0,
          status: 'COMPLETED',
          description: `Kreye kat vityèl NFC — $${amountUsd} (apre verifikasyon "pending")`,
          reference: `CARD-CREATE-${cardId}`,
        },
      });
    });
  }

  private async completeReplacementPendingSuccess(p: CardCreationPending, cardId: string): Promise<void> {
    await this.prisma.virtualCard.create({
      data: {
        userId: p.userId,
        cardId,
        balance: Number(p.amountUsd),
        currency: 'USD',
        provider: 'STROWALLET_NFC',
        status: 'ACTIVE',
      },
    });
    if (p.oldCardId) {
      await this.prisma.virtualCard.update({
        where: { cardId: p.oldCardId },
        data: { status: 'REPLACED', replacedByCardId: cardId },
      });
    }
    const user = await this.prisma.user.findUnique({ where: { id: p.userId }, select: { email: true, name: true } });
    if (user) {
      const feeDeductedHtg = Number(p.feeDeductedHtg ?? 0);
      await this.mailService
        .sendCardReplaced(user.email, user.name ?? 'Kliyan', Number(p.amountUsd), feeDeductedHtg || undefined)
        .catch(() => {});
      const message = feeDeductedHtg > 0
        ? `Kat ranplase, ${feeDeductedHtg} HTG dediwi nan wallet ou pou frè yo`
        : `Kat ou ranplase otomatikman, nouvo balans: $${p.amountUsd}`;
      await this.prisma.notification.create({ data: { userId: p.userId, title: 'Kat ou ranplase', message, type: 'SUCCESS' } }).catch(() => {});
    }
  }

  private async claimPendingForRefund(tx: any, pendingId: string): Promise<boolean> {
    const claimed = await tx.cardCreationPending.updateMany({
      where: { id: pendingId, resolvedAt: null },
      data: { resolvedAt: new Date() },
    });
    return claimed.count === 1;
  }

  private async handlePendingCreationFailure(
    p: CardCreationPending,
    errorMessage: string,
    providerReason?: string | null,
  ): Promise<void> {
    if (p.context === 'CREATE' && p.totalHtg) {
      const totalHtg = Number(p.totalHtg);
      const refunded = await this.prisma.$transaction(async (tx) => {
        // Odit sekirite n°6 — ranbousman YON SÈL fwa : reklame liy "pending"
        // la (resolvedAt) nan MENM transaction ak kredi a. Si yon lòt pasaj
        // (oswa yon re-eseye apre yon erè pi ba) te deja rezoud li → anyen.
        if (!(await this.claimPendingForRefund(tx, p.id))) return false;
        const wallet = await tx.wallet.findUnique({ where: { userId: p.userId } });
        await tx.wallet.update({ where: { userId: p.userId }, data: { balance: { increment: totalHtg } } });
        await tx.transaction.create({
          data: {
            senderWalletId: wallet!.id,
            type: 'CARD',
            amount: totalHtg,
            netAmount: totalHtg,
            fee: 0,
            status: 'FAILED',
            description: `Kreyasyon kat vityèl NFC $${p.amountUsd} ECHWE apre verifikasyon "pending" — renmbi otomatik fèt`,
            reference: `CARD-CREATE-FAIL-${Date.now()}`,
          },
        });
        return true;
      });
      if (!refunded) {
        this.logger.warn(`[CardCreationPending] id=${p.id} deja rezoud — pa gen dezyèm ranbousman`);
        return;
      }
    } else if (p.context === 'REPLACEMENT' && Number(p.feeDeductedHtg ?? 0) > 0) {
      const feeDeductedHtg = Number(p.feeDeductedHtg);
      const refunded = await this.prisma.$transaction(async (tx) => {
        if (!(await this.claimPendingForRefund(tx, p.id))) return false;
        const wallet = await tx.wallet.findUnique({ where: { userId: p.userId } });
        await tx.wallet.update({ where: { userId: p.userId }, data: { balance: { increment: feeDeductedHtg } } });
        await tx.transaction.create({
          data: {
            senderWalletId: wallet!.id,
            type: 'CARD',
            amount: feeDeductedHtg,
            netAmount: feeDeductedHtg,
            fee: 0,
            status: 'FAILED',
            description: `Frè ranplasman kat vityèl ECHWE apre verifikasyon "pending" — renmbi otomatik fèt`,
            reference: `CARD-REPL-FEE-FAIL-${Date.now()}`,
          },
        });
        return true;
      });
      if (!refunded) {
        this.logger.warn(`[CardCreationPending] id=${p.id} deja rezoud — pa gen dezyèm ranbousman`);
        return;
      }
      if (p.oldCardId) {
        await this.prisma.notification
          .create({
            data: {
              userId: p.userId,
              title: 'Kat ou terminen',
              message: 'Nou rankontre yon pwoblèm pou kreye yon ranplasman otomatik. Tout frè ranbouse, tanpri kreye yon nouvo kat nan app la.',
              type: 'WARNING',
            },
          })
          .catch(() => {});
      }
    }
    await this.recordCardCreationFailure(p.userId, p.email, p.context as 'CREATE' | 'REPLACEMENT', errorMessage, providerReason);
    await this.prisma.cardCreationPending.update({ where: { id: p.id }, data: { resolvedAt: new Date() } });
  }

  // ─── 2. SECRET DETAILS (nimewo konplè, CVV, dat ekspirasyon) ────────────────

  async getCardSecretDetails(userId: string) {
    const virtualCard = await this.findActiveOrFrozenCard(userId);
    if (!virtualCard) throw new NotFoundException('Ou pa gen yon kat vityèl');

    const data = await this.nfcGet('fetch-nfccard-detail', { card_id: virtualCard.cardId });

    // StroWallet retounen 2 fòma diferan selon kat la (pa gen relasyon ak dat
    // kreyasyon — konfime 2026-08-14: yon kat kreye jodi a te toujou nan
    // ansyen fòma a): swa valè brit (`card_number`/`cvv`) swa lyen iframe
    // sekirize (`card_number_url`/`cvv_url`). Retounen toulede pou fwontyè a
    // ka chwazi ki afichaj li itilize pou chak kat.
    const detail = data?.response?.card_detail;
    return {
      cardNumber: detail?.card_number,
      cvv: detail?.cvv,
      cardNumberUrl: detail?.card_number_url,
      cvvUrl: detail?.cvv_url,
      expiryDate: detail?.expiry,
      cardName: detail?.card_holder_name,
      balance: detail?.balance,
      last4: detail?.last4,
    };
  }

  // ─── 3. FUND CARD (recharje) ─────────────────────────────────────────────────

  async fundVirtualCard(userId: string, amountUsd: number) {
    amountUsd = Number(amountUsd);
    if (!Number.isFinite(amountUsd) || amountUsd < 3 || amountUsd > 500) {
      throw new BadRequestException('Montan dwe ant $3 ak $500');
    }

    const card = await this.findActiveOrFrozenCard(userId);
    if (!card) throw new NotFoundException('Ou pa gen yon kat vityèl');
    if (card.status !== 'ACTIVE') throw new BadRequestException('Kat ou a pa aktif');

    const exchangeRate = await this.getExchangeRate();
    const serviceFeeUsd = this.CARD_RECHARGE_FEE_FLAT_USD + amountUsd * this.CARD_RECHARGE_FEE_PCT;
    const ozamapayFeeUsd = Math.round(amountUsd * this.OZAMAPAY_RECHARGE_FEE_PCT * 100) / 100;
    const totalUsd = amountUsd + serviceFeeUsd + ozamapayFeeUsd;
    const totalHtg = Math.ceil(totalUsd * exchangeRate);
    const ozamapayFeeHtg = Math.round(ozamapayFeeUsd * exchangeRate * 100) / 100;

    const wallet = await this.prisma.wallet.findFirst({ where: { userId } });
    if (!wallet || Number(wallet.balance) < totalHtg) {
      throw new BadRequestException(
        `Balans ennsifizan. Ou bezwen ${totalHtg} HTG (recharge $${amountUsd} + frè sèvis $${serviceFeeUsd.toFixed(2)} + OZAMAPAY $${ozamapayFeeUsd.toFixed(2)})`
      );
    }

    // ── Etap 1: Debi wallet sèlman (transaction 1) ──────────────────────────
    // Odit sekirite n°6 — debi KONDISYONÈL atomik, AVAN apèl founisè a :
    // plizyè rechaj simultane pa ka depanse menm balans lan plizyè fwa.
    const debited = await this.prisma.$transaction((tx) =>
      debitWalletIfSufficient(tx, { userId }, totalHtg),
    );
    if (!debited) {
      throw new BadRequestException(
        `Balans ennsifizan. Ou bezwen ${totalHtg} HTG (recharge $${amountUsd} + frè sèvis $${serviceFeeUsd.toFixed(2)} + OZAMAPAY $${ozamapayFeeUsd.toFixed(2)})`
      );
    }

    // ── Etap 2: Apèl HTTP Strowallet DEYÒ transaction ────────────────────────
    try {
      await this.nfcPost('fund-withdraw-nfccard', {
        card_id: card.cardId,
        amount: String(amountUsd),
        type: 'fund',
      });
      // ziiropay.com pa gen webhook topup.complete konfime — anrejistre yon
      // chèk atann pou ZiiropayCorrelationService verifye nan 15 min.
      if (this.isRoutedToZiiropay('fund-withdraw-nfccard')) {
        await this.ziiropayCorrelationService
          .recordExpectedFundConfirmation(card.cardId, userId, amountUsd)
          .catch((err: any) => this.logger.error(`[ZiiropayCorrelation] recordExpectedFundConfirmation echwe: ${err.message}`));
      }
    } catch (err) {
      // ── Etap 3: Strowallet echwe → renmbi wallet (NOUVO transaction) ────────
      await this.prisma.$transaction(async (tx) => {
        await tx.wallet.update({
          where: { userId },
          data: { balance: { increment: totalHtg } },
        });
        await tx.transaction.create({
          data: {
            senderWalletId: wallet.id,
            type: 'CARD',
            amount: totalHtg,
            netAmount: Math.ceil(amountUsd * exchangeRate),
            fee: Math.round((serviceFeeUsd + ozamapayFeeUsd) * exchangeRate * 100) / 100,
            status: 'FAILED',
            description: `Recharge kat NFC $${amountUsd} ECHWE — renmbi otomatik fèt`,
            reference: `CARD-FUND-FAIL-${card.cardId}-${Date.now()}`,
          },
        });
      });
      throw err;
    }

    // ── Etap 4: Strowallet siksè → update VirtualCard balance (NOUVO transaction) ──
    await this.prisma.$transaction(async (tx) => {
      await tx.virtualCard.update({
        where: { cardId: card.cardId },
        data: { balance: { increment: amountUsd } },
      });
      await tx.wallet.update({
        where: { userId: this.MASTER_ID },
        data: { balance: { increment: ozamapayFeeHtg } },
      });
      await tx.transaction.create({
        data: {
          senderWalletId: wallet.id,
          type: 'CARD',
          amount: totalHtg,
          netAmount: Math.ceil(amountUsd * exchangeRate),
          fee: Math.round((serviceFeeUsd + ozamapayFeeUsd) * exchangeRate * 100) / 100,
          status: 'COMPLETED',
          description: `Recharge kat NFC $${amountUsd} + frè sèvis $${serviceFeeUsd.toFixed(2)} + OZAMAPAY $${ozamapayFeeUsd.toFixed(2)}`,
          reference: `CARD-FUND-${card.cardId}-${Date.now()}`,
        },
      });
    });

    return { message: `Kat recharje avèk siksè — $${amountUsd} ajoute` };
  }

  // ─── 3b. ADMIN: DIRECT CARD OPERATIONS (no wallet involvement) ──────────────
  // Thin passthroughs to the raw StroWallet endpoints, bypassing the HTG wallet
  // debit/fee logic in fundVirtualCard. For admin/one-off tooling only (e.g.
  // manual goodwill compensations funded by OZAMAPAY, not the customer) — never
  // call these from customer-facing routes.

  async fetchCardDetailByCardId(cardId: string) {
    return this.nfcGet('fetch-nfccard-detail', { card_id: cardId });
  }

  async fundCardDirect(cardId: string, amountUsd: number) {
    return this.nfcPost('fund-withdraw-nfccard', {
      card_id: cardId,
      amount: String(amountUsd),
      type: 'fund',
    });
  }

  // ─── 4. CARD HISTORY ─────────────────────────────────────────────────────────
  // Merged view of real StroWallet card activity (CardTransaction — populated by
  // webhook events) + wallet-side HTG movements (Transaction). Replaces the old
  // call to StroWallet's 'fetch-nfccard-history' endpoint, which no longer exists
  // (confirmed returning an HTML 404 page instead of JSON) — no reason to keep two
  // separate paths for what should be one history list.

  async getCardHistory(userId: string, cardId?: string) {
    const [cardTransactions, walletTransactions] = await Promise.all([
      this.prisma.cardTransaction.findMany({
        where: cardId ? { userId, cardId } : { userId },
        orderBy: { occurredAt: 'desc' },
        take: 100,
      }),
      this.prisma.transaction.findMany({
        where: {
          OR: [{ senderWallet: { userId } }, { receiverWallet: { userId } }],
        },
        include: {
          senderWallet: { include: { user: { select: { name: true, email: true } } } },
          receiverWallet: { include: { user: { select: { name: true, email: true } } } },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);

    const merged = [
      ...cardTransactions.map((ct) => ({
        source: 'CARD' as const,
        date: ct.occurredAt,
        id: ct.id,
        cardId: ct.cardId,
        reference: ct.reference,
        type: ct.type,
        amount: Number(ct.amount),
        currency: ct.currency,
        status: ct.status,
        merchant: ct.merchant,
        narrative: ct.narrative,
        mcc: ct.mcc,
        country: ct.country,
      })),
      ...walletTransactions.map((tx) => ({
        source: 'WALLET' as const,
        date: tx.createdAt,
        ...tx,
      })),
    ];

    merged.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return merged;
  }

  // ─── 5. LOCAL DATA (with live balance sync) ──────────────────────────────────

  async getMyCardLocalData(userId: string) {
    const card = await this.findActiveOrFrozenCard(userId);
    if (!card) return null;

    try {
      const data = await this.nfcGet('fetch-nfccard-detail', { card_id: card.cardId });
      const liveBalance = parseFloat(data?.response?.card_detail?.balance ?? data?.data?.balance);
      if (!isNaN(liveBalance)) {
        return await this.prisma.virtualCard.update({
          where: { cardId: card.cardId },
          data: { balance: liveBalance },
        });
      }
    } catch {
      // Fall back to cached balance if Strowallet is unavailable
    }

    return card;
  }

  // ─── 6. FREEZE / UNFREEZE ────────────────────────────────────────────────────

  async freezeCard(userId: string) {
    const card = await this.findActiveOrFrozenCard(userId);
    if (!card) throw new NotFoundException('Ou pa gen yon kat vityèl');

    await this.nfcGet('freezeactivate-nfc', {
      card_id: card.cardId,
      status: 'frozen',
    });

    if (this.isRoutedToZiiropay('freezeactivate-nfc')) {
      await this.ziiropayCorrelationService
        .recordExpectedStatusChange(card.cardId, userId, 'FREEZE', 'frozen')
        .catch((err: any) => this.logger.error(`[ZiiropayCorrelation] recordExpectedStatusChange echwe: ${err.message}`));
    }

    await this.prisma.virtualCard.update({
      where: { cardId: card.cardId },
      data: { status: 'FROZEN' },
    });

    return { message: 'Kat bloké avèk siksè' };
  }

  async unfreezeCard(userId: string) {
    const card = await this.findActiveOrFrozenCard(userId);
    if (!card) throw new NotFoundException('Ou pa gen yon kat vityèl');

    await this.nfcGet('freezeactivate-nfc', {
      card_id: card.cardId,
      status: 'active',
    });

    if (this.isRoutedToZiiropay('freezeactivate-nfc')) {
      await this.ziiropayCorrelationService
        .recordExpectedStatusChange(card.cardId, userId, 'UNFREEZE', 'active')
        .catch((err: any) => this.logger.error(`[ZiiropayCorrelation] recordExpectedStatusChange echwe: ${err.message}`));
    }

    await this.prisma.virtualCard.update({
      where: { cardId: card.cardId },
      data: { status: 'ACTIVE' },
    });

    return { message: 'Kat reatktive avèk siksè' };
  }
}

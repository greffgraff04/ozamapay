import { Injectable } from '@nestjs/common';
import { BrevoClient } from '@getbrevo/brevo';
import * as nodemailer from 'nodemailer';
import { isStaging } from '../config/app-env';
import {
  RENAISSANCE_PRICING_ENABLED,
  CARD_CREATION_FEE_HTG,
  CARD_INITIAL_BALANCE_USD,
} from '../common/constants';

@Injectable()
export class MailService {
  private readonly brevo: BrevoClient;
  private readonly SENDER = { name: 'OZAMAPAY', email: 'contact@ozamapay.com' };

  private readonly frontendUrl =
    process.env.FRONTEND_URL || 'https://ozamapay.com';

  // 25 nov 2026 — Brevo pa gen kredi depi 22 nov (konte "SUCCESS" fo: API a
  // retounen yon messageId menm lè email la pa janm livre, "insufficient
  // credits" sèlman nan log Brevo, pa nan repons lan). OTP SÈLMAN ka pase
  // pa SMTP Hostinger (contact@ozamapay.com) olye Brevo — tout lòt email
  // (byenveni, konfimasyon depo, elatriye) rete sou Brevo, san chanjman.
  // Lazy (jamè kreye nan konstriktè a) — menm filozofi ak lòt sèvis nan
  // koupe sa a (ReloadlyAuthService, StrowalletService): pa kraze demaraj
  // si SMTP_* yo manke tout tan OTP_EMAIL_PROVIDER pa "hostinger".
  private hostingerTransport: nodemailer.Transporter | null = null;

  constructor() {
    this.brevo = new BrevoClient({ apiKey: process.env.BREVO_API_KEY as string });
  }

  private otpEmailProvider(): 'hostinger' | 'brevo' {
    return process.env.OTP_EMAIL_PROVIDER === 'hostinger' ? 'hostinger' : 'brevo';
  }

  private getHostingerTransport(): nodemailer.Transporter {
    if (this.hostingerTransport) return this.hostingerTransport;
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT);
    const secure = process.env.SMTP_SECURE === 'true';
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    if (!host || !Number.isFinite(port) || !user || !pass) {
      throw new Error('SMTP Hostinger pa konfigire (SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS manke)');
    }
    this.hostingerTransport = nodemailer.createTransport({ host, port, secure, auth: { user, pass } });
    return this.hostingerTransport;
  }

  private async sendViaHostingerSmtp(to: string, subject: string, html: string): Promise<void> {
    const transport = this.getHostingerTransport();
    const fromName = process.env.SMTP_FROM_NAME || 'OZAMAPAY';
    const fromEmail = process.env.SMTP_USER;
    await transport.sendMail({ from: `"${fromName}" <${fromEmail}>`, to, subject, html });
  }

  // OTP SÈLMAN — kontrèman ak send() (pi ba a), erè yo PA avale isit la:
  // si Hostinger echwe, nou eseye Brevo kòm sekou; si TOUDELE echwe, nou
  // jete yon erè reyèl (pa yon fo "kòd envoye") pou app la ka montre yon
  // mesaj klè olye di kliyan an tann yon email ki pa janm ap rive.
  private async sendOtpWithFallback(to: string, subject: string, html: string): Promise<void> {
    if (isStaging() && !this.isAllowedInStaging(to)) {
      console.log(`[staging] OTP email "${subject}" bay ${to} SOTE — pa nan STAGING_EMAIL_ALLOWLIST.`);
      return;
    }

    try {
      console.log(`[DIAG] MailService.sendOtpCode (hostinger): BEFORE smtp.sendMail to=${to}`);
      await this.sendViaHostingerSmtp(to, subject, html);
      console.log(`[DIAG] MailService.sendOtpCode (hostinger): SUCCESS to=${to}`);
      return;
    } catch (hostingerErr) {
      const hostingerMessage = (hostingerErr as Error).message;
      console.error(`[MailService] OTP via SMTP Hostinger echwe pou ${to}: ${hostingerMessage}`);

      try {
        console.log(`[DIAG] MailService.sendOtpCode: fallback Brevo BEFORE sendTransacEmail to=${to}`);
        const result = await this.brevo.transactionalEmails.sendTransacEmail({
          sender: this.SENDER,
          to: [{ email: to }],
          subject,
          htmlContent: html,
        });
        console.log(`[DIAG] MailService.sendOtpCode: fallback Brevo SUCCESS to=${to} response=${JSON.stringify(result)}`);
        return;
      } catch (brevoErr) {
        const brevoMessage = (brevoErr as Error).message;
        console.error(`[MailService] OTP fallback Brevo TOU echwe pou ${to}: ${brevoMessage}`);
        throw new Error(
          `Nou pa ka voye kòd OTP la — ni SMTP Hostinger ni Brevo pa reponn (Hostinger: ${hostingerMessage} / Brevo: ${brevoMessage})`,
        );
      }
    }
  }

  // ── private helpers ──────────────────────────────────────────────────────

  private wrap(
    title: string,
    headerTitle: string,
    body: string,
    headerColor = '#FF6B00',
  ): string {
    return `<!DOCTYPE html>
<html lang="ht">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:560px;background:#ffffff;border-radius:4px;overflow:hidden;border:1px solid #eeeeee;">
        <tr>
          <td style="background:${headerColor};padding:28px 40px;">
            <p style="margin:0;font-size:10px;font-weight:700;letter-spacing:2px;color:rgba(255,255,255,0.65);text-transform:uppercase;">OZAMAPAY</p>
            <p style="margin:8px 0 0;font-size:26px;font-weight:600;color:#ffffff;line-height:1.2;">${headerTitle}</p>
          </td>
        </tr>
        <tr>
          <td style="padding:36px 40px 32px;">
            ${body}
          </td>
        </tr>
        <tr>
          <td style="border-top:0.5px solid #eeeeee;padding:20px 40px;background:#fafafa;">
            <p style="margin:0 0 6px;font-size:11px;color:#999999;line-height:1.6;">Pa janm pataje PIN ou ak pèsòn — menm ekip OZAMAPAY pa ka mande l.</p>
            <p style="margin:0;font-size:11px;color:#bbbbbb;">OZAMAPAY — Jakmel, Ayiti &nbsp;·&nbsp; <a href="mailto:contact@ozamapay.com" style="color:#FF6B00;text-decoration:none;">contact@ozamapay.com</a></p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  }

  private amountBox(amount: string, label: string): string {
    return `<div style="background:#f5f5f5;border-radius:6px;padding:24px;text-align:center;margin:20px 0;">
      <p style="margin:0;font-size:36px;font-weight:700;color:#1a1a1a;letter-spacing:-0.5px;">${amount}</p>
      <p style="margin:8px 0 0;font-size:11px;color:#888888;text-transform:uppercase;letter-spacing:1px;">${label}</p>
    </div>`;
  }

  private badge(type: 'KREDITE' | 'KONFIME' | 'REJTE' | 'IJAN' | 'ATANSYON'): string {
    const s: Record<string, { bg: string; color: string; text: string }> = {
      KREDITE:  { bg: '#e8f5e9', color: '#2e7d32', text: 'KREDITE ✓' },
      KONFIME:  { bg: '#e8f5e9', color: '#2e7d32', text: 'KONFIME ✓' },
      REJTE:    { bg: '#ffebee', color: '#c62828', text: 'REJTE ✗' },
      IJAN:     { bg: '#fff3e0', color: '#e65100', text: 'AKSYON NESESÈ' },
      ATANSYON: { bg: '#fff3e0', color: '#e65100', text: 'REVIZYON MANYÈL' },
    };
    const { bg, color, text } = s[type];
    return `<span style="display:inline-block;padding:5px 14px;border-radius:20px;font-size:11px;font-weight:700;background:${bg};color:${color};letter-spacing:0.5px;">${text}</span>`;
  }

  private accentLine(text: string): string {
    return `<div style="border-left:3px solid #FF6B00;background:#fff8f0;padding:14px 16px;border-radius:0 4px 4px 0;margin:20px 0;">
      <p style="margin:0;font-size:13px;color:#7c4700;line-height:1.6;">${text}</p>
    </div>`;
  }

  private btn(label: string, url: string): string {
    return `<div style="text-align:center;margin-top:24px;"><a href="${url}" style="display:inline-block;background-color:#FF7A00;color:#ffffff;padding:14px 28px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:16px;font-family:Arial,sans-serif;">${label}</a></div>`;
  }

  private p(text: string): string {
    return `<p style="margin:0 0 14px;font-size:14px;color:#444444;line-height:1.7;">${text}</p>`;
  }

  private list(items: string[]): string {
    const lis = items
      .map(i => `<li style="margin-bottom:6px;">${i}</li>`)
      .join('');
    return `<ul style="margin:10px 0 16px;padding-left:20px;font-size:14px;color:#444444;line-height:1.8;">${lis}</ul>`;
  }

  private infoRow(label: string, value: string): string {
    return `<tr>
      <td style="padding:11px 16px;font-size:13px;color:#888888;border-bottom:0.5px solid #eeeeee;">${label}</td>
      <td style="padding:11px 16px;font-size:13px;font-weight:600;color:#1a1a1a;border-bottom:0.5px solid #eeeeee;text-align:right;">${value}</td>
    </tr>`;
  }

  private table(rows: string): string {
    return `<table width="100%" cellpadding="0" cellspacing="0" style="border:0.5px solid #eeeeee;border-radius:6px;overflow:hidden;margin:20px 0;">${rows}</table>`;
  }

  // ── private send helper ──────────────────────────────────────────────────

  // STAGING_EMAIL_ALLOWLIST: comma-separated recipient emails. In staging,
  // only those addresses actually get sent to Brevo — every other email is
  // logged and skipped, so staging never spams a real customer inbox.
  // Outside staging this check is a no-op (isStaging() short-circuits it).
  private isAllowedInStaging(to: string): boolean {
    const allowlist = (process.env.STAGING_EMAIL_ALLOWLIST || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    return allowlist.includes(to.trim().toLowerCase());
  }

  private async send(to: string, subject: string, html: string): Promise<void> {
    if (isStaging() && !this.isAllowedInStaging(to)) {
      console.log(`[staging] Email "${subject}" bay ${to} SOTE — pa nan STAGING_EMAIL_ALLOWLIST.`);
      return;
    }
    try {
      console.log(`[DIAG] MailService.send: BEFORE brevo.sendTransacEmail to=${to} subject="${subject}"`);
      const result = await this.brevo.transactionalEmails.sendTransacEmail({
        sender: this.SENDER,
        to: [{ email: to }],
        subject,
        htmlContent: html,
      });
      console.log(`[DIAG] MailService.send: SUCCESS to=${to} response=${JSON.stringify(result)}`);
    } catch (err) {
      console.error(`[MailService] Failed to send "${subject}" to ${to}:`, err);
    }
  }

  // ── public methods ───────────────────────────────────────────────────────

  async sendVerificationEmail(email: string, token: string): Promise<void> {
    const url = `${this.frontendUrl}/verify-email?token=${token}`;
    const html = this.wrap(
      'Konfime adrès email ou — OZAMAPAY',
      'Konfime Email Ou',
      this.p('Bonjou,') +
      this.p('Mèsi pou enskripsyon ou nan OZAMAPAY. Pou aktive kont ou, klike sou bouton anba a.') +
      this.p('Lyen sa valid pou 24 èdtan sèlman. Si se pa ou ki kreye kont sa, ou ka ignoreye mesaj sa.') +
      this.btn('Konfime Email Ou →', url),
      '#1565C0',
    );
    await this.send(email, 'Konfime adrès email ou — OZAMAPAY', html);
  }

  async sendWelcome(email: string, name: string): Promise<void> {
    const html = this.wrap(
      `${name}, byenvini nan OZAMAPAY`,
      `Byenvini, ${name}`,
      this.p(`Bonjou ${name},`) +
      this.p('Ou fè yon bon chwa jodi a.') +
      this.p('Pandan moun ap peye 10 a 15% nan Western Union pou voye lajan, ou sot chwazi yon altènativ ki koute 2% sèlman. Sa se yon desizyon entèlijan.') +
      (RENAISSANCE_PRICING_ENABLED
        ? this.p('Kont ou pare. Etap kap vini an se verifikasyon idantite ou — sa pran mwens pase 5 minit, e li 100% GRATIS.')
        : this.p('Kont ou pare. Etap kap vini an se verifikasyon idantite ou — sa pran mwens pase 5 minit. Frè verifikasyon se $25 USD, yon sèl fwa pou tout lavi kont ou.')
      ) +
      this.p('Apre verifikasyon:') +
      this.list([
        'Ou ka resevwa lajan depi nenpòt kote',
        RENAISSANCE_PRICING_ENABLED
          ? `Ou ka kreye kat VISA ou pou ${CARD_CREATION_FEE_HTG} HTG, ak $${CARD_INITIAL_BALANCE_USD} ladan l`
          : 'Ou ka kreye kat VISA ou — san frè adisyonèl',
        'Ou ka voye kòb bay fanmi ou imedyatman',
      ]) +
      this.p('Pa kite opòtinite sa pase.') +
      (RENAISSANCE_PRICING_ENABLED
        ? this.accentLine(`KYC gratis. Kat VISA: ${CARD_CREATION_FEE_HTG} HTG sèlman.`)
        : this.accentLine('Kat VISA ou ap tann — disponib gratis apre KYC.')
      ) +
      this.btn('Fè KYC Mwen Kounye a →', `${this.frontendUrl}/kyc`),
    );
    await this.send(email, `${name}, byenvini nan OZAMAPAY`, html);
  }

  async sendKycApproved(email: string, name: string): Promise<void> {
    const html = this.wrap(
      `${name} — Aksè konplè. Kat VISA ou disponib.`,
      'Verifikasyon Apwouve',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      (RENAISSANCE_PRICING_ENABLED
        ? this.amountBox('GRATIS', 'Verifikasyon KYC')
        : this.amountBox('$25 USD', 'Frè KYC peye')
      ) +
      this.p(`Bonjou ${name},`) +
      this.p('Verifikasyon idantite ou apwouve.') +
      this.p('Kont ou kounye a gen aksè konplè. Sa vle di ou ka:') +
      this.list([
        'Achte sou Amazon, Netflix, ak tout sit entènasyonal',
        'Resevwa Zelle, CashApp, Meru — dirèkteman nan kont ou',
        'Voye ak resevwa kòb san limit',
      ]) +
      (RENAISSANCE_PRICING_ENABLED
        ? this.p(`Kat VISA ou disponib pou ${CARD_CREATION_FEE_HTG} HTG (ak $${CARD_INITIAL_BALANCE_USD} ladan l). Kreye l kounye a epi kòmanse achte enlign depi Ayiti.`)
        : this.p('Kat VISA ou disponib gratis. Kreye l kounye a epi kòmanse achte enlign depi Ayiti.')
      ) +
      this.accentLine('Chak jou san kat se yon jou ou pa ka achte enlign.') +
      this.btn('Kreye Kat VISA Ou →', `${this.frontendUrl}/dashboard`),
    );
    await this.send(email, `${name} — Aksè konplè. Kat VISA ou disponib.`, html);
  }

  async sendKycRejected(email: string, name: string, reason: string): Promise<void> {
    const html = this.wrap(
      `${name} — Yon kòreksyon rapid epi ou pare`,
      'Verifikasyon — Kòreksyon Nesesè',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${name},`) +
      this.p('Nou pa t ka konfime verifikasyon ou pou rezon sa:') +
      `<div style="border-left:3px solid #e65100;background:#fff3e0;padding:14px 16px;border-radius:0 4px 4px 0;margin:16px 0;">
        <p style="margin:0;font-size:13px;color:#7c4700;line-height:1.6;">${reason || 'Dokiman yo pa klè oswa pa valid.'}</p>
      </div>` +
      this.p('Pa dekouraje. Sa rive souvan epi li fasil pou korije. 90% moun ki resoumèt dezyèm fwa yo reisit.') +
      this.p('Sa ou dwe fè:') +
      this.list([
        'Korije sa ki mansyone anwo a',
        'Resoumèt foto ki klè ak konplè',
        'Tann mwens pase 24 èdtan pou repons',
      ]) +
      this.p('Resoumèt la gratis. Done ou yo sekirize epi konfidansyèl.') +
      this.btn('Resoumèt Dokiman Yo →', `${this.frontendUrl}/kyc`),
      '#e65100',
    );
    await this.send(email, `${name} — Yon kòreksyon rapid epi ou pare`, html);
  }

  async sendTopupConfirmed(email: string, name: string, amount: number, method: string): Promise<void> {
    const amountFmt = Number(amount).toLocaleString('fr-HT');
    const now = new Date().toLocaleDateString('fr-HT');
    const html = this.wrap(
      `${amountFmt} HTG ajoute nan kont ou`,
      'Depot Konfime',
      this.badge('KREDITE') +
      `<div style="height:16px;"></div>` +
      this.amountBox(`${amountFmt} HTG`, 'Montan kredite') +
      this.table(
        this.infoRow('Metòd', method || 'N/A') +
        this.infoRow('Frè sèvis', '6%') +
        this.infoRow('Dat', now),
      ) +
      this.accentLine('Lajan ou disponib kounye a. Ou ka kreye kat VISA ou oswa voye kòb bay fanmi ou imedyatman.') +
      this.btn('Ale nan Kont Ou →', `${this.frontendUrl}/dashboard`) +
      `<div style="height:16px;"></div>` +
      `<p style="margin:0;font-size:12px;color:#aaaaaa;text-align:center;">Chak depot se yon etap vè endepandans finansye.</p>`,
    );
    await this.send(email, `${amountFmt} HTG ajoute nan kont ou`, html);
  }

  async sendWithdrawalConfirmed(email: string, name: string, amount: number, method: string): Promise<void> {
    const amountFmt = Number(amount).toLocaleString('fr-HT');
    const now = new Date().toLocaleDateString('fr-HT');
    const html = this.wrap(
      `Retrè ou konfime — ${amountFmt} HTG`,
      'Retrè Konfime',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      this.amountBox(`${amountFmt} HTG`, 'Montan retire') +
      this.table(
        this.infoRow('Metòd', method || 'N/A') +
        this.infoRow('Frè sèvis', '2%') +
        this.infoRow('Dat', now),
      ) +
      this.p(`Bonjou ${name},`) +
      this.p('Tranzaksyon ou trete avèk siksè. Lajan an ap rive selon metòd ou chwazi a. Si ou pa resevwa l nan 24 èdtan, kontakte sipò nou imedyatman.') +
      this.p('Kont ou sekirize. Tout tranzaksyon ou yo pwoteje.') +
      this.accentLine('Yon kesyon? Ekip nou la 7 jou sou 7 sou WhatsApp.'),
      '#1565C0',
    );
    await this.send(email, `Retrè ou konfime — ${amountFmt} HTG`, html);
  }

  async sendWithdrawalReversedAdminError(email: string, name: string, amount: number, method: string): Promise<void> {
    const amountFmt = Number(amount).toLocaleString('fr-HT');
    const html = this.wrap(
      `Retrè ${amountFmt} HTG anile — lajan retounen`,
      'Erè Admin — Kòrije',
      this.p(`Bonjou ${name},`) +
      this.badge('REJTE') +
      `<div style="height:16px;"></div>` +
      this.amountBox(`${amountFmt} HTG`, 'Montan retounen sou balans ou') +
      this.table(
        this.infoRow('Metòd', method || 'N/A'),
      ) +
      this.p('Demann retrè ou a te konfime pa erè poutèt yon erè manyèl nan ekip nou an — okenn lajan pa t voye ba ou pa metòd sa a.') +
      this.p(`${amountFmt} HTG lajan an ansanm ak frè a retounen sou balans OZAMAPAY ou kounye a.`) +
      this.p('Tanpri resoumèt demann retrè ou a pou nou ka trete l kòrèkteman.') +
      this.accentLine('Nou dezole pou dezagreman sa a. Yon kesyon? Ekip nou la 7 jou sou 7 sou WhatsApp.'),
      '#DC2626',
    );
    await this.send(email, `Retrè ${amountFmt} HTG anile — lajan retounen`, html);
  }

  async sendCardReplaced(
    email: string,
    name: string,
    fundAmountUsd: number,
    feeDeductedHtg?: number,
  ): Promise<void> {
    const now = new Date().toLocaleDateString('fr-HT');
    const html = this.wrap(
      'Kat vityèl ou ranplase otomatikman',
      'Kat Ranplase',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      this.amountBox(`$${fundAmountUsd.toFixed(2)}`, 'Nouvo balans kat la') +
      this.table(
        this.infoRow('Rezon', 'Kat presedan an te dezaktive/terminen') +
        (feeDeductedHtg
          ? this.infoRow('Frè dediwi nan wallet ou', `${feeDeductedHtg.toLocaleString('fr-HT')} HTG`)
          : '') +
        this.infoRow('Dat', now),
      ) +
      this.p(`Bonjou ${name},`) +
      this.p('Kat vityèl ou a te dezaktive epi nou ranplase l otomatikman pou ou.') +
      this.accentLine('Kat ou pare pou itilize kounye a — verifye l nan app la.') +
      this.btn('Wè Kat Ou →', `${this.frontendUrl}/dashboard`),
    );
    await this.send(email, 'Kat vityèl ou ranplase otomatikman', html);
  }

  // Pa janm mansyone non founisè kat la (ex: StroWallet) nan tèks kliyan wè —
  // sèlman tèm jenerik. Itilize pou kat vityèl ki fèk kreye/finanse pou premye
  // fwa (pa yon ranplasman — pa gen ansyen kat ki te dezaktive/terminen).
  async sendCardAvailable(email: string, name: string, amountUsd: number): Promise<void> {
    const firstName = (name || 'Kliyan').trim().split(' ')[0];
    const html = this.wrap(
      'Kat Vityèl Ou Disponib!',
      'Kat Vityèl Disponib',
      this.badge('KREDITE') +
      `<div style="height:16px;"></div>` +
      this.amountBox(`$${amountUsd.toFixed(2)}`, 'Balans disponib') +
      this.p(`Bonjou ${firstName},`) +
      this.p(`Bòn nouvèl! Kat vityèl ou a kounye a AKTIF, ak yon balans de $${amountUsd.toFixed(2)} USD deja disponib pou itilize.`) +
      this.p('Ale nan app OZAMAPAY ou pou wè detay kat ou a e kòmanse fè acha.') +
      this.p('Mèsi pou pasyans ou pandan nou te rezoud pwoblèm teknik yo.') +
      this.p('Ekip OZAMAPAY') +
      this.btn('Wè Kat Ou →', `${this.frontendUrl}/dashboard`),
    );
    await this.send(email, 'Kat Vityèl Ou Disponib!', html);
  }

  async sendCardManualCredit(
    email: string,
    name: string,
    amountUsd: number,
    reason: string,
  ): Promise<void> {
    const firstName = (name || 'Kliyan').trim().split(' ')[0];
    const now = new Date().toLocaleDateString('fr-HT');
    const html = this.wrap(
      'Kat ou kredite',
      'Kat Ou Kredite',
      this.badge('KREDITE') +
      `<div style="height:16px;"></div>` +
      this.amountBox(`+$${amountUsd.toFixed(2)}`, 'Ajoute sou kat ou') +
      this.table(
        this.infoRow('Rezon', reason) +
        this.infoRow('Dat', now),
      ) +
      this.p(`Bonjou ${firstName},`) +
      this.p(`Nou fèk ajoute $${amountUsd.toFixed(2)} sou kat vityèl ou a.`) +
      this.accentLine('Kòb la deja disponib — verifye balans kat ou nan app la.') +
      this.btn('Wè Kat Ou →', `${this.frontendUrl}/dashboard`),
    );
    await this.send(email, 'Kat ou kredite', html);
  }

  async sendCardOtp(
    email: string,
    name: string,
    code: string,
    last4: string,
    expiresInMinutes: number,
  ): Promise<void> {
    const firstName = (name || 'Kliyan').trim().split(' ')[0];
    const html = this.wrap(
      'Kòd otorizasyon kat ou',
      'Kòd Otorizasyon',
      this.p(`Bonjou ${firstName},`) +
      this.p(
        `Yon machann mande yon kòd otorizasyon pou konplete yon acha sou kat ou a` +
        `${last4 ? ` (...${last4})` : ''}. Itilize kòd sa a:`
      ) +
      `<div style="background:#0F121E;border:2px solid #FF7A00;border-radius:10px;padding:32px;text-align:center;margin:0 0 20px;">
        <p style="margin:0 0 14px;font-size:11px;font-weight:700;letter-spacing:3px;color:#FF7A00;text-transform:uppercase;">Kòd Otorizasyon</p>
        <p style="margin:0;font-size:44px;font-weight:900;color:#FF7A00;letter-spacing:10px;font-family:monospace;">${code}</p>
      </div>` +
      this.accentLine(`Kòd sa a valid pou ${expiresInMinutes} minit sèlman.`) +
      this.p('Si w pa t eseye fè yon acha, ou ka inyore imèl sa a an sekirite — kòd la ap ekspire pou kont li.'),
    );
    await this.send(email, `Kòd otorizasyon kat ou — ${code}`, html);
  }

  // Pa janm mansyone non founisè kat la (ex: StroWallet) nan tèks kliyan wè —
  // sèlman tèm jenerik tankou "bank/founisè k ap jere kat vityèl yo".
  async sendCardFundingOutageNotice(email: string, name: string): Promise<void> {
    const firstName = (name || 'Kliyan').trim().split(' ')[0];
    const html = this.wrap(
      'Enfòmasyon enpòtan — Rechaj kat vityèl ou',
      'Enfòmasyon Enpòtan',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${firstName},`) +
      this.p('Nou gen yon enteripsyon tanporè bò kote bank/founisè k ap jere kat vityèl yo, ki afekte rechaj kat USD pou kounye a. Nou swiv sitiyasyon an de prè.') +
      this.accentLine('Kat ou toujou aktif — ou ka kontinye fè acha ak balans ki deja sou li. Sèlman AJOUTE lajan sou kat la ki pa disponib pou kounye a.') +
      this.p('Nou ap enfòme w imedyatman lè sèvis la retabli. Mèsi pou pasyans ou.') +
      this.p('Ekip OZAMAPAY'),
      '#e65100',
    );
    await this.send(email, 'Enfòmasyon enpòtan — Rechaj kat vityèl ou', html);
  }

  // Pa janm mansyone non founisè kat la (ex: StroWallet) nan tèks kliyan wè —
  // sèlman tèm jenerik tankou "bank/founisè k ap jere kat nou yo".
  async sendMastercardBackupNotice(email: string, name: string): Promise<void> {
    const firstName = (name || 'Kliyan').trim().split(' ')[0];
    const html = this.wrap(
      'Enfòmasyon sou Sèvis Kat Vityèl Ou',
      'Enfòmasyon Enpòtan',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${firstName},`) +
      this.p('N ap ekri w pou n enfòme w sou yon sitiyasyon k ap afekte kat vityèl ou a kounye a.') +
      this.p('Bank/founisè k ap jere kat nou yo ap rankontre kèk difikilte ak konpayi Visa nan kreyasyon ak rechaj kat VISA yo. N ap swiv sitiyasyon an de prè avèk yo, e n ap fè tout sa nou kapab pou rezoud sa pi vit posib.') +
      this.accentLine('Bòn nouvèl: Pou moun ki gen ijans, nou mete yon kat backup disponib — yon kat Mastercard — pou w ka kontinye fè tout tranzaksyon ou yo san pwoblèm.') +
      this.p('Nou mande eskiz pou dezajreman kat ou a te koze w pandan tan sa a.') +
      this.p('Kòb ki sou kat ou a an sekirite, li pa pèdi ni deplase. Talè konsa, n ap voye w yon lòt mesaj pou eksplike w egzakteman kijan pou w kòmanse itilize nouvo kat Mastercard backup la.') +
      this.p('Mèsi anpil pou konfyans ak pasyans ou kontinye demontre pou OZAMAPAY.') +
      this.p('Ak respè,<br>Ekip OZAMAPAY'),
      '#e65100',
    );
    await this.send(email, 'Enfòmasyon sou Sèvis Kat Vityèl Ou', html);
  }

  async sendCardCreationDelayNotice(email: string, name: string): Promise<void> {
    const firstName = (name || 'Kliyan').trim().split(' ')[0];
    const html = this.wrap(
      'Enfòmasyon sou Kreyasyon Kat Vityèl',
      'Enfòmasyon Enpòtan',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${firstName},`) +
      this.p('N ap enfòme w sou yon sitiyasyon k ap afekte kreyasyon kat vityèl kounye a.') +
      this.p('Bank/founisè k ap jere kat nou yo ap rankontre kèk difikilte ak konpayi Visa. Sa vle di kreyasyon nouvo kat Visa ka pran plis tan pase nòmal pou kounye a.') +
      this.accentLine('Bòn nouvèl: Nou mete yon opsyon backup disponib — yon kat Mastercard — pou moun ki bezwen kat ijan.') +
      this.p('Si w gen yon demand KYC an atant, sa pa chanje anyen pou pwosesis verifikasyon w lan — n ap kontinye trete l nòmalman, e depi w apwouve, w ap gen aksè a opsyon kat (Visa oswa Mastercard backup) menm jan ak tout lòt kliyan.') +
      this.p('Mèsi pou konfyans ak pasyans ou.') +
      this.p('Ak respè,<br>Ekip OZAMAPAY'),
      '#e65100',
    );
    await this.send(email, 'Enfòmasyon sou Kreyasyon Kat Vityèl', html);
  }

  // 4 oct 2026 — anons retour kreyasyon Kat Visa (5 out, midi). Tèks egzat
  // apwouve, pa modifye san apwobasyon.
  async sendVisaCardReturnAnnouncement(email: string): Promise<void> {
    const subject = 'Retour des Cartes Visa — Disponible demain à partir de midi';
    const whatsappUrl = 'https://whatsapp.com/channel/0029Vb7sB7O9WtC086cSz343';
    const html = this.wrap(
      subject,
      'Retour des Cartes Visa',
      this.p('Cher(e) client(e) OZAMAPAY,') +
      this.p("Nous avons le plaisir de vous annoncer que vous pourrez à nouveau créer vos Cartes Visa à partir de demain, 5 Octobre, à midi (12h00).") +
      this.p("Vous pourrez créer votre carte directement depuis l'application OZAMAPAY.") +
      this.p("Si vous disposiez déjà d'une carte Visa et souhaitez effectuer un suivi, n'hésitez pas à nous contacter.") +
      this.p('Pour rester informé(e) en temps réel de toutes nos mises à jour, rejoignez notre canal WhatsApp officiel :') +
      this.btn('Rejoindre le canal WhatsApp →', whatsappUrl) +
      `<div style="height:16px;"></div>` +
      this.p('Merci de votre patience et de votre confiance.') +
      this.p("L'équipe OZAMAPAY"),
      '#22C55E',
    );
    await this.send(email, subject, html);
  }

  // ── Kanpay 24 out 2026 (3 gwoup) — tèks egzat apwouve, pa modifye san apwobasyon ──

  private campaignContact(): string {
    return this.p('Pou kesyon, kontakte nou:<br>WhatsApp: +509 31 91 99 91<br>Apèl/SMS entènasyonal: +1 904 943 3430') +
      this.p('Ekip OZAMAPAY');
  }

  // Avis officiel — pann tanporè Mastercard (25 sept 2026). Tèks egzat
  // apwouve pa CEO, pa modifye san apwobasyon.
  async sendMastercardTemporaryOutageNotice(email: string): Promise<void> {
    const subject = 'Avis important : interruption temporaire de service sur les cartes Mastercard OZAMAPAY';
    const html = this.wrap(
      subject,
      'Avis Important',
      this.p('Madame, Monsieur,') +
      this.p("Nous tenons à vous informer d'une interruption temporaire affectant certaines opérations liées aux cartes Mastercard émises via la plateforme OZAMAPAY.") +
      this.p("Cet incident trouve son origine chez notre partenaire bancaire émetteur et n'affecte en aucun cas la sécurité de vos fonds ni l'intégrité de votre compte OZAMAPAY. Nos équipes techniques, en coordination étroite avec celles de notre partenaire, sont pleinement mobilisées pour rétablir un fonctionnement normal dans les plus brefs délais.") +
      this.p("Durant cette période, vous pourriez rencontrer des difficultés lors de transactions, de rechargements ou de consultations relatives à votre carte Mastercard. Nous vous invitons à ne pas multiplier les tentatives, celles-ci n'ayant aucune incidence sur le délai de résolution et pouvant générer des messages d'erreur récurrents.") +
      this.p("Nous sommes pleinement conscients de la gêne que cette situation peut occasionner dans votre usage quotidien, et vous prions de bien vouloir nous en excuser. La confiance que vous accordez à OZAMAPAY constitue le fondement de notre engagement, et nous mettons tout en œuvre pour vous garantir un service à la hauteur de vos attentes.") +
      this.p("Une communication vous sera adressée dès le rétablissement complet du service, ainsi qu'un point d'étape si la résolution venait à requérir davantage de temps que prévu.") +
      this.p('Notre équipe de support demeure à votre entière disposition pour toute question.') +
      this.p('Nous vous remercions de votre compréhension et de la confiance que vous continuez de nous témoigner.') +
      this.p("Veuillez agréer, Madame, Monsieur, l'expression de nos salutations distinguées.") +
      this.p("L'équipe OZAMAPAY"),
      '#e65100',
    );
    await this.send(email, subject, html);
  }

  async sendWithdrawalNetworkResolvedNotice(email: string): Promise<void> {
    const subject = 'Mizajou sou demann retrè ou a';
    const html = this.wrap(
      subject,
      'Mizajou Enpòtan',
      this.p('Bonjou,') +
      this.p('Nou eskize nou pou reta a sou demann retrè ou a. Nou te fè eksperyans yon pwoblèm rezo teknik ak founisè MonCash/NatCash ki te anpeche nou trete demann yo alè.') +
      this.p('Bòn nouvèl: pwoblèm nan rezoud, e nou kòmanse trete demann retrè yo KOUNYE A.') +
      this.p('Ou ap resevwa konfimasyon depi retrè ou a trete.') +
      this.p('Mèsi pou pasyans ou.') +
      this.campaignContact(),
      '#2e7d32',
    );
    await this.send(email, subject, html);
  }

  // Pa janm mansyone non founisè kat la (ex: StroWallet) nan tèks kliyan wè —
  // sèlman "founisè kat nou an", menm règ ak lòt notice yo.
  async sendCardCreationProviderDelayNotice(email: string): Promise<void> {
    const subject = 'Estati kreyasyon kat ou a';
    const html = this.wrap(
      subject,
      'Estati Kreyasyon Kat',
      this.p('Bonjou,') +
      this.p('Nou konfime KYC ou apwouve san pwoblèm.') +
      this.p('Konsènan kreyasyon kat vityèl la: nou fè eksperyans yon pwoblèm teknik ki soti bò kote founisè kat nou an, ki afekte tout kliyan kounye a (pa yon bagay ou fè mal). Ekip nou an ap travay aktivman pou rezoud sa.') +
      this.p('Nou mande w yon ti pasyans pandan tan sa a — n ap kontakte w imedyatman depi sèvis la retabli pou ou ka kreye kat ou san pwoblèm.') +
      this.p('Rasire w: pa gen okenn frè chaje pou tantativ ki echwe.') +
      this.p('Mèsi pou konprann ou.') +
      this.campaignContact(),
      '#e65100',
    );
    await this.send(email, subject, html);
  }

  // Pa janm mansyone non founisè kat la (ex: StroWallet) nan tèks kliyan wè —
  // sèlman "founisè kat vityèl nou an", menm règ ak lòt notice yo.
  async sendCardServiceProviderMaintenanceNotice(email: string): Promise<void> {
    const subject = 'Mizajou enpòtan sou sèvis kat vityèl OZAMAPAY';
    const html = this.wrap(
      subject,
      'Mizajou Sèvis Kat Vityèl',
      this.p('Bonjou fanmi OZAMAPAY,') +
      this.p('Nou vle pran yon moman pou eksplike w sitiyasyon aktyèl la ak sa n ap fè pou kontinye amelyore sèvis nou an.') +
      this.p('Sak pase: Founisè kat vityèl nou an ap fè kèk ajisteman teknik nan sistèm yo, ki afekte plizyè operasyon kounye a — enkli kreyasyon nouvo kat, rechaj, ak kèk fonksyon sou kat ki deja aktif yo.') +
      this.p('Rasire w: pa gen okenn lajan ki pèdi. Tout tantativ ki echwe ranbouse otomatikman, e balans ou rete an sekirite pandan tout tan sa a.') +
      this.p('Sa n ap fè: Nou swiv sitiyasyon an chak jou, e nou anplis ap devlope plizyè patenarya siplemantè pou ranfòse fyabilite sèvis nou pou tout tan alavni.') +
      this.p('Pwochèn etap yo: N ap kontinye enfòme w chak fwa gen yon devlopman enpòtan.') +
      this.p('Mèsi pou pasyans ak konfyans ou nan OZAMAPAY.') +
      this.campaignContact(),
      '#e65100',
    );
    await this.send(email, subject, html);
  }

  async sendCardPendingRecharge(
    email: string,
    name: string,
    shortfallHtg: number,
    missingHtg: number,
  ): Promise<void> {
    const firstName = (name || 'Kliyan').trim().split(' ')[0];
    const shortfallFmt = shortfallHtg.toLocaleString('fr-HT');
    const missingFmt = missingHtg.toLocaleString('fr-HT');
    const html = this.wrap(
      'Kat ou dezaktive — rechaje wallet ou pou nouvo kat',
      'Aksyon Nesesè',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${firstName},`) +
      this.p('Kat ou a te dezaktive pa StroWallet (sa ka rive apre plizyè tantativ tranzaksyon ki echwe, oswa achte nan yon kategori komèsan ki pa otorize).') +
      this.p(`Pou n ka kreye yon nouvo kat pou ou, gen ${shortfallFmt} HTG frè ranplasman ki poko kouvri (wallet ou manke ${missingFmt} HTG).`) +
      this.accentLine(`Rechaje wallet ou ak omwen ${missingFmt} HTG, epi n ap kreye nouvo kat la otomatikman pou ou.`) +
      this.p('Konsèy: pou evite sa rive ankò, toujou kenbe yon ti balans sou kat ou lè w ap fè acha, epi evite eseye peye lè kat la pa gen ase lajan.') +
      this.btn('Rechaje Wallet Ou →', `${this.frontendUrl}/dashboard`),
      '#e65100',
    );
    await this.send(email, 'Kat ou dezaktive — rechaje wallet ou pou nouvo kat', html);
  }

  // Backfill technique sou dosye KYC deja apwouve — jamè mansyone founisè
  // (ex: StroWallet) nan tèks kliyan wè, menm règ ak lòt notice yo.
  async sendIdPhotoUpdateRequest(email: string, name: string): Promise<void> {
    const firstName = (name || 'Kliyan').trim().split(' ')[0];
    const html = this.wrap(
      'Aksyon rapid — nou bezwen yon nouvo foto pyès idantite w',
      'Aksyon Nesesè',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${firstName},`) +
      this.p('N ap fè yon mizajou teknik nan sistèm verifikasyon nou an, e nou remake dosye ou pa gen yon foto pyès idantite ki anrejistre kòrèkteman nan fòma nou bezwen kounye a.') +
      this.accentLine('Sa PA yon nouvo verifikasyon — kont ou rete APWOUVE jan li ye a, e pa gen okenn frè adisyonèl. Nou senpleman bezwen yon kopi teknik pou dosye w.') +
      this.p('Tanpri reponn dirèkteman a imèl sa a (oswa voye nou l sou WhatsApp) ak yon foto klè pyès idantite w — menm dokiman ou te itilize pou premye verifikasyon an (kat idantite nasyonal, paspò, elatriye).') +
      this.p('Yon fwa nou resevwa l, n ap mete dosye w ajou san w pa bezwen fè lòt bagay.') +
      this.p('Mèsi pou konprann ak koperasyon ou.') +
      this.p('Ak respè,<br>Ekip OZAMAPAY'),
      '#e65100',
    );
    await this.send(email, 'Aksyon rapid — nou bezwen yon nouvo foto pyès idantite w', html);
  }

  // 4 oct 2026 — StroWallet rejte cardkyc si adrès (line1) a twò kout/enkomplè
  // ("address1 is too short", konfime AN LIVE). Menm apwòch ak
  // sendIdPhotoUpdateRequest(): kont rete APWOUVE, pa gen frè adisyonèl,
  // kliyan reponn ak adrès konplè, StrowalletService.pollPendingCardCreations-
  // style otomatizasyon pa aplikab isit la (se KycService.applyCorrectedAddress()
  // ki relanse kreyasyon kat la otomatikman yon fwa admin mete adrès la ajou).
  async sendAddressTooShortNotice(email: string, name: string): Promise<void> {
    const firstName = (name || 'Kliyan').trim().split(' ')[0];
    const html = this.wrap(
      'Aksyon rapid — nou bezwen konplete adrès ou',
      'Aksyon Nesesè',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${firstName},`) +
      this.p('N ap fè yon mizajou teknik nan sistèm kreyasyon kat vityèl nou an, e nou remake adrès ki nan dosye KYC ou a twò kout/enkonplè pou nouvo egzijans sistèm nan.') +
      this.accentLine('Sa PA yon nouvo verifikasyon — KYC ou rete APWOUVE jan li ye a, e pa gen okenn frè adisyonèl. Nou senpleman bezwen adrès konplè w (non lari, nimewo, katye) pou n ka konplete pwosesis kreyasyon kat vityèl la pou ou.') +
      this.p('Tanpri reponn dirèkteman a imèl sa a (oswa voye nou l sou WhatsApp: +509 31 91 99 91) ak adrès konplè ou.') +
      this.p('Yon fwa nou mete l ajou, n ap kontinye/kreye kat ou otomatikman, san ou pa bezwen fè lòt demand.') +
      this.p('Mèsi pou konprann ak koperasyon ou.') +
      this.p('Ak respè,<br>Ekip OZAMAPAY'),
      '#e65100',
    );
    await this.send(email, 'Aksyon rapid — nou bezwen konplete adrès ou', html);
  }

  // 8 oct 2026 — kliyan ki achte yon gift card pandan kòd la poko pare
  // imedyatman (eta PROCESSING→COMPLETED apre) pa t janm resevwa okenn imèl
  // konfimasyon lè kòd la fini pare — fonksyon sa a pa t egziste. Mesaj la PA
  // dwe janm kontni redeemCode a (rezon sekirite, imèl ka entèsepte) — kliyan
  // dwe ale nan app la pou wè kòd la.
  async sendGiftCardReadyNotice(email: string, name: string, productName: string, orderDate: string): Promise<void> {
    const firstName = (name || 'Kliyan').trim().split(' ')[0];
    const html = this.wrap(
      'Gift card ou a pare',
      'Gift Card Ou Pare',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${firstName},`) +
      this.p(`Gift card ${productName} ou te achte ${orderDate} la pare depi lontan — men nou pa t voye w yon konfimasyon, eskize nou.`) +
      this.accentLine('Pou wè kòd ou: louvri app OZAMAPAY → seksyon "Kado & Kredi" → ou ap jwenn kòmand ou a ak kòd la.') +
      this.p('Si ou gen difikilte, reponn imèl sa a oswa kontakte nou sou WhatsApp: +509 31 91 99 91') +
      this.p('Ekip OZAMAPAY') +
      this.btn('Wè Kòd Ou →', `${this.frontendUrl}/dashboard`),
    );
    await this.send(email, 'Gift card ou a pare', html);
  }

  async sendSystemAlert(error: string, uptime: number): Promise<void> {
    const now = new Date().toLocaleDateString('fr-HT');
    const html = this.wrap(
      'URGENCE — Sistèm OZAMAPAY bezwen atansyon',
      'Alèt Sistèm',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p('Sistèm OZAMAPAY detekte yon pwoblèm teknik. Verifye Render dashboard imedyatman epi pran aksyon nesesè yo.') +
      this.table(
        this.infoRow('Erè', `<span style="font-family:monospace;font-size:12px;color:#B71C1C;">${error}</span>`) +
        this.infoRow('Uptime', `${uptime}s`) +
        this.infoRow('Dat', now),
      ),
      '#B71C1C',
    );
    await this.send('contact@ozamapay.com', 'URGENCE — Sistèm OZAMAPAY bezwen atansyon', html);
  }

  async sendRateStaleAlert(key: string, value: number, lastUpdatedAt: Date): Promise<void> {
    const now = new Date().toLocaleDateString('fr-HT');
    const lastUpdatedFmt = lastUpdatedAt.toLocaleDateString('fr-HT');
    const daysStale = Math.floor((Date.now() - lastUpdatedAt.getTime()) / (24 * 60 * 60 * 1000));
    const html = this.wrap(
      `Rapèl — to ${key} poko mete ajou`,
      'Rapèl To Chanj',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p(`To "${key}" pa mete ajou depi ${daysStale} jou — verifye si li toujou kòrèk parapò ak to mache reyèl la.`) +
      this.table(
        this.infoRow('Kle', key) +
        this.infoRow('Valè aktyèl', String(value)) +
        this.infoRow('Dènye MAJ', lastUpdatedFmt) +
        this.infoRow('Jou san chanjman', String(daysStale)) +
        this.infoRow('Dat', now),
      ) +
      this.p('Si to a toujou kòrèk, ou pa bezwen fè anyen. Si li bezwen chanje, mete l ajou via /rates/update.'),
      '#e65100',
    );
    await this.send('contact@ozamapay.com', `Rapèl — to ${key} poko mete ajou`, html);
  }

  // Rezime yon sikl BSICardsBalanceSyncService — cron tanporè k ap tann
  // konfimasyon webhook BSICards fonksyone (wè bsicards-balance-sync.service.ts).
  async sendBsicardsBalanceDriftAlert(
    drifts: { cardId: string; email: string; name: string | null; oldBalance: number; newBalance: number; diff: number }[],
  ): Promise<void> {
    const now = new Date().toLocaleDateString('fr-HT');
    const rows = drifts
      .map((d) =>
        this.infoRow(
          `${d.name ?? d.email} (${d.cardId.slice(0, 8)}…)`,
          `€${d.oldBalance.toFixed(2)} → €${d.newBalance.toFixed(2)} (diferans €${d.diff.toFixed(2)})`,
        ),
      )
      .join('');
    const html = this.wrap(
      'Balans kat BSICards senkwonize otomatikman — OZAMAPAY',
      'Drift Balans BSICards',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p(`Cron tanporè a jwenn ${drifts.length} kat Mastercard EUR kote balans lokal la pa t matche vrè balans BSICards la, e li korije yo otomatikman (senkwonizasyon afichaj sèlman, pa gen chaj/ranbousman).`) +
      this.table(rows) +
      this.p(`Dat: ${now}`) +
      this.accentLine('Sa a se yon mekanis TANPORÈ pandan n ap tann konfimasyon webhook BSICards fonksyone pou vre — si ou wè alèt sa yo souvan, sa vle di gen anpil aktivite kat oswa webhook la poko pare.'),
      '#e65100',
    );
    await this.send('contact@ozamapay.com', `Balans kat BSICards senkwonize otomatikman (${drifts.length} kat)`, html);
  }

  // Admin-sèlman — sekirize men, konteni an mansyone StroWallet paske sa a
  // pa janm ale bay kliyan an (kontrèman ak Transaction.description).
  async sendCardCreationFailureAlert(
    email: string,
    name: string | null,
    userId: string,
    context: string,
    errorMessage: string,
  ): Promise<void> {
    const now = new Date().toLocaleDateString('fr-HT');
    const html = this.wrap(
      'Kliyan bloke sou kreyasyon kat NFC — OZAMAPAY',
      'Alèt Kat Vityèl',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p('Kliyan sa a gen 2 echèk konsekitif create-nfc-card — pwobableman ap bezwen yon nouvo email (menm modèl ak ka anvan yo).') +
      this.table(
        this.infoRow('Kliyan', `${name || '—'} (${email})`) +
        this.infoRow('userId', userId) +
        this.infoRow('Kontèks', context === 'REPLACEMENT' ? 'Ranplasman' : 'Kreyasyon nòmal') +
        this.infoRow('Dènye erè StroWallet', `<span style="font-family:monospace;font-size:12px;">${errorMessage}</span>`) +
        this.infoRow('Dat', now),
      ),
      '#B71C1C',
    );
    await this.send('contact@ozamapay.com', 'Kliyan bloke sou kreyasyon kat NFC — OZAMAPAY', html);
  }

  // 4 oct 2026 — cardkyc ka rete "pending" (eta tranzitwa ki ta dwe rezoud
  // nan kèk minit) pandan plis pase 1è — PA yon echèk definitif, men yon
  // siyal pou revizyon manyèl (dashboard ziiropay) si StroWallet gen yon
  // blokaj reyèl. Admin-sèlman, pa gen aksyon otomatik ki pran apati alèt sa a.
  async sendCardCreationPendingStuckAlert(
    email: string,
    name: string | null,
    userId: string,
    customerId: string,
    context: string,
    pendingSinceMinutes: number,
  ): Promise<void> {
    const now = new Date().toLocaleDateString('fr-HT');
    const html = this.wrap(
      'cardkyc rete "pending" plis pase 1è — OZAMAPAY',
      'Alèt Verifikasyon Kat Vityèl',
      this.badge('ATANSYON') +
      `<div style="height:16px;"></div>` +
      this.p('cardkyc kliyan sa a rete nan estati "pending" depi plis pase 1è — pifò ka rezoud nan kèk minit, kidonk sa a ka endike yon blokaj reyèl kote StroWallet. Verifye dashboard ziiropay manyèlman.') +
      this.table(
        this.infoRow('Kliyan', `${name || '—'} (${email})`) +
        this.infoRow('userId', userId) +
        this.infoRow('customer_id (ziiropay)', customerId) +
        this.infoRow('Kontèks', context === 'REPLACEMENT' ? 'Ranplasman' : 'Kreyasyon nòmal') +
        this.infoRow('Dire "pending"', `${pendingSinceMinutes} minit`) +
        this.infoRow('Dat', now),
      ),
      '#e65100',
    );
    await this.send('contact@ozamapay.com', 'cardkyc rete "pending" plis pase 1è — OZAMAPAY', html);
  }

  async sendFinanceConfirmed(
    email: string,
    name: string,
    serviceType: string,
    amount: number,
    mode: string,
  ): Promise<void> {
    const isBuy = mode === 'BUY';
    const amountFmt = Number(amount).toLocaleString('fr-HT');
    const now = new Date().toLocaleDateString('fr-HT');
    const html = this.wrap(
      `Demann ${serviceType} ou konfime — OZAMAPAY`,
      'Finance Konfime',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      this.amountBox(`${amountFmt} HTG`, isBuy ? 'Montan kredite' : 'Montan trete') +
      this.table(
        this.infoRow('Sèvis', serviceType) +
        this.infoRow('Operasyon', isBuy ? 'Achte (Depot)' : 'Vann (Retrè)') +
        this.infoRow('Dat', now),
      ) +
      this.p(`Bonjou ${name},`) +
      (isBuy
        ? this.p(`Demann ${serviceType} ou an konfime. Montan an ajoute nan kont ou.`)
        : this.p(`Demann ${serviceType} ou an trete avèk siksè. Peman an ap fèt selon metòd ou chwazi a.`)
      ) +
      this.p('Tout echanj yo verifye epi sekirize pa ekip OZAMAPAY.'),
    );
    await this.send(email, `Demann ${serviceType} ou konfime — OZAMAPAY`, html);
  }

  async sendAgentTopupConfirmed(
    clientEmail: string,
    clientName: string,
    agentName: string,
    amount: number,
    agentEmail: string,
  ): Promise<void> {
    const amountFmt = Number(amount).toLocaleString('fr-HT');
    const commissionFmt = Number(amount * 0.02).toLocaleString('fr-HT');
    const now = new Date().toLocaleDateString('fr-HT');

    const htmlClient = this.wrap(
      `Depot konfime pa ajans ou — ${amountFmt} HTG`,
      'Depot Ajans Konfime',
      this.badge('KREDITE') +
      `<div style="height:16px;"></div>` +
      this.amountBox(`${amountFmt} HTG`, 'Montan kredite') +
      this.table(
        this.infoRow('Ajans', agentName) +
        this.infoRow('Dat', now),
      ) +
      this.p(`Bonjou ${clientName},`) +
      this.p(`Ajans ${agentName} fè yon depot nan kont ou avèk siksè. Lajan an disponib kounye a. Ou ka itilize l imedyatman.`),
    );

    const htmlAgent = this.wrap(
      `Topup kliyan konfime — ${amountFmt} HTG`,
      'Topup Kliyan Konfime',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      this.table(
        this.infoRow('Kliyan', clientEmail) +
        this.infoRow('Montan', `${amountFmt} HTG`) +
        this.infoRow('Komisyon (2%)', `${commissionFmt} HTG`) +
        this.infoRow('Dat', now),
      ) +
      this.p(`Bonjou ${agentName},`) +
      this.p(`Topup ou fè pou kliyan ${clientEmail} an trete avèk siksè. Komisyon ou ajoute nan kont ajans ou.`),
    );

    await this.send(clientEmail, `Depot konfime pa ajans ou — ${amountFmt} HTG`, htmlClient);
    await this.send(agentEmail, `Topup kliyan konfime — ${amountFmt} HTG`, htmlAgent);
  }

  async sendAgentWithdrawConfirmed(
    clientEmail: string,
    clientName: string,
    agentName: string,
    amount: number,
    agentEmail: string,
  ): Promise<void> {
    const amountFmt = Number(amount).toLocaleString('fr-HT');
    const commissionFmt = Number(amount * 0.0075).toLocaleString('fr-HT');
    const now = new Date().toLocaleDateString('fr-HT');

    const htmlClient = this.wrap(
      `Retrè konfime pa ajans ou — ${amountFmt} HTG`,
      'Retrè Ajans Konfime',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      this.amountBox(`${amountFmt} HTG`, 'Montan retire') +
      this.table(
        this.infoRow('Ajans', agentName) +
        this.infoRow('Dat', now),
      ) +
      this.p(`Bonjou ${clientName},`) +
      this.p(`Ajans ${agentName} trete retrè ou avèk siksè. Lajan an ap rive selon metòd ou chwazi a.`),
      '#1565C0',
    );

    const htmlAgent = this.wrap(
      `Retrè kliyan konfime — ${amountFmt} HTG`,
      'Retrè Kliyan Konfime',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      this.table(
        this.infoRow('Kliyan', clientEmail) +
        this.infoRow('Montan', `${amountFmt} HTG`) +
        this.infoRow('Komisyon (0.75%)', `${commissionFmt} HTG`) +
        this.infoRow('Dat', now),
      ) +
      this.p(`Bonjou ${agentName},`) +
      this.p(`Retrè ou fè pou kliyan ${clientEmail} an trete avèk siksè. Komisyon ou ajoute nan kont ajans ou.`),
      '#1565C0',
    );

    await this.send(clientEmail, `Retrè konfime pa ajans ou — ${amountFmt} HTG`, htmlClient);
    await this.send(agentEmail, `Retrè kliyan konfime — ${amountFmt} HTG`, htmlAgent);
  }

  async sendMerchantApplication(
    merchantEmail: string,
    businessName: string,
    phone: string,
    address: string,
    plan: string,
  ): Promise<void> {
    const now = new Date().toLocaleDateString('fr-HT');

    const htmlMerchant = this.wrap(
      `Demann komèsan ${businessName} resevwa — OZAMAPAY`,
      'Demann Komèsan Resevwa',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${businessName},`) +
      this.p('Nou resevwa demann ou pou vin partenè OZAMAPAY. Ekip nou an ap kontakte ou nan 24 a 48 èdtan pou konfime detay ak ba ou aksè nan sistèm lan.') +
      this.table(
        this.infoRow('Biznis', businessName) +
        this.infoRow('Plan', plan) +
        this.infoRow('Telefòn', phone) +
        this.infoRow('Dat', now),
      ) +
      this.accentLine('Pandan ke ou ap tann, ou ka kontakte nou sou WhatsApp pou nenpòt kesyon.'),
    );

    const htmlAdmin = this.wrap(
      `Nouvel demann komèsan: ${businessName}`,
      'Demann Komèsan Nouvo',
      this.badge('IJAN') +
      `<div style="height:16px;"></div>` +
      this.p('Yon nouvo komèsan soumèt yon demann pou vin partenè OZAMAPAY.') +
      this.table(
        this.infoRow('Biznis', businessName) +
        this.infoRow('Email', merchantEmail) +
        this.infoRow('Telefòn', phone) +
        this.infoRow('Adrès', address) +
        this.infoRow('Plan', plan) +
        this.infoRow('Dat', now),
      ),
      '#1565C0',
    );

    await this.send(merchantEmail, `Demann komèsan ou resevwa — OZAMAPAY`, htmlMerchant);
    await this.send('contact@ozamapay.com', `Nouvel demann komèsan: ${businessName}`, htmlAdmin);
  }

  async sendKycReminder(email: string, name: string, verifiedCount: number, totalCount: number): Promise<void> {
    const html = `<!DOCTYPE html>
<html lang="ht">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ou prèske rive — OZAMAPAY</title></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:560px;background:#ffffff;border-radius:4px;overflow:hidden;border:1px solid #eeeeee;">

        <!-- HEADER -->
        <tr>
          <td style="background:#0F121E;padding:28px 40px;">
            <span style="display:inline-block;padding:4px 12px;background:#FF7A00;border-radius:20px;font-size:10px;font-weight:700;letter-spacing:1.5px;color:#ffffff;text-transform:uppercase;margin-bottom:14px;">OZAMAPAY</span>
            <p style="margin:0;font-size:26px;font-weight:800;color:#ffffff;line-height:1.3;">Ou pr&egrave;ske rive</p>
            <p style="margin:10px 0 0;font-size:13px;color:rgba(255,255,255,0.6);line-height:1.5;"><strong style="color:#FF7A00;">${verifiedCount}</strong> moun deja verifye kont yo sou <strong style="color:#ffffff;">${totalCount}</strong> enskripsyon</p>
          </td>
        </tr>

        <!-- BODY -->
        <tr>
          <td style="padding:36px 40px 32px;background:#ffffff;">

            <p style="margin:0 0 16px;font-size:14px;color:#444444;line-height:1.7;">Bonjou ${name},</p>
            <p style="margin:0 0 14px;font-size:14px;color:#444444;line-height:1.7;">Kont ou deja kreye. Ou manke yon s&egrave;l etap &mdash; verifikasyon idantite (KYC). Sa se s&egrave;l bagay ki separe ou ak aks&egrave; konpl&egrave; nan OZAMAPAY.</p>
            <p style="margin:0 0 24px;font-size:14px;color:#444444;line-height:1.7;">Apre KYC, ou ka voye lajan, resevwa transfè, epi gen kat VISA ou gratis &mdash; jou a jou depi Ayiti.</p>

            <!-- 4 benefit cards -->
            <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 28px;">
              <tr>
                <td width="50%" style="padding:0 6px 12px 0;">
                  <div style="background:#f9f9f9;border-radius:8px;padding:16px;text-align:center;">
                    <p style="margin:0;font-size:22px;">&#128179;</p>
                    <p style="margin:6px 0 0;font-size:12px;font-weight:700;color:#0F121E;">Kat VISA Gratis</p>
                    <p style="margin:4px 0 0;font-size:11px;color:#888888;">Kreye l gratis apre KYC</p>
                  </div>
                </td>
                <td width="50%" style="padding:0 0 12px 6px;">
                  <div style="background:#f9f9f9;border-radius:8px;padding:16px;text-align:center;">
                    <p style="margin:0;font-size:22px;">&#128176;</p>
                    <p style="margin:6px 0 0;font-size:12px;font-weight:700;color:#0F121E;">Retr&egrave; Disponib</p>
                    <p style="margin:4px 0 0;font-size:11px;color:#888888;">MonCash, Natcash, USDT</p>
                  </div>
                </td>
              </tr>
              <tr>
                <td width="50%" style="padding:0 6px 0 0;">
                  <div style="background:#f9f9f9;border-radius:8px;padding:16px;text-align:center;">
                    <p style="margin:0;font-size:22px;">&#128722;</p>
                    <p style="margin:6px 0 0;font-size:12px;font-weight:700;color:#0F121E;">Amazon / AliExpress</p>
                    <p style="margin:4px 0 0;font-size:11px;color:#888888;">Achte enlign toupatou</p>
                  </div>
                </td>
                <td width="50%" style="padding:0 0 0 6px;">
                  <div style="background:#f9f9f9;border-radius:8px;padding:16px;text-align:center;">
                    <p style="margin:0;font-size:22px;">&#127873;</p>
                    <p style="margin:6px 0 0;font-size:12px;font-weight:700;color:#0F121E;">Gift Cards &amp; Kredi</p>
                    <p style="margin:4px 0 0;font-size:11px;color:#888888;">Netflix, Spotify, Xbox...</p>
                  </div>
                </td>
              </tr>
            </table>

            <!-- 3 steps -->
            <p style="margin:0 0 16px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;color:#888888;">3 etap senp pou konplete KYC ou</p>

            <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 28px;">
              <tr>
                <td style="vertical-align:top;width:36px;padding-bottom:18px;">
                  <div style="width:32px;height:32px;border-radius:50%;background:#FF7A00;font-size:14px;font-weight:900;color:#ffffff;text-align:center;line-height:32px;">1</div>
                </td>
                <td style="vertical-align:top;padding-left:12px;padding-bottom:18px;">
                  <p style="margin:0;font-size:14px;font-weight:700;color:#1a1a1a;line-height:1.5;">Foto ID nasyonal ou</p>
                  <p style="margin:4px 0 0;font-size:12px;color:#888888;line-height:1.5;">Paspò, CIN, oswa lisans kondwi &mdash; kl&egrave; ak konpl&egrave;.</p>
                </td>
              </tr>
              <tr>
                <td style="vertical-align:top;width:36px;padding-bottom:18px;">
                  <div style="width:32px;height:32px;border-radius:50%;background:#FF7A00;font-size:14px;font-weight:900;color:#ffffff;text-align:center;line-height:32px;">2</div>
                </td>
                <td style="vertical-align:top;padding-left:12px;padding-bottom:18px;">
                  <p style="margin:0;font-size:14px;font-weight:700;color:#1a1a1a;line-height:1.5;">Selfie ak ID ou</p>
                  <p style="margin:4px 0 0;font-size:12px;color:#888888;line-height:1.5;">Yon foto ou kenbe ID ou akoste figi ou.</p>
                </td>
              </tr>
              <tr>
                <td style="vertical-align:top;width:36px;">
                  <div style="width:32px;height:32px;border-radius:50%;background:#FF7A00;font-size:14px;font-weight:900;color:#ffffff;text-align:center;line-height:32px;">3</div>
                </td>
                <td style="vertical-align:top;padding-left:12px;">
                  <p style="margin:0;font-size:14px;font-weight:700;color:#1a1a1a;line-height:1.5;">Peye fr&egrave; verifikasyon ($25)</p>
                  <p style="margin:4px 0 0;font-size:12px;color:#888888;line-height:1.5;">Yon s&egrave;l fwa pou tout lavi kont ou. Gratis pou kreyasyon kat VISA apre sa.</p>
                </td>
              </tr>
            </table>

            <!-- CTA -->
            <div style="text-align:center;margin-bottom:24px;"><a href="${this.frontendUrl}/kyc" style="display:inline-block;background-color:#FF7A00;color:#ffffff;padding:14px 28px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:16px;font-family:Arial,sans-serif;">F&egrave; KYC mwen kounye a &rarr;</a></div>

            <!-- Closing italic line -->
            <div style="border-left:3px solid #FF7A00;padding:14px 18px;background:#fff8f0;border-radius:0 6px 6px 0;">
              <p style="margin:0;font-size:13px;font-style:italic;color:#7c4700;line-height:1.7;">&ldquo;Plis pase ${verifiedCount} moun deja verifye kont yo &mdash; pa rete d&egrave;y&egrave;. Kont ou deja la, jis fini etap la.&rdquo;</p>
            </div>

          </td>
        </tr>

        <!-- FOOTER -->
        <tr>
          <td style="border-top:0.5px solid #eeeeee;padding:20px 40px;background:#f9f9f9;">
            <p style="margin:0 0 6px;font-size:11px;color:#999999;text-align:center;line-height:1.6;">Pa janm pataje PIN ou ak p&egrave;s&ograve;n &mdash; menm ekip OZAMAPAY pa ka mande l.</p>
            <p style="margin:0;font-size:11px;color:#bbbbbb;text-align:center;">OZAMAPAY &middot; Jakmel, Ayiti &middot; <a href="${this.frontendUrl}" style="color:#FF7A00;text-decoration:none;">ozamapay.com</a></p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
    await this.send(email, 'Ou prèske rive — fini KYC ou nan OZAMAPAY', html);
  }

  async sendAdminInvitation(email: string, role: string, invitationLink: string): Promise<void> {
    const roleLabel: Record<string, string> = {
      ADMIN: 'Administrateur',
      SUPPORT: 'Agent Support',
      SUPER_ADMIN: 'Super Administrateur',
    };
    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invitation OZAMAPAY</title></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:560px;background:#ffffff;border-radius:4px;overflow:hidden;">
        <tr>
          <td style="background:#0F121E;padding:28px 40px;">
            <span style="display:inline-block;padding:4px 12px;background:#FF7A00;border-radius:20px;font-size:10px;font-weight:700;letter-spacing:1.5px;color:#ffffff;text-transform:uppercase;margin-bottom:14px;">OZAMAPAY</span>
            <p style="margin:0;font-size:24px;font-weight:800;color:#ffffff;line-height:1.3;">Vous êtes invité(e) à rejoindre l'équipe</p>
            <p style="margin:10px 0 0;font-size:13px;color:rgba(255,255,255,0.6);">Poste : <strong style="color:#FF7A00;">${roleLabel[role] || role}</strong></p>
          </td>
        </tr>
        <tr>
          <td style="padding:36px 40px 32px;">
            <p style="margin:0 0 16px;font-size:14px;color:#444444;line-height:1.7;">Bonjour,</p>
            <p style="margin:0 0 20px;font-size:14px;color:#444444;line-height:1.7;">Le CEO d'OZAMAPAY vous invite à créer votre compte employé sur la plateforme. Cliquez sur le bouton ci-dessous pour configurer votre accès.</p>
            <div style="background:#f9f9f9;border-left:3px solid #FF7A00;border-radius:0 6px 6px 0;padding:16px 18px;margin:0 0 24px;">
              <p style="margin:0;font-size:12px;color:#888888;">Poste assigné</p>
              <p style="margin:4px 0 0;font-size:16px;font-weight:700;color:#0F121E;">${roleLabel[role] || role}</p>
            </div>
            <p style="margin:0 0 12px;font-size:13px;color:#666666;line-height:1.6;">Pour finaliser votre inscription, vous aurez besoin :</p>
            <ul style="margin:0 0 24px;padding-left:20px;font-size:13px;color:#666666;line-height:2;">
              <li>De vos informations personnelles (prénom, nom, téléphone)</li>
              <li>De choisir un mot de passe sécurisé</li>
              <li>Du code journalier fourni par votre supérieur</li>
            </ul>
            <div style="text-align:center;"><a href="${invitationLink}" style="display:inline-block;background-color:#FF7A00;color:#ffffff;padding:14px 28px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:16px;font-family:Arial,sans-serif;">Créer mon compte employé &rarr;</a></div>
            <p style="margin:20px 0 0;font-size:11px;color:#aaaaaa;text-align:center;">Ce lien expire dans 7 jours. Ne le partagez avec personne.</p>
          </td>
        </tr>
        <tr>
          <td style="border-top:0.5px solid #eeeeee;padding:20px 40px;background:#f9f9f9;">
            <p style="margin:0;font-size:11px;color:#bbbbbb;text-align:center;">OZAMAPAY &middot; Jakmel, Ayiti &middot; <a href="${this.frontendUrl}" style="color:#FF7A00;text-decoration:none;">ozamapay.com</a></p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
    await this.send(email, 'Invitation à rejoindre l\'équipe OZAMAPAY', html);
  }

  async sendDailyCode(email: string, code: string, date: string, expiresAt?: Date): Promise<void> {
    const expiryStr = expiresAt
      ? expiresAt.toLocaleString('fr-FR', {
          timeZone: 'America/Port-au-Prince',
          day: '2-digit', month: 'long', year: 'numeric',
          hour: '2-digit', minute: '2-digit',
        })
      : 'dans 24 heures';

    const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Code journalier OZAMAPAY</title></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:480px;background:#ffffff;border-radius:4px;overflow:hidden;">
        <tr>
          <td style="background:#0F121E;padding:24px 40px;">
            <span style="display:inline-block;padding:4px 12px;background:#FF7A00;border-radius:20px;font-size:10px;font-weight:700;letter-spacing:1.5px;color:#ffffff;text-transform:uppercase;margin-bottom:12px;">OZAMAPAY</span>
            <p style="margin:0;font-size:20px;font-weight:800;color:#ffffff;">Code d'accès journalier</p>
            <p style="margin:8px 0 0;font-size:12px;color:rgba(255,255,255,0.5);">${date}</p>
          </td>
        </tr>
        <tr>
          <td style="padding:40px;">
            <p style="margin:0 0 24px;font-size:14px;color:#444444;line-height:1.7;">Voici le code journalier à partager avec l'équipe sur WhatsApp. Il est valable <strong>24 heures</strong>.</p>

            <div style="background:#0F121E;border:2px solid #FF7A00;border-radius:10px;padding:32px;text-align:center;margin:0 0 20px;">
              <p style="margin:0 0 14px;font-size:11px;font-weight:700;letter-spacing:3px;color:#FF7A00;text-transform:uppercase;">Code du jour</p>
              <p style="margin:0;font-size:52px;font-weight:900;color:#FF7A00;letter-spacing:14px;font-family:monospace;">${code}</p>
            </div>

            <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
              <tr>
                <td style="background:#f4f4f4;border-radius:8px;padding:12px 16px;">
                  <p style="margin:0;font-size:11px;color:#888888;text-transform:uppercase;letter-spacing:1px;font-weight:700;">Expiration</p>
                  <p style="margin:4px 0 0;font-size:13px;color:#222222;font-weight:700;">${expiryStr} (heure Haïti)</p>
                </td>
              </tr>
            </table>

            <div style="border-left:3px solid #FF7A00;padding:14px 16px;background:#fff8f0;border-radius:0 6px 6px 0;">
              <p style="margin:0;font-size:12px;color:#7c4700;line-height:1.6;">
                ⚠️&nbsp; Partagez ce code <strong>uniquement sur le groupe WhatsApp de l'équipe</strong>.<br>
                Ne l'envoyez jamais par email ou SMS individuel.
              </p>
            </div>
          </td>
        </tr>
        <tr>
          <td style="border-top:0.5px solid #eeeeee;padding:16px 40px;background:#f9f9f9;">
            <p style="margin:0;font-size:11px;color:#bbbbbb;text-align:center;">OZAMAPAY &middot; Jakmel, Ayiti &middot; <a href="${this.frontendUrl}" style="color:#FF7A00;text-decoration:none;">ozamapay.com</a></p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
    await this.send(email, `Code journalier OZAMAPAY — ${date}`, html);
  }

  // Plan endpoints-app, lo L2 — `code` an klè a pase sèlman nan html la,
  // JAMÈ nan `subject` (sa a ta parèt nan lis email/notifikasyon aparèy la)
  // ni nan okenn log — wè OtpService.
  async sendOtpCode(
    email: string,
    name: string,
    code: string,
    purpose: 'REGISTER' | 'NEW_DEVICE' | 'RESET' | 'DELETE_ACCOUNT' | 'CHANGE_PHONE' | 'RESET_PIN',
  ): Promise<void> {
    const titles: Record<string, { ht: string; fr: string }> = {
      REGISTER: { ht: 'Konfime kont ou', fr: 'Confirmez votre compte' },
      NEW_DEVICE: { ht: 'Nouvo aparèy ap konekte', fr: 'Nouvel appareil détecté' },
      RESET: { ht: 'Reyajiste modpas ou', fr: 'Réinitialisation de mot de passe' },
      DELETE_ACCOUNT: { ht: 'Konfime sipresyon kont ou', fr: 'Confirmez la suppression de votre compte' },
      CHANGE_PHONE: { ht: 'Konfime chanjman telefòn', fr: 'Confirmez le changement de téléphone' },
      RESET_PIN: { ht: 'Reyajiste kòd PIN ou', fr: 'Réinitialisation de votre code PIN' },
    };
    const { ht, fr } = titles[purpose] ?? titles.REGISTER;

    const html = this.wrap(
      'Kòd OTP OZAMAPAY',
      ht,
      `${this.p(`Bonjou ${name},`)}
       ${this.p(`Men kòd verifikasyon ou (valab 10 minit) :<br><span style="font-size:11px;color:#999;">${fr} — voici votre code de vérification (valable 10 minutes) :</span>`)}
       <div style="background:#0F121E;border:2px solid #FF7A00;border-radius:10px;padding:28px;text-align:center;margin:0 0 20px;">
         <p style="margin:0;font-size:44px;font-weight:900;color:#FF7A00;letter-spacing:12px;font-family:monospace;">${code}</p>
       </div>
       ${this.accentLine(
         '⚠️ OZAMAPAY pa p janm mande w kòd sa a — pa pataje l ak pèsòn, menm si moun nan di l se ekip OZAMAPAY.<br>' +
         '<span style="font-size:11px;color:#9c6a2e;">OZAMAPAY ne vous demandera jamais ce code — ne le partagez avec personne, même si la personne prétend faire partie de l\'équipe OZAMAPAY.</span>',
       )}
       ${this.p('Si se pa ou ki mande sa, inyore email sa a.<br><span style="font-size:11px;color:#999;">Si vous n\'êtes pas à l\'origine de cette demande, ignorez cet email.</span>')}`,
    );

    const subject = 'Kòd OTP OZAMAPAY';

    // OTP_EMAIL_PROVIDER absan oswa != "hostinger" → chemen Brevo egzat
    // jan li te ye a (send() avale erè, menm konpòtman ak jodi a — pa gen
    // chanjman si flag la pa aktive eksplisitman).
    if (this.otpEmailProvider() === 'hostinger') {
      await this.sendOtpWithFallback(email, subject, html);
      return;
    }
    await this.send(email, subject, html);
  }

  // Sekirite lo 3B (5 déc 2026) — alèt apre CHAK chanjman PIN (chanjman
  // nòmal /user/change-pin oswa "PIN oublié"). Okenn non founisè nan tèks la.
  async sendPinChangedAlert(email: string, name: string, when: Date): Promise<void> {
    const whenStr = when.toLocaleString('fr-FR', {
      timeZone: 'America/Port-au-Prince',
      day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
    const html = this.wrap(
      'Kòd PIN ou a chanje',
      'Kòd PIN ou a chanje',
      `${this.p(`Bonjou ${name},`)}
       ${this.p(
         'Kòd PIN ou a chanje sou kont OZAMAPAY ou.<br>' +
         '<span style="font-size:11px;color:#999;">Le code PIN de votre compte OZAMAPAY a été modifié.</span>',
       )}
       ${this.table(this.infoRow('Dat / Date', whenStr))}
       ${this.accentLine(
         'Si se pa ou, kontakte nou sou WhatsApp +509 3191 9991.<br>' +
         '<span style="font-size:11px;color:#9c6a2e;">Si ce n\'était pas vous, contactez-nous sur WhatsApp au +509 3191 9991.</span>',
       )}`,
      '#c62828',
    );
    await this.send(email, 'OZAMAPAY — Kòd PIN ou a chanje', html);
  }

  // Plan endpoints-app, lo L2 — déclenché par POST /auth/device/not-me.
  async sendNewDeviceAlert(
    email: string,
    name: string,
    deviceName: string | null,
    ipAddress: string | null,
    when: Date,
  ): Promise<void> {
    const whenStr = when.toLocaleString('fr-FR', {
      timeZone: 'America/Port-au-Prince',
      day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
    const html = this.wrap(
      'Tantativ konyeksyon bloke',
      'Nou bloke yon tantativ konyeksyon',
      `${this.p(`Bonjou ${name},`)}
       ${this.p(
         `Yon moun te eseye konekte sou kont ou soti nan yon aparèy nou pa rekonèt, epi ou te di "se pa mwen". Nou bloke tantativ sa a.<br>` +
         `<span style="font-size:11px;color:#999;">Une tentative de connexion depuis un appareil inconnu a été bloquée après que vous ayez indiqué "ce n'est pas moi".</span>`,
       )}
       ${this.table(
         this.infoRow('Aparèy / Appareil', deviceName || 'Enkoni / Inconnu') +
         this.infoRow('Adrès IP', ipAddress || 'Enkoni / Inconnue') +
         this.infoRow('Dat / Date', whenStr),
       )}
       ${this.accentLine(
         'Si se pa ou ki te fè tantativ sa a, chanje modpas ou kounye a.<br>' +
         '<span style="font-size:11px;color:#9c6a2e;">Si ce n\'était pas vous, changez votre mot de passe immédiatement.</span>',
       )}`,
      '#c62828',
    );
    await this.send(email, 'OZAMAPAY — Tantativ konyeksyon bloke', html);
  }

  // Plan endpoints-app, lo L4 — "yon moyen d'annuler" = rekonekte anvan
  // dat la, pa gen lyen separe (menm mekanis ak AuthService.login()).
  async sendAccountDeletionRequested(email: string, name: string, scheduledFor: Date): Promise<void> {
    const scheduledStr = scheduledFor.toLocaleString('fr-FR', {
      timeZone: 'America/Port-au-Prince',
      day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
    const html = this.wrap(
      'Sipresyon kont OZAMAPAY',
      'Sipresyon kont pwograme',
      `${this.p(`Bonjou ${name},`)}
       ${this.p(
         `Nou resevwa demand ou pou sipresyon kont ou. Kont ou ap dezaktive definitivman si ou pa fè anyen.<br>` +
         `<span style="font-size:11px;color:#999;">Nous avons reçu votre demande de suppression de compte. Votre compte sera désactivé définitivement si vous ne faites rien.</span>`,
       )}
       ${this.table(this.infoRow('Dat/Date', scheduledStr))}
       ${this.accentLine(
         'Pou ANILE : tou senpleman rekonekte sou kont ou anvan dat sa a — sa ap anile demand lan otomatikman.<br>' +
         '<span style="font-size:11px;color:#9c6a2e;">Pour ANNULER : reconnectez-vous simplement à votre compte avant cette date — cela annulera automatiquement la demande.</span>',
       )}
       ${this.p('Si se pa ou ki fè demand sa a, rekonekte kounye a pou anile l, oswa kontakte sipò.<br><span style="font-size:11px;color:#999;">Si ce n\'est pas vous, reconnectez-vous maintenant pour annuler, ou contactez le support.</span>')}`,
    );
    await this.send(email, 'OZAMAPAY — Sipresyon kont pwograme', html);
  }

  async sendPromoMondialeEmail(email: string, name: string): Promise<void> {
    const html = `<!DOCTYPE html>
<html lang="ht">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OZAMAPAY x Mondial 2026</title></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:560px;background:#ffffff;border-radius:4px;overflow:hidden;">

        <!-- HEADER -->
        <tr>
          <td style="background:#0F121E;padding:28px 40px;text-align:center;">
            <span style="display:inline-block;padding:5px 14px;background:#FF7A00;border-radius:20px;font-size:10px;font-weight:700;letter-spacing:2px;color:#ffffff;text-transform:uppercase;margin-bottom:18px;">OZAMAPAY x MONDIAL 2026</span>
            <p style="margin:0;font-size:64px;font-weight:900;color:#FF7A00;line-height:1;letter-spacing:-1px;">5 000 HTG</p>
            <p style="margin:14px 0 0;font-size:13px;color:rgba(255,255,255,0.65);line-height:1.6;max-width:380px;margin-left:auto;margin-right:auto;">depoze sou kont OZAMAPAY ou, se s&ograve;m sa w gen chans resevwa d&egrave;men pandan match Ayiti a</p>
          </td>
        </tr>

        <!-- BODY -->
        <tr>
          <td style="padding:36px 40px 32px;">

            <p style="margin:0 0 18px;font-size:14px;color:#444444;line-height:1.7;">Bonjou ${name},</p>

            <p style="margin:0 0 14px;font-size:14px;color:#444444;line-height:1.7;">Ayiti retounen sou s&egrave;n mondyal foutbòl la pou premye fwa nan <strong>52 ans</strong>. Se yon moman istorik pou tout Ayisyen toupatou.</p>
            <p style="margin:0 0 24px;font-size:14px;color:#444444;line-height:1.7;">OZAMAPAY selebre avèk ou — nou tire yon <strong>5 000 HTG</strong> pou yon kliyan ki satisfè kondisyon yo dèmen pandan match la.</p>

            <!-- Match box -->
            <div style="background:#0F121E;border:2px solid #FF7A00;border-radius:10px;padding:24px;text-align:center;margin:0 0 28px;">
              <p style="margin:0 0 8px;font-size:10px;font-weight:700;letter-spacing:2.5px;color:#FF7A00;text-transform:uppercase;">FIFA WORLD CUP 2026 &mdash; GWOUP C</p>
              <p style="margin:0 0 8px;font-size:22px;font-weight:900;color:#ffffff;line-height:1.2;">&#127469;&#127481; Ha&iuml;ti vs Br&eacute;sil &#127463;&#127479;</p>
              <p style="margin:0;font-size:13px;color:rgba(255,255,255,0.65);letter-spacing:0.5px;">Vandredi 13 Jen 2026 &mdash; 3:00 PM</p>
            </div>

            <!-- 3 steps -->
            <p style="margin:0 0 16px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;color:#888888;">Kijan pou w patisipe</p>

            <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 28px;">
              <tr>
                <td style="vertical-align:top;width:36px;padding-bottom:18px;">
                  <div style="width:32px;height:32px;border-radius:50%;background:#FF7A00;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:900;color:#ffffff;text-align:center;line-height:32px;">1</div>
                </td>
                <td style="vertical-align:top;padding-left:12px;padding-bottom:18px;">
                  <p style="margin:0;font-size:14px;font-weight:700;color:#1a1a1a;line-height:1.5;">Pase KYC ou ($25)</p>
                  <p style="margin:4px 0 0;font-size:12px;color:#888888;line-height:1.5;">Si ou pa fè li toujou, pase l nan dashboard ou imedyatman.</p>
                </td>
              </tr>
              <tr>
                <td style="vertical-align:top;width:36px;padding-bottom:18px;">
                  <div style="width:32px;height:32px;border-radius:50%;background:#FF7A00;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:900;color:#ffffff;text-align:center;line-height:32px;">2</div>
                </td>
                <td style="vertical-align:top;padding-left:12px;padding-bottom:18px;">
                  <p style="margin:0;font-size:14px;font-weight:700;color:#1a1a1a;line-height:1.5;">Pataje lyen referans ou bay 10 zanmi oswa plis</p>
                  <p style="margin:4px 0 0;font-size:12px;color:#888888;line-height:1.5;">Via WhatsApp, Facebook, oswa nenpòt rezo sosyal.</p>
                </td>
              </tr>
              <tr>
                <td style="vertical-align:top;width:36px;">
                  <div style="width:32px;height:32px;border-radius:50%;background:#FF7A00;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:900;color:#ffffff;text-align:center;line-height:32px;">3</div>
                </td>
                <td style="vertical-align:top;padding-left:12px;">
                  <p style="margin:0;font-size:14px;font-weight:700;color:#1a1a1a;line-height:1.5;">Tann tiraj la apre match la</p>
                  <p style="margin:4px 0 0;font-size:12px;color:#888888;line-height:1.5;">Yon gayan ch&egrave;t ap tire pami tout kont ki satisfè kondisyon yo.</p>
                </td>
              </tr>
            </table>

            <!-- CTA -->
            <a href="${this.frontendUrl}/dashboard" style="display:block;padding:16px;background:#FF7A00;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px;text-align:center;margin-bottom:24px;">Jwenn lyen referans mwen &rarr;</a>

            <!-- Quote -->
            <div style="border-left:3px solid #FF7A00;padding:14px 18px;background:#fff8f0;border-radius:0 6px 6px 0;margin:0 0 24px;">
              <p style="margin:0;font-size:13px;font-style:italic;color:#7c4700;line-height:1.7;">&ldquo;Menm jan Ayiti reprezante nou sou s&egrave;n mondyal foutbòl la &mdash; OZAMAPAY reprezante nou sou s&egrave;n finansye ent&egrave;nasyonal la.&rdquo;</p>
            </div>

            <!-- Conditions -->
            <p style="margin:0;font-size:11px;color:#aaaaaa;line-height:1.7;">Tiraj la f&egrave;t apre match la. Kondisyon: KYC apwouve + 10 zanmi enskrip via lyen ou. 1 chans pa kont.</p>

          </td>
        </tr>

        <!-- FOOTER -->
        <tr>
          <td style="border-top:0.5px solid #eeeeee;padding:20px 40px;background:#f9f9f9;">
            <p style="margin:0;font-size:11px;color:#bbbbbb;text-align:center;">OZAMAPAY &middot; Jacmel, Ha&iuml;ti &middot; <a href="${this.frontendUrl}" style="color:#FF7A00;text-decoration:none;">ozamapay.com</a></p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
    await this.send(email, '🏆 OZAMAPAY x Mondial 2026 — 5 000 HTG pou tèt ou dèmen!', html);
  }

  async sendBusinessApproved(email: string, name: string, businessName: string): Promise<void> {
    const html = this.wrap(
      `Biznis ${businessName} apwouve — OZAMAPAY Business`,
      'Biznis Ou Apwouve! 🎉',
      this.p(`Bonjou ${name},`) +
      this.badge('KONFIME') + '<br/>' +
      this.p(`Nou kontan enfòme ou ke <strong>${businessName}</strong> apwouve sou OZAMAPAY Business.`) +
      this.p('Ou ka kounye a kòmanse resevwa peman, jere ekip ou, ak fè retrè sou Dashboard Biznis ou.') +
      this.accentLine('Pou aktive peman, ale sou /business-dashboard epi konfigire profil biznis ou.') +
      this.btn('Ale sou Dashboard Biznis →', `${this.frontendUrl}/business-dashboard`),
      '#22C55E',
    );
    await this.send(email, `Biznis ${businessName} apwouve — OZAMAPAY Business`, html);
  }

  async sendBusinessRejected(email: string, name: string, businessName: string, reason?: string): Promise<void> {
    const html = this.wrap(
      `Demande biznis ${businessName} — OZAMAPAY Business`,
      'Demande Biznis Ou Refize',
      this.p(`Bonjou ${name},`) +
      this.badge('REJTE') + '<br/>' +
      this.p(`Malerezman, demande pou <strong>${businessName}</strong> pa kapab apwouve pou kounye a.`) +
      (reason ? this.accentLine(`Rezon: ${reason}`) : '') +
      this.p('Si ou gen kesyon oswa ou vle aplike ankò apre kèk tan, kontakte nou.') +
      this.btn('Kontakte Sipò →', `mailto:contact@ozamapay.com`),
      '#DC2626',
    );
    await this.send(email, `Demande biznis ${businessName} refize — OZAMAPAY Business`, html);
  }

  async sendBusinessTierChanged(
    email: string,
    name: string,
    businessName: string,
    previousTier: string,
    newTier: string,
  ): Promise<void> {
    const TIER_FEE: Record<string, string> = { STARTER: '2.5%', PRO: '2.0%', ENTERPRISE: '1.5%' };
    const isUpgrade = ['STARTER', 'PRO', 'ENTERPRISE'].indexOf(newTier) > ['STARTER', 'PRO', 'ENTERPRISE'].indexOf(previousTier);

    const html = this.wrap(
      `Plan biznis ${businessName} chanje — OZAMAPAY Business`,
      isUpgrade ? 'Plan Biznis Ou Amelyore! 🎉' : 'Plan Biznis Ou Chanje',
      this.p(`Bonjou ${name},`) +
      this.badge('KONFIME') + '<br/>' +
      this.p(`Plan biznis <strong>${businessName}</strong> ou a chanje.`) +
      this.table(
        this.infoRow('Ansyen plan', previousTier) +
        this.infoRow('Nouvo plan', newTier) +
        this.infoRow('Nouvo frè tranzaksyon', TIER_FEE[newTier] ?? '—'),
      ) +
      (newTier !== 'STARTER'
        ? this.accentLine('Ou kounye a gen aksè nan API Devlopè — jenere yon API Key nan Dashboard Biznis ou.')
        : ''),
      '#22C55E',
    );
    await this.send(email, `Plan biznis ${businessName} chanje — OZAMAPAY Business`, html);
  }

  async sendBusinessWithdrawalApproved(
    email: string,
    name: string,
    businessName: string,
    netAmount: number,
    method: string,
  ): Promise<void> {
    const html = this.wrap(
      `Retrè ${businessName} konplete — OZAMAPAY Business`,
      'Retrè Konplete ✅',
      this.p(`Bonjou ${name},`) +
      this.badge('KONFIME') + '<br/>' +
      this.p(`Retrè biznis <strong>${businessName}</strong> ou a fin trete.`) +
      this.table(
        this.infoRow('Biznis', businessName) +
        this.infoRow('Metòd', method) +
        this.infoRow('Montan voye', `${netAmount.toLocaleString('fr-FR')} HTG`),
      ) +
      this.accentLine(`Lajan an ta dwe rive sou kont ${method} ou talè.`),
      '#22C55E',
    );
    await this.send(email, `Retrè ${businessName} konplete — OZAMAPAY Business`, html);
  }

  async sendBusinessWithdrawalRejected(
    email: string,
    name: string,
    businessName: string,
    amount: number,
    reason?: string,
  ): Promise<void> {
    const html = this.wrap(
      `Retrè ${businessName} rejte — OZAMAPAY Business`,
      'Retrè Rejte',
      this.p(`Bonjou ${name},`) +
      this.badge('REJTE') + '<br/>' +
      this.p(`Demand retrè ${amount.toLocaleString('fr-FR')} HTG pou <strong>${businessName}</strong> pa kapab trete.`) +
      (reason ? this.accentLine(`Rezon: ${reason}`) : '') +
      this.p('Lajan an retounen sou wallet biznis ou — ou ka eseye ankò oswa chwazi yon lòt metòd.') +
      this.btn('Kontakte Sipò →', `mailto:contact@ozamapay.com`),
      '#DC2626',
    );
    await this.send(email, `Retrè ${businessName} rejte — OZAMAPAY Business`, html);
  }

  async sendBusinessMemberInvitation(
    email: string,
    inviteeName: string,
    businessName: string,
    role: string,
    dashboardUrl: string,
  ): Promise<void> {
    const html = this.wrap(
      `Envitasyon pou rejwenn ${businessName} — OZAMAPAY Business`,
      'Envitasyon Biznis',
      this.p(`Bonjou ${inviteeName},`) +
      this.p(`Ou envite pou rejwenn <strong>${businessName}</strong> sou OZAMAPAY Business an tan ke <strong>${role}</strong>.`) +
      this.accentLine('Konekte nan kont OZAMAPAY ou pou aksepte envitasyon sa.') +
      this.btn('Aksepte Envitasyon →', dashboardUrl),
      '#FF6B00',
    );
    await this.send(email, `Envitasyon pou rejwenn ${businessName} — OZAMAPAY Business`, html);
  }

  async sendPasswordReset(email: string, name: string, resetUrl: string): Promise<void> {
    const html = this.wrap(
      'Demann reset modpas — OZAMAPAY',
      'Sekirite Kont Ou',
      this.p(`Bonjou ${name},`) +
      this.p('Nou resevwa yon demann pou chanje modpas kont ou.') +
      this.p('Klike sou bouton anba a pou kreye yon nouvo modpas. Lyen sa valid pou 1 èdtan sèlman.') +
      this.p('Si se pa ou ki fè demann sa, kontakte nou imedyatman sou WhatsApp oswa pa email. Kont ou toujou sekirize — pa gen chanjman fèt toujou.') +
      this.accentLine('Pou sekirite ou, pa janm pataje lyen sa ak pèsòn.') +
      this.btn('Chanje Modpas Ou →', resetUrl),
      '#1565C0',
    );
    await this.send(email, 'Demann reset modpas — OZAMAPAY', html);
  }

  // Plan endpoints-app, lo L6 — deklanche apre POST /auth/otp/verify
  // purpose=change_phone konfime avèk siksè. Pa gen non founisè okenn kote.
  async sendPhoneChangedAlert(email: string, name: string, newPhone: string): Promise<void> {
    const html = this.wrap(
      'Telefòn ou chanje — OZAMAPAY',
      'Sekirite Kont Ou',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${name},`) +
      this.p(
        `Nimewo telefòn kont OZAMAPAY ou a fèk chanje pou ${newPhone}.<br>` +
        `<span style="font-size:11px;color:#999;">Le numéro de téléphone de votre compte OZAMAPAY a été modifié.</span>`,
      ) +
      this.accentLine(
        'Si se pa ou ki fè chanjman sa a, kontakte nou imedyatman sou WhatsApp oswa pa email — sekirite kont ou enpòtan pou nou.<br>' +
        '<span style="font-size:11px;color:#9c6a2e;">Si ce n\'était pas vous, contactez-nous immédiatement — la sécurité de votre compte est importante pour nous.</span>',
      ) +
      this.btn('Ale nan Kont Ou →', `${this.frontendUrl}/dashboard`),
      '#1565C0',
    );
    await this.send(email, 'Telefòn ou chanje — OZAMAPAY', html);
  }

  async sendPasswordChanged(email: string, name: string): Promise<void> {
    const html = this.wrap(
      'Modpas ou chanje — OZAMAPAY',
      'Sekirite Kont Ou',
      this.badge('KONFIME') +
      `<div style="height:16px;"></div>` +
      this.p(`Bonjou ${name},`) +
      this.p('Modpas kont OZAMAPAY ou a fèk chanje avèk siksè.') +
      this.accentLine('Si se pa ou ki fè chanjman sa a, kontakte nou imedyatman sou WhatsApp oswa pa email — sekirite kont ou enpòtan pou nou.') +
      this.btn('Konekte Kounye a →', `${this.frontendUrl}/login`),
      '#1565C0',
    );
    await this.send(email, 'Modpas ou chanje — OZAMAPAY', html);
  }

  // ── Team Hub ──────────────────────────────────────────────────────────────

  async sendTeamInvitation(email: string, role: string, joinLink: string): Promise<void> {
    const roleLabel: Record<string, string> = {
      SUPER_ADMIN: 'Super Administrateur',
      COO: 'Chief Operating Officer',
      AGENT_MANAGER: 'Gestionnaire des Agents',
      GRAPHISTE: 'Graphiste',
      SUPPORT: 'Support',
      CAMERAMAN: 'Caméraman',
      MODEL: 'Modèle',
    };
    const html = this.wrap(
      `Invitation à rejoindre l'équipe OZAMAPAY`,
      'Invitation Team Hub',
      this.p('Bonjour,') +
      this.p(`Vous êtes invité(e) à rejoindre l'équipe OZAMAPAY sur Team Hub.`) +
      this.table(this.infoRow('Poste', roleLabel[role] ?? role)) +
      this.p('Connectez-vous (ou créez votre compte OZAMAPAY) puis cliquez sur le bouton ci-dessous pour finaliser votre accès.') +
      this.btn('Rejoindre l\'équipe →', joinLink) +
      this.accentLine('Ce lien expire dans 48 heures. Ne le partagez avec personne.'),
    );
    await this.send(email, `Invitation à rejoindre l'équipe OZAMAPAY`, html);
  }

  async sendTeamTaskAssigned(
    email: string,
    name: string,
    title: string,
    description: string,
    priority: string,
    deadline?: Date | null,
  ): Promise<void> {
    const deadlineStr = deadline
      ? new Date(deadline).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })
      : 'Pa gen dat limit';
    const html = this.wrap(
      `Nouvelle tâche assignée: ${title}`,
      'Nouvelle Tâche',
      this.p(`Bonjour ${name},`) +
      this.p(`Une nouvelle tâche vous a été assignée.`) +
      this.table(
        this.infoRow('Titre', title) +
        this.infoRow('Priorité', priority) +
        this.infoRow('Échéance', deadlineStr),
      ) +
      (description ? this.p(description) : '') +
      this.btn('Voir mes tâches →', `${this.frontendUrl}/team/tasks`),
      '#FF7A00',
    );
    await this.send(email, `Nouvelle tâche assignée: ${title}`, html);
  }

  async sendTeamReportReviewed(
    email: string,
    name: string,
    title: string,
    status: string,
    reviewNote?: string,
  ): Promise<void> {
    const isApproved = status === 'APPROVED';
    const isRejected = status === 'REJECTED';
    const html = this.wrap(
      `Votre rapport a été ${isApproved ? 'approuvé' : isRejected ? 'rejeté' : 'révisé'}`,
      'Rapport Révisé',
      this.p(`Bonjour ${name},`) +
      (isApproved ? this.badge('KONFIME') : isRejected ? this.badge('REJTE') : '') +
      `<div style="height:16px;"></div>` +
      this.table(
        this.infoRow('Rapport', title) +
        this.infoRow('Statut', status),
      ) +
      (reviewNote ? this.accentLine(`Note: ${reviewNote}`) : '') +
      this.btn('Voir mes rapports →', `${this.frontendUrl}/team/reports`),
      isApproved ? '#22C55E' : isRejected ? '#DC2626' : '#1565C0',
    );
    await this.send(email, `Votre rapport a été ${isApproved ? 'approuvé' : isRejected ? 'rejeté' : 'révisé'}`, html);
  }

  async sendTeamMeetingReminder(
    email: string,
    name: string,
    meetingTitle: string,
    startAt: Date,
    meetingUrl: string,
  ): Promise<void> {
    const timeStr = new Date(startAt).toLocaleTimeString('fr-FR', {
      timeZone: 'America/Port-au-Prince',
      hour: '2-digit',
      minute: '2-digit',
    });
    const html = this.wrap(
      `Réunion dans 30 minutes: ${meetingTitle}`,
      'Réunion Imminente',
      this.p(`Bonjour ${name},`) +
      this.p(`Votre réunion commence dans 30 minutes.`) +
      this.table(
        this.infoRow('Réunion', meetingTitle) +
        this.infoRow('Heure', `${timeStr} (heure Haïti)`),
      ) +
      this.btn('Rejoindre maintenant →', meetingUrl),
      '#1565C0',
    );
    await this.send(email, `Réunion dans 30 minutes: ${meetingTitle}`, html);
  }
}

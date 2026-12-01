/**
 * _send-campagne.ts — Envoi de campagnes email depuis un CSV (EMAIL,PRENOM,NOM).
 * Repris de kyc-marketing-10k-campaign.ts : même garde-fou test/full, même
 * client Brevo transactionnel, même gestion d'erreurs.
 *
 * ┌───────────────────────────────────────────────────────────────────────┐
 * │ SÉCURITÉ — SANS l'argument "full", le script N'ENVOIE QU'À l'adresse de │
 * │ test (TEST_EMAIL), JAMAIS à un email du CSV. AVEC "full" : plafond dur  │
 * │ de 200 lignes, refus au-delà.                                          │
 * └───────────────────────────────────────────────────────────────────────┘
 *
 * Usage (depuis /backend) :
 *   # TEST (défaut — n'envoie qu'à TEST_EMAIL) :
 *   npx ts-node --transpile-only --compiler-options '{"module":"CommonJS","moduleResolution":"node","resolvePackageJsonExports":false}' \
 *     scripts/campagnes/_send-campagne.ts campagne-1 ../exports/campagne-1-retraits-en-attente.csv
 *
 *   # ENVOI RÉEL (SEULEMENT après validation explicite) :
 *   npx ts-node ... scripts/campagnes/_send-campagne.ts campagne-1 ../exports/campagne-1-retraits-en-attente.csv full
 */
import * as dotenv from 'dotenv';
dotenv.config();
import * as fs from 'fs';
import * as path from 'path';
import { BrevoClient } from '@getbrevo/brevo';
import { CAMPAIGNS } from './textes';

const brevo = new BrevoClient({ apiKey: process.env.BREVO_API_KEY as string });

const SENDER = { name: 'Ozamapay', email: 'contact@ozamapay.com' };
const TEST_EMAIL = 'greffgraff04@gmail.com';
const HARD_CAP = 200; // plafond dur en mode full
const PAUSE_MS = 200;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function personalize(tpl: string, prenom: string): string {
  const p = (prenom || '').trim() || 'Kliyan';
  return tpl.replace(/\{\{PRENOM\}\}/g, p);
}

// Corps texte brut → HTML lisible (paragraphes sur ligne vide, <br> sinon).
function bodyToHtml(bodyText: string): string {
  const paras = bodyText
    .trim()
    .split(/\n\s*\n/)
    .map((p) => p.split('\n').map((l) => escapeHtml(l)).join('<br>'))
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;color:#333333;line-height:1.7;">${p}</p>`)
    .join('');
  return `<!DOCTYPE html><html lang="ht"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;padding:32px 16px;"><tr><td align="center">
    <table width="100%" style="max-width:520px;background:#ffffff;">
      <tr><td style="padding:0 8px 20px;"><p style="margin:0;font-size:13px;font-weight:900;letter-spacing:2px;color:#FF7A00;text-transform:uppercase;">OZAMAPAY</p></td></tr>
      <tr><td style="padding:0 8px;">${paras}</td></tr>
      <tr><td style="border-top:0.5px solid #eeeeee;padding:20px 8px 0;"><p style="margin:0;font-size:11px;color:#bbbbbb;">OZAMAPAY — Jakmel, Ayiti &nbsp;·&nbsp; <a href="mailto:contact@ozamapay.com" style="color:#FF7A00;text-decoration:none;">contact@ozamapay.com</a></p></td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

// ── Lecture CSV (parser minimal gérant les champs entre guillemets) ─────────
function parseCsv(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (inQuotes) {
      if (c === '"') {
        if (content[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c === '\r') { /* ignore */ }
    else field += c;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length && r.some((x) => x.trim() !== ''));
}

interface Recipient { email: string; prenom: string; nom: string; }

function loadRecipients(csvAbs: string): Recipient[] {
  const rows = parseCsv(fs.readFileSync(csvAbs, 'utf8'));
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim().toUpperCase());
  const iE = header.indexOf('EMAIL');
  const iP = header.indexOf('PRENOM');
  const iN = header.indexOf('NOM');
  if (iE === -1) throw new Error(`Colonne EMAIL introuvable dans l'en-tête: ${header.join(',')}`);
  const seen = new Set<string>();
  const out: Recipient[] = [];
  for (const r of rows.slice(1)) {
    const email = (r[iE] || '').trim();
    if (!EMAIL_RE.test(email)) continue;              // exclut vides/invalides
    const key = email.toLowerCase();
    if (seen.has(key)) continue;                      // exclut doublons
    seen.add(key);
    out.push({ email, prenom: (r[iP] || '').trim(), nom: (r[iN] || '').trim() });
  }
  return out;
}

function resolveCsv(arg: string): string {
  const candidates = [
    path.resolve(process.cwd(), arg),
    path.resolve(__dirname, '../../..', arg), // racine dépôt
    path.resolve(__dirname, '../..', arg),    // backend/
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return candidates[0];
}

async function sendOne(email: string, prenom: string, subjectTpl: string, bodyTpl: string): Promise<void> {
  const subject = personalize(subjectTpl, prenom);
  const body = personalize(bodyTpl, prenom);
  await brevo.transactionalEmails.sendTransacEmail({
    sender: SENDER,
    to: [{ email }],
    subject,
    htmlContent: bodyToHtml(body),
    textContent: body,
  });
}

async function main() {
  const campaignName = process.argv[2];
  const csvArg = process.argv[3];
  const mode = process.argv[4];
  const isFull = mode === 'full';

  if (!campaignName || !CAMPAIGNS[campaignName]) {
    console.error(`Campagne inconnue "${campaignName ?? ''}". Disponibles : ${Object.keys(CAMPAIGNS).join(', ')}`);
    process.exit(1);
  }
  const def = CAMPAIGNS[campaignName];
  const csvAbs = resolveCsv(csvArg || def.defaultCsv);
  if (!fs.existsSync(csvAbs)) {
    console.error(`CSV introuvable : ${csvAbs}`);
    process.exit(1);
  }

  const recipients = loadRecipients(csvAbs);
  const failLog = path.join(path.dirname(csvAbs), `${path.basename(csvAbs, '.csv')}.echecs-${campaignName}.log`);
  const logFailure = (email: string, err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    fs.appendFileSync(failLog, `${new Date().toISOString()}\t${email}\t${msg}\n`, 'utf8');
  };

  console.log(`Campagne       : ${campaignName}`);
  console.log(`CSV            : ${csvAbs}`);
  console.log(`Sujet          : ${def.subject}`);
  console.log(`Destinataires réels dans le CSV (valides, dédupliqués) : ${recipients.length}`);
  console.log('');

  if (!isFull) {
    // ── MODE TEST : UNIQUEMENT l'adresse de test, une seule fois ──────────────
    console.log('=== MODE TEST — envoi UNIQUEMENT à l\'adresse de test, AUCUN email du CSV ===');
    console.log(`Si "full" avait été passé, ${recipients.length} destinataire(s) réel(s) auraient été touché(s).`);
    try {
      await sendOne(TEST_EMAIL, 'Greffin', def.subject, def.body);
      console.log(`✓ Email de test envoyé à ${TEST_EMAIL} (1 seul envoi, prénom de test: "Greffin").`);
    } catch (err) {
      logFailure(TEST_EMAIL, err);
      console.error(`✗ Échec de l'envoi test à ${TEST_EMAIL}:`, err instanceof Error ? err.message : err);
      process.exit(1);
    }
    console.log('AUCUN email envoyé à un client du CSV.');
    return;
  }

  // ── MODE FULL : plafond dur + décompte avant envoi ──────────────────────────
  if (recipients.length > HARD_CAP) {
    console.error(`REFUS : le CSV contient ${recipients.length} destinataires, au-delà du plafond dur de ${HARD_CAP}.`);
    console.error('Aucun email envoyé. Scinde la liste ou relève le plafond en connaissance de cause.');
    process.exit(1);
  }
  console.log(`=== MODE FULL — envoi RÉEL à ${recipients.length} destinataire(s) (plafond ${HARD_CAP}) ===`);
  let sent = 0;
  let failed = 0;
  for (const r of recipients) {
    try {
      await sendOne(r.email, r.prenom, def.subject, def.body);
      sent++;
    } catch (err) {
      failed++;
      logFailure(r.email, err);
      console.error(`✗ ${r.email}:`, err instanceof Error ? err.message : err);
    }
    await sleep(PAUSE_MS);
  }
  console.log('');
  console.log(`Campagne terminée. Envoyés: ${sent} — Échecs: ${failed}${failed ? ` (voir ${failLog})` : ''}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

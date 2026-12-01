/**
 * kyc-email-batch-send.ts
 * Rale User (role=USER) ki pa gen KYC APPROVED, skip 2400, limit 250
 * (menm batch ki te preview nan kyc-email-batch-preview.ts), epi voye
 * imel rapèl KYC bay chak moun nan batch la via Brevo.
 *
 * ALREADY_SENT: imel sa yo te resevwa mesaj la deja nan tantativ anvan yo
 * (batch offset 900 + 1150 + 1400 + 1900 + 2150, limit 250 chak + 29 nan
 * yon premye tantativ entèwonpi) — yo eskli pou evite double voye.
 *
 * Kòmand pou egzekite (nan /backend):
 *   npx ts-node --transpile-only --compiler-options '{"module":"CommonJS","moduleResolution":"node","resolvePackageJsonExports":false}' scripts/kyc-email-batch-send.ts
 */

import { PrismaClient } from '@prisma/client';
import { BrevoClient } from '@getbrevo/brevo';

const prisma = new PrismaClient();
const brevo = new BrevoClient({ apiKey: process.env.BREVO_API_KEY as string });

const OFFSET = 2400;
const LIMIT = 250;
const SENDER = { name: 'OZAMAPAY', email: 'contact@ozamapay.com' };
const SUBJECT = 'Ou preske gen kat VISA entènasyonal ou';
const WHATSAPP_URL = 'https://wa.me/50931919991';

const ALREADY_SENT = new Set([
  'jeanladsonozamapay@gmail.com',
  'www.wistonhector9@gmail.com',
  'dalenskydelice@iclou.com',
  'pierreedmond198@gmail.com',
  'remylaurent583@gmail.com',
  'bobopromo7@gmail.com',
  'evelyneeugene26@gmail.com',
  'christopherpaul738@gmail.com',
  'ljnfrancoi@gmail.com',
  'vensonemile15@gmail.com',
  'richcardlouis983@gmail.com',
  'pierreannlees@gmail.com',
  'dieuryl47@gmail.com',
  'marcbillyaugusme8@gmail.com',
  'dagobertkervens@gmail.com',
  'duranwooddjerey@gmail.com',
  'mawoodinepetithomme@gmail.com',
  'anglaise539@gmail.com',
  'ernsonblaise0@gmail.com',
  'jamesleypetitfrere76@gmail.com',
  'housemondypaul2003@gmail.com',
  'michellechouscaj@gmail.com',
  'alexisevens@gmail.com',
  'maxwilguentz@gmail.com',
  'ricarly2009@gmail.com',
  'maniseeltime20@gmail.com',
  'romalycastille9@gmail.com',
  'wilguentzmaxime51@gmail.com',
  'thekingjoseph22@gmail.com',
]);

function buildHtml(name: string): string {
  const firstName = (name || '').trim().split(' ')[0] || '';
  const greeting = firstName ? `Bonjou ${firstName},` : 'Bonjou,';
  return `<!DOCTYPE html>
<html lang="ht">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${SUBJECT}</title></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:520px;background:#ffffff;">
        <tr>
          <td style="padding:0 8px 24px;">
            <p style="margin:0;font-size:11px;font-weight:700;letter-spacing:2px;color:#999999;text-transform:uppercase;">OZAMAPAY</p>
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px;">
            <p style="margin:0 0 20px;font-size:22px;font-weight:700;color:#1a1a1a;line-height:1.3;">Ou prèske gen kat VISA entènasyonal ou</p>
            <p style="margin:0 0 16px;font-size:14px;color:#333333;line-height:1.7;">${greeting}</p>
            <p style="margin:0 0 16px;font-size:14px;color:#333333;line-height:1.7;">Kont ou sou OZAMAPAY prèske pare. Sa ki rete se konplete verifikasyon idantite ou (KYC) — apre sa, kat VISA entènasyonal ou disponib gratis.</p>
            <p style="margin:0 0 28px;font-size:14px;color:#333333;line-height:1.7;">Avèk kat la, ou ka achte sou Amazon, Netflix, ak tout sit entènasyonal dirèkteman depi Ayiti.</p>
            <a href="${WHATSAPP_URL}" style="display:block;padding:14px;background:#25D366;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px;text-align:center;margin-bottom:28px;">Kontakte nou sou WhatsApp →</a>
            <p style="margin:0;font-size:12px;color:#999999;line-height:1.6;">WhatsApp: +509 31 91 99 91</p>
          </td>
        </tr>
        <tr>
          <td style="border-top:0.5px solid #eeeeee;padding:20px 8px 0;margin-top:24px;">
            <p style="margin:0 0 6px;font-size:11px;color:#999999;line-height:1.6;">Pa janm pataje PIN ou ak pèsòn — menm ekip OZAMAPAY pa ka mande l.</p>
            <p style="margin:0;font-size:11px;color:#bbbbbb;">OZAMAPAY — Jakmel, Ayiti &nbsp;·&nbsp; <a href="mailto:contact@ozamapay.com" style="color:#25D366;text-decoration:none;">contact@ozamapay.com</a></p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 6, delayMs = 3000): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      console.error(`Konpayen DB echwe (tantativ ${i + 1}/${attempts}), tann ${delayMs}ms...`);
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

async function main() {
  const where = {
    role: 'USER' as const,
    OR: [
      { kyc: null },
      { kyc: { status: { not: 'APPROVED' as const } } },
    ],
  };

  const batch = await withRetry(() => prisma.user.findMany({
    where,
    select: { id: true, email: true, name: true },
    orderBy: { createdAt: 'asc' },
    skip: OFFSET,
    take: LIMIT,
  }));

  const remaining = batch.filter(u => !ALREADY_SENT.has(u.email));

  console.log(`Batch total: ${batch.length}. Deja voye: ${ALREADY_SENT.size}. Rete pou voye: ${remaining.length}`);

  let sent = 0;
  let failed = 0;
  for (const u of remaining) {
    try {
      await brevo.transactionalEmails.sendTransacEmail({
        sender: SENDER,
        to: [{ email: u.email }],
        subject: SUBJECT,
        htmlContent: buildHtml(u.name ?? ''),
      });
      sent++;
      console.log(`✓ ${u.email}`);
    } catch (err) {
      failed++;
      console.error(`✗ ${u.email}:`, err instanceof Error ? err.message : err);
    }
  }

  console.log('');
  console.log(`Fini. Voye: ${sent} — Echwe: ${failed} — Deja voye anvan: ${ALREADY_SENT.size}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

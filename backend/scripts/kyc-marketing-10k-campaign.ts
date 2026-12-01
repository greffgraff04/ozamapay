/**
 * kyc-marketing-10k-campaign.ts
 * Kanpay maketing KYC ("10,000+ moun deja gen kat yo") pou itilizatè ki
 * POKO fè KYC (~7,872 moun, wè `where` anba a — menm filt ak
 * kyc-email-batch-send.ts).
 *
 * MOD DEFAULT (san agiman) = TÈS SÈLMAN, voye a TEST_RECIPIENTS anba a.
 * Kanpay KONPLÈ a PA egzekite jouk yon moun rele l ak agiman "full" EPI
 * konfime rezilta tès yo anvan:
 *
 *   Tès (default):
 *     npx ts-node --transpile-only --compiler-options '{"module":"CommonJS","moduleResolution":"node","resolvePackageJsonExports":false}' scripts/kyc-marketing-10k-campaign.ts
 *
 *   Kanpay konplè (SÈLMAN apre konfimasyon eksplisit):
 *     npx ts-node --transpile-only --compiler-options '{"module":"CommonJS","moduleResolution":"node","resolvePackageJsonExports":false}' scripts/kyc-marketing-10k-campaign.ts full
 */

import { PrismaClient } from '@prisma/client';
import { BrevoClient } from '@getbrevo/brevo';

const prisma = new PrismaClient();
const brevo = new BrevoClient({ apiKey: process.env.BREVO_API_KEY as string });

const SENDER = { name: 'OZAMAPAY', email: 'contact@ozamapay.com' };
const WHATSAPP_URL = 'https://wa.me/50931919991';

const TEST_RECIPIENTS = ['contact@ozamapay.com', 'greffgraff04@gmail.com'];

function subjectFor(firstName: string): string {
  return `${firstName} — 10,000+ moun deja gen kat yo. Ou ta renmen kreye pa w la kounye a?`;
}

function buildHtml(name: string): string {
  const firstName = (name || '').trim().split(' ')[0] || 'Kliyan';
  return `<!DOCTYPE html>
<html lang="ht">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subjectFor(firstName)}</title></head>
<body style="margin:0;padding:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:520px;background:#ffffff;">
        <tr>
          <td style="padding:0 8px 20px;">
            <p style="margin:0;font-size:13px;font-weight:900;letter-spacing:2px;color:#FF7A00;text-transform:uppercase;">OZAMAPAY</p>
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px;">
            <p style="margin:0 0 22px;font-size:22px;font-weight:800;color:#FF7A00;line-height:1.35;">10,000+ moun deja gen kat yo. Ou ta renmen kreye pa w la kounye a?</p>

            <p style="margin:0 0 16px;font-size:14px;color:#333333;line-height:1.7;">Bonswa ${firstName},</p>

            <p style="margin:0 0 16px;font-size:14px;color:#333333;line-height:1.7;">Ou fè pati yon gwo bagay — plis pase <strong>10,000 Ayisyen</strong> deja chwazi OZAMAPAY pou jwenn kat vityèl yo.</p>

            <p style="margin:0 0 24px;font-size:14px;color:#333333;line-height:1.7;">Ou DEJA fè premye pa a: kont ou kreye. Yon <strong>SÈL</strong> ti detay ki rete anvan kat Visa/Mastercard ou vin nan men ou.</p>

            <p style="margin:0 0 10px;font-size:14px;color:#333333;line-height:1.7;">Pandan w ap tann, moun ki DEJA gen kat yo ap:</p>
            <table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
              <tr><td style="padding:4px 0;font-size:14px;color:#333333;line-height:1.6;">✅ Achte sou Amazon, SHEIN, Netflix</td></tr>
              <tr><td style="padding:4px 0;font-size:14px;color:#333333;line-height:1.6;">✅ Peye enlign kèlkeswa kote yo ye</td></tr>
              <tr><td style="padding:4px 0;font-size:14px;color:#333333;line-height:1.6;">✅ Viv san limit yon bank tradisyonèl mete sou yo</td></tr>
            </table>

            <p style="margin:0 0 18px;font-size:14px;color:#333333;line-height:1.7;"><strong>3 minit.</strong> Yon ajan REYÈL ap asiste w sou WhatsApp. Gratis.</p>

            <p style="margin:0 0 14px;font-size:14px;font-weight:700;color:#FF7A00;line-height:1.6;">Klike sou bouton anba a pou yon ajan ka asiste w</p>

            <p style="margin:0 0 10px;font-size:14px;color:#333333;line-height:1.7;">👉 Ekri "OK" kounye a:</p>
            <div style="margin:0 0 28px;">
              <a href="${WHATSAPP_URL}" style="display:block;padding:16px;background:#FF7A00;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:800;font-size:15px;text-align:center;">WhatsApp →</a>
            </div>

            <p style="margin:0 0 4px;font-size:14px;color:#333333;line-height:1.7;font-weight:700;">10,000 moun pa ka twonpe. Rejwenn yo kounye a.</p>
            <p style="margin:20px 0 0;font-size:14px;color:#333333;line-height:1.7;">Ekip OZAMAPAY</p>
          </td>
        </tr>
        <tr>
          <td style="border-top:0.5px solid #eeeeee;padding:20px 8px 0;margin-top:24px;">
            <p style="margin:0 0 6px;font-size:11px;color:#999999;line-height:1.6;">Pa janm pataje PIN ou ak pèsòn — menm ekip OZAMAPAY pa ka mande l.</p>
            <p style="margin:0;font-size:11px;color:#bbbbbb;">OZAMAPAY — Jakmel, Ayiti &nbsp;·&nbsp; <a href="mailto:contact@ozamapay.com" style="color:#FF7A00;text-decoration:none;">contact@ozamapay.com</a></p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export async function sendOne(email: string, name: string) {
  const firstName = (name || '').trim().split(' ')[0] || 'Kliyan';
  await brevo.transactionalEmails.sendTransacEmail({
    sender: SENDER,
    to: [{ email }],
    subject: subjectFor(firstName),
    htmlContent: buildHtml(name),
  });
}

async function runTest() {
  console.log('=== MOD TÈS — voye SÈLMAN bay 2 adrès TEST_RECIPIENTS yo ===');
  for (const email of TEST_RECIPIENTS) {
    const user = await prisma.user.findUnique({ where: { email }, select: { name: true } });
    const name = user?.name ?? 'Kliyan';
    try {
      await sendOne(email, name);
      console.log(`✓ Tès voye bay ${email} (non itilize pou personalizasyon: "${name}")`);
    } catch (err) {
      console.error(`✗ Tès echwe bay ${email}:`, err instanceof Error ? err.message : err);
      throw err;
    }
  }
  console.log('');
  console.log('Tès fini. AUKENN imèl voye bay lis 7,872 moun yo — sa a se sèlman 2 tès yo.');
}

async function runFullCampaign() {
  const where = {
    isSuspended: false,
    OR: [
      { kyc: null },
      { kyc: { status: { not: 'APPROVED' as const } } },
    ],
  };

  const total = await prisma.user.count({ where });
  console.log(`=== KANPAY KONPLÈ — ${total} itilizatè sib ===`);

  let sent = 0;
  let failed = 0;
  const BATCH_SIZE = 250;
  for (let skip = 0; skip < total; skip += BATCH_SIZE) {
    const batch = await prisma.user.findMany({
      where,
      select: { email: true, name: true },
      orderBy: { createdAt: 'asc' },
      skip,
      take: BATCH_SIZE,
    });
    for (const u of batch) {
      try {
        await sendOne(u.email, u.name ?? '');
        sent++;
      } catch (err) {
        failed++;
        console.error(`✗ ${u.email}:`, err instanceof Error ? err.message : err);
      }
    }
    console.log(`Batch offset ${skip}: ${batch.length} trete (total voye jiskaprezan: ${sent}, echwe: ${failed})`);
  }

  console.log('');
  console.log(`Kanpay fini. Voye: ${sent} — Echwe: ${failed}`);
}

async function main() {
  const mode = process.argv[2];
  if (mode === 'full') {
    await runFullCampaign();
  } else {
    await runTest();
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

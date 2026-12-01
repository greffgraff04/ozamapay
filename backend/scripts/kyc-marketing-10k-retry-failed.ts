/**
 * kyc-marketing-10k-retry-failed.ts
 * Retry SÈLMAN pou adrès ki echwe pou rezon rezo tanporè ("fetch failed" /
 * "timeout") pandan kanpay 10 sept 2026 la — PA pou adrès ki envalid
 * (BadRequestError, ki rete eskli, wè kyc-marketing-10k-campaign.ts).
 *
 * Kòmand:
 *   npx ts-node --transpile-only --compiler-options '{"module":"CommonJS","moduleResolution":"node","resolvePackageJsonExports":false}' scripts/kyc-marketing-10k-retry-failed.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { sendOne } from './kyc-marketing-10k-campaign';

const prisma = new PrismaClient();

async function main() {
  const listPath = process.argv[2];
  if (!listPath || !fs.existsSync(listPath)) {
    throw new Error(`Bay chemen fichye ki gen lis imèl pou retry a kòm premye agiman (yon imèl pa liy).`);
  }
  const emails = fs.readFileSync(listPath, 'utf-8').split('\n').map((l) => l.trim()).filter(Boolean);
  console.log(`=== RETRY — ${emails.length} adrès (echèk rezo/timeout sèlman) ===`);

  let sent = 0;
  let failed = 0;
  for (const email of emails) {
    const user = await prisma.user.findUnique({ where: { email }, select: { name: true } });
    try {
      await sendOne(email, user?.name ?? '');
      sent++;
      console.log(`✓ ${email}`);
    } catch (err) {
      failed++;
      console.error(`✗ ${email}: ${err instanceof Error ? err.message : err}`);
    }
  }

  console.log('');
  console.log(`Retry fini. Voye: ${sent} — Echwe ankò: ${failed}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

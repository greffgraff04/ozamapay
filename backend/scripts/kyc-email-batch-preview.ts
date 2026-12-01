/**
 * kyc-email-batch-preview.ts
 * READ-ONLY. Rale User (role=USER) ki pa gen KYC APPROVED,
 * skip 2150 premye, limit 250, epi montre kantite total + 10 premye imel.
 * Pa voye okenn imel.
 *
 * Kòmand pou egzekite (nan /backend):
 *   npx ts-node --transpile-only --compiler-options '{"module":"CommonJS"}' scripts/kyc-email-batch-preview.ts
 */

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const OFFSET = 2400;
const LIMIT = 250;

async function main() {
  const where = {
    role: 'USER' as const,
    OR: [
      { kyc: null },
      { kyc: { status: { not: 'APPROVED' as const } } },
    ],
  };

  const total = await prisma.user.count({ where });

  const batch = await prisma.user.findMany({
    where,
    select: { id: true, email: true, name: true, createdAt: true, kyc: { select: { status: true } } },
    orderBy: { createdAt: 'asc' },
    skip: OFFSET,
    take: LIMIT,
  });

  console.log(`Total itilizatè (role=USER, KYC pa APPROVED): ${total}`);
  console.log(`Batch sa a (offset ${OFFSET}, limit ${LIMIT}): ${batch.length} itilizatè`);
  console.log('');
  console.log('10 premye imel nan batch la:');
  batch.slice(0, 10).forEach((u, i) => {
    console.log(`${i + 1}. ${u.email}  (${u.name ?? 'san non'})  kyc=${u.kyc?.status ?? 'AUKENN'}`);
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

// Odit sekirite n°6 — tès KONKIRANS sou yon VRÈ Postgres JETAB lokal.
//
// PA janm egzekite kont baz PROD la. Swit la SOTE si PG_CONCURRENCY_URL pa
// defini, e li REFIZE kouri si baz lan pa egzakteman baz jetab la
// (127.0.0.1:55432 / ozama_concurrency) — verifye nan URL la E nan sèvè a
// (inet_server_port + current_database) AVAN okenn ekriti.
//
// Kouri (apre `initdb` + schema SQL jenere offline ak `prisma migrate diff`) :
//   PG_CONCURRENCY_URL='postgresql://ozama_test@127.0.0.1:55432/ozama_concurrency?connection_limit=20' \
//     npx jest src/strowallet/card-double-spend.pg.spec.ts --runInBand
//
// Apèl founisè yo (nfcPost / bsicardsPost) simile nan pwosesis la — pa gen
// okenn apèl rezo deyò.
import { PrismaClient } from '@prisma/client';
import { StrowalletService } from './strowallet.service';

// Branch staging : sèvis yo resevwa yon ActivationService anplis (sèy
// aktivasyon) ; sou main agiman sa a inyore. Simile "kont aktive".
const ACTIVATION_OK = { assertActivated: async () => undefined };
import { BSICardsMastercardEuroService } from '../bsicards/bsicards-mastercard-euro.service';

const URL = process.env.PG_CONCURRENCY_URL;
const EXPECTED_PORT = 55432;
const EXPECTED_DB = 'ozama_concurrency';
const d = URL ? describe : describe.skip;

const MASTER_ID = 'pg-master-user';
process.env.OZAMAPAY_MASTER_ID = MASTER_ID;

const providerDelay = () => new Promise((r) => setTimeout(r, 30));

d('Doub depans kat — VRÈ Postgres jetab (audit n°6)', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    const parsed = new globalThis.URL(URL!.replace(/^postgresql:/, 'http:'));
    if (parsed.hostname !== '127.0.0.1' || Number(parsed.port) !== EXPECTED_PORT || parsed.pathname !== `/${EXPECTED_DB}`) {
      throw new Error('PG_CONCURRENCY_URL pa baz jetab lokal la — refize kouri');
    }
    prisma = new PrismaClient({ datasources: { db: { url: URL! } } });
    const [row] = await prisma.$queryRawUnsafe<any[]>('select current_database() as db, inet_server_port() as port');
    if (row.db !== EXPECTED_DB || Number(row.port) !== EXPECTED_PORT) {
      throw new Error('Sèvè a pa baz jetab lokal la — refize kouri');
    }
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  beforeEach(async () => {
    // Baz JETAB sèlman (verifye pi wo a).
    await prisma.$executeRawUnsafe(
      'TRUNCATE "LedgerEntry","Transaction","CardCreationPending","CardCreationFailure","VirtualCard","Kyc","Wallet","User" CASCADE',
    );
    await seedUser(MASTER_ID, 0);
  });

  async function seedUser(id: string, balance: number, withKyc = false) {
    await prisma.user.create({ data: { id, email: `${id}@test.local`, password: 'x', name: 'Jan Pyè', phone: '50912345678' } });
    await prisma.wallet.create({ data: { id: `w-${id}`, userId: id, balance } });
    if (withKyc) {
      await prisma.kyc.create({
        data: {
          userId: id, firstName: 'Jan', lastName: 'Pyè', dateOfBirth: new Date('1990-01-01'), phoneNumber: '50912345678',
          idType: 'NATIONAL_ID', idNumber: 'ID1', idImage: 'https://x/y.jpg', userPhoto: 'https://x/p.jpg',
          line1: '123 Rue Delmas 33', city: 'Port-au-Prince', state: 'Ouest', zipCode: '6110', country: 'Haiti',
          status: 'APPROVED' as any,
        },
      });
    }
  }

  const balanceOf = async (userId: string) =>
    Number((await prisma.wallet.findUnique({ where: { userId } }))!.balance);

  function strowallet() {
    const s = new (StrowalletService as any)(prisma as any, { get: () => undefined } as any, {} as any,
      { recordExpectedFundConfirmation: async () => undefined } as any, {} as any, ACTIVATION_OK);
    jest.spyOn(s as any, 'getExchangeRate').mockResolvedValue(130);
    jest.spyOn(s as any, 'resolveIdFrontImageBase64').mockResolvedValue('base64img');
    jest.spyOn(s as any, 'recordCardCreationFailure').mockResolvedValue(undefined);
    const nfcPost = jest.spyOn(s as any, 'nfcPost').mockImplementation(async (endpoint: any) => {
      await providerDelay();
      if (endpoint === 'cardkyc') return { response: { customer_id: 'cust-1', status: 'approved' } };
      if (endpoint === 'create-nfc-card') return { response: { card_id: `card-${Math.random().toString(36).slice(2)}` } };
      return { success: true };
    });
    return { s, nfcPost };
  }

  it('StroWallet — 5 rechaj simultane, balans pou 1 sèl → 1 reyisi, 4 refize, balans jamè negatif', async () => {
    // Mezire totalHtg pou $10 sou yon itilizatè separe.
    await seedUser('measure', 10_000_000);
    await prisma.virtualCard.create({ data: { userId: 'measure', cardId: 'card-measure', balance: 0, currency: 'USD', provider: 'STROWALLET_NFC', status: 'ACTIVE' } });
    await strowallet().s.fundVirtualCard('measure', 10);
    const total = 10_000_000 - (await balanceOf('measure'));

    await seedUser('u-fund', total + 10);
    await prisma.virtualCard.create({ data: { userId: 'u-fund', cardId: 'card-fund', balance: 0, currency: 'USD', provider: 'STROWALLET_NFC', status: 'ACTIVE' } });
    const { s, nfcPost } = strowallet();
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => s.fundVirtualCard('u-fund', 10)));

    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const ko = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    const finalBalance = await balanceOf('u-fund');
    const card = await prisma.virtualCard.findUnique({ where: { cardId: 'card-fund' } });
    // eslint-disable-next-line no-console
    console.log(`[PG] StroWallet recharge ×5 : réussies=${ok} refusées=${ko.length} solde final=${finalBalance} HTG carte=$${card!.balance}`);
    expect(ok).toBe(1);
    expect(ko).toHaveLength(4);
    for (const r of ko) expect(r.reason.message).toMatch(/^Balans ennsifizan/);
    expect(finalBalance).toBe(10);
    expect(Number(card!.balance)).toBe(10);
    expect(nfcPost.mock.calls.filter((c: any) => c[0] === 'fund-withdraw-nfccard')).toHaveLength(1);
  });

  it('StroWallet — 5 kreyasyon kat simultane pou menm kliyan → 1 sèl kat, 1 sèl debi', async () => {
    await seedUser('u-create', 1_000_000, true);
    const { s, nfcPost } = strowallet();
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => s.createAndFundCard('u-create', 10)));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const cards = await prisma.virtualCard.count({ where: { userId: 'u-create' } });
    const spent = 1_000_000 - (await balanceOf('u-create'));
    // eslint-disable-next-line no-console
    console.log(`[PG] StroWallet création ×5 : réussies=${ok} cartes=${cards} débité=${spent} HTG`);
    expect(ok).toBe(1);
    expect(cards).toBe(1);
    expect(spent).toBe(Math.ceil(10 * 130));
    expect(nfcPost.mock.calls.filter((c: any) => c[0] === 'create-nfc-card')).toHaveLength(1);
  });

  it('StroWallet — création avec solde pour 0 carte : refusée, aucun appel fournisseur, solde intact', async () => {
    await seedUser('u-poor', 100, true);
    const { s, nfcPost } = strowallet();
    await expect(s.createAndFundCard('u-poor', 10)).rejects.toThrow(/^Balans ennsifizan/);
    expect(nfcPost).not.toHaveBeenCalled();
    expect(await balanceOf('u-poor')).toBe(100);
  });

  it('Remboursement « pending » rejeté traité 2× en parallèle → crédité UNE seule fois', async () => {
    await seedUser('u-pend', 0);
    const p = await prisma.cardCreationPending.create({
      data: { userId: 'u-pend', email: 'u-pend@test.local', customerId: 'c', name: 'Jan', amountUsd: 10, context: 'CREATE', totalHtg: 1300 },
    });
    const { s } = strowallet();
    await Promise.allSettled([
      (s as any).handlePendingCreationFailure(p, 'rejected'),
      (s as any).handlePendingCreationFailure(p, 'rejected'),
    ]);
    const refunds = await prisma.transaction.count({ where: { senderWalletId: 'w-u-pend', status: 'FAILED' } });
    // eslint-disable-next-line no-console
    console.log(`[PG] remboursement pending ×2 : solde=${await balanceOf('u-pend')} HTG, traces FAILED=${refunds}`);
    expect(await balanceOf('u-pend')).toBe(1300);
    expect(refunds).toBe(1);
  });

  it('BSICards EUR — 5 rechaj simultane, balans pou 1 sèl → 1 reyisi, 4 refize', async () => {
    await seedUser('u-eur', 1500);
    await prisma.virtualCard.create({ data: { userId: 'u-eur', cardId: 'eur-card', balance: 0, currency: 'EUR', brand: 'MASTERCARD', provider: 'BSICARDS_MASTERCARD_EUR', status: 'ACTIVE' } });
    const s = new (BSICardsMastercardEuroService as any)(prisma as any, { get: () => undefined } as any, ACTIVATION_OK);
    jest.spyOn(s as any, 'getEurHtgRate').mockResolvedValue(150);
    const post = jest.spyOn(s as any, 'bsicardsPost').mockImplementation(async () => { await providerDelay(); return { status: 'success' }; });
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => s.fundCard('u-eur', 1500)));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    // eslint-disable-next-line no-console
    console.log(`[PG] BSICards EUR recharge ×5 : réussies=${ok} solde final=${await balanceOf('u-eur')} HTG`);
    expect(ok).toBe(1);
    expect(await balanceOf('u-eur')).toBe(0);
    expect(post).toHaveBeenCalledTimes(1);
  });
});

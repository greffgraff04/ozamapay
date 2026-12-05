import { BadRequestException } from '@nestjs/common';

// Branch staging : sèvis yo resevwa yon ActivationService anplis (sèy
// aktivasyon) ; sou main agiman sa a inyore. Simile "kont aktive".
const ACTIVATION_OK = { assertActivated: async () => undefined };
import { StrowalletService } from './strowallet.service';

// Odit sekirite n°6 — doub depans kat (StroWallet). Baz simile an memwa :
// chak updateMany kondisyonèl egzekite an YON blòk (menm garanti ak yon
// UPDATE … WHERE balance >= X nan Postgres). Tès konkirans sou yon VRÈ
// Postgres jetab : test/concurrency/card-double-spend.pg.spec.ts.

process.env.OZAMAPAY_MASTER_ID = 'master-user-id';

function memWallet(balance: number) {
  const state = { balance, master: 0 };
  const wallet = {
    findFirst: jest.fn(async () => ({ id: 'wallet-1', userId: 'user-1', balance: state.balance })),
    findUnique: jest.fn(async () => ({ id: 'wallet-1', userId: 'user-1', balance: state.balance })),
    update: jest.fn(async ({ where, data }: any) => {
      if (where?.userId !== undefined && where.userId !== 'user-1') {
        // wallet MASTER (frè OZAMAPAY) — kont separe.
        state.master += Number(data.balance?.increment ?? 0);
        return {};
      }
      if (data.balance?.increment) state.balance += Number(data.balance.increment);
      if (data.balance?.decrement) state.balance -= Number(data.balance.decrement);
      return { balance: state.balance };
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      if (where.userId && where.userId !== 'user-1') return { count: 0 };
      if (where.balance?.gte !== undefined && state.balance < Number(where.balance.gte)) return { count: 0 };
      state.balance -= Number(data.balance.decrement);
      return { count: 1 };
    }),
  };
  return { state, wallet };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

function buildFund(balance: number) {
  const { state, wallet } = memWallet(balance);
  const prisma: any = {
    wallet,
    virtualCard: {
      findFirst: jest.fn(async () => ({ cardId: 'card-1', status: 'ACTIVE', provider: 'STROWALLET_NFC', userId: 'user-1' })),
      update: jest.fn(async () => ({})),
    },
    transaction: { create: jest.fn(async ({ data }: any) => data) },
    rate: { findUnique: jest.fn(async () => ({ value: 130 })) },
    $transaction: jest.fn(async (cb: any) => cb(prisma)),
  };
  const ziiropay = { recordExpectedFundConfirmation: jest.fn(async () => undefined) };
  const service = new (StrowalletService as any)(prisma, { get: () => undefined } as any, {} as any, ziiropay as any, {} as any, ACTIVATION_OK);
  jest.spyOn(service as any, 'findActiveOrFrozenCard').mockResolvedValue({ cardId: 'card-1', status: 'ACTIVE' });
  jest.spyOn(service as any, 'getExchangeRate').mockResolvedValue(130);
  const nfcPost = jest.spyOn(service as any, 'nfcPost').mockImplementation(async () => {
    await tick(); // apèl founisè pran tan → demann yo chevoche
    return { success: true };
  });
  return { service, prisma, state, nfcPost };
}

// $10 : frè sèvis = 1 + 0.5 ... kalkile pa sèvis la ; nou li totalHtg nan premye debi a.
async function totalFor(amountUsd: number) {
  const { service, prisma } = buildFund(10_000_000);
  await service.fundVirtualCard('user-1', amountUsd);
  return Number(prisma.wallet.updateMany.mock.calls[0][0].data.balance.decrement);
}

describe('StrowalletService.fundVirtualCard — doub depans (audit n°6)', () => {
  it('5 rechaj simultane, balans pou 1 sèl → 1 reyisi, 4 refize, balans pa janm negatif, founisè rele 1 fwa', async () => {
    const total = await totalFor(10);
    const { service, state, nfcPost } = buildFund(total + 10); // ase pou YON sèl
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => service.fundVirtualCard('user-1', 10)));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const ko = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(ko).toHaveLength(4);
    for (const r of ko) {
      expect(r.reason).toBeInstanceOf(BadRequestException);
      expect(r.reason.message).toMatch(/^Balans ennsifizan\. Ou bezwen \d+ HTG \(recharge \$10/);
    }
    expect(state.balance).toBe(10);
    expect(state.balance).toBeGreaterThanOrEqual(0);
    expect(nfcPost).toHaveBeenCalledTimes(1);
  });

  it('balans ensifizan → pa gen apèl founisè, pa gen ranbousman', async () => {
    const { service, state, nfcPost, prisma } = buildFund(100);
    await expect(service.fundVirtualCard('user-1', 10)).rejects.toThrow('Balans ennsifizan');
    expect(nfcPost).not.toHaveBeenCalled();
    expect(prisma.transaction.create).not.toHaveBeenCalled();
    expect(state.balance).toBe(100);
  });

  it('cas normal inchangé : débit, appel fournisseur, carte créditée, trace COMPLETED', async () => {
    const total = await totalFor(10);
    const { service, state, prisma, nfcPost } = buildFund(total + 500);
    const res = await service.fundVirtualCard('user-1', 10);
    expect(res.message).toBe('Kat recharje avèk siksè — $10 ajoute');
    expect(nfcPost).toHaveBeenCalledWith('fund-withdraw-nfccard', { card_id: 'card-1', amount: '10', type: 'fund' });
    expect(prisma.virtualCard.update).toHaveBeenCalledWith({ where: { cardId: 'card-1' }, data: { balance: { increment: 10 } } });
    expect(prisma.transaction.create.mock.calls[0][0].data.status).toBe('COMPLETED');
    expect(state.balance).toBe(500);
  });

  it('échec fournisseur → remboursement automatique UNE seule fois, trace FAILED', async () => {
    const total = await totalFor(10);
    const { service, state, prisma, nfcPost } = buildFund(total + 500);
    nfcPost.mockRejectedValueOnce(new Error('provider down'));
    await expect(service.fundVirtualCard('user-1', 10)).rejects.toThrow('provider down');
    const refunds = prisma.wallet.update.mock.calls.filter((c: any) => c[0].where?.userId === 'user-1' && c[0].data?.balance?.increment);
    expect(refunds).toHaveLength(1);
    expect(Number(refunds[0][0].data.balance.increment)).toBe(total);
    expect(state.balance).toBe(total + 500);
    expect(prisma.transaction.create.mock.calls[0][0].data.status).toBe('FAILED');
  });
});

function buildCreate(balance: number, opts: { pending?: any } = {}) {
  const { state, wallet } = memWallet(balance);
  const user = {
    id: 'user-1', email: 'c@e.com', name: 'Jan Pyè', phone: '50912345678', referredByAgentId: null,
    wallet: { id: 'wallet-1', balance },
    kyc: { status: 'APPROVED', phoneNumber: '50912345678', firstName: 'Jan', lastName: 'Pyè', dateOfBirth: new Date('1990-01-01'), idNumber: 'ID1', idImage: 'https://x/y.jpg', line1: '123 Rue Delmas 33', city: 'Port-au-Prince', state: 'Ouest', zipCode: '6110', country: 'Haiti' },
  };
  const prisma: any = {
    wallet,
    user: { findUnique: jest.fn(async () => user) },
    virtualCard: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async ({ data }: any) => ({ id: 'vc-1', ...data })),
    },
    cardCreationPending: { findFirst: jest.fn(async () => opts.pending ?? null) },
    cardCreationFailure: { create: jest.fn(async () => ({})), count: jest.fn(async () => 1) },
    transaction: { findFirst: jest.fn(async () => null), create: jest.fn(async ({ data }: any) => data) },
    ledgerEntry: { create: jest.fn(async () => ({})) },
    rate: { findUnique: jest.fn(async () => ({ value: 130 })) },
    $transaction: jest.fn(async (cb: any) => cb(prisma)),
  };
  const service = new (StrowalletService as any)(prisma, { get: () => undefined } as any, {} as any, {} as any, {} as any, ACTIVATION_OK);
  jest.spyOn(service as any, 'getExchangeRate').mockResolvedValue(130);
  jest.spyOn(service as any, 'resolveIdFrontImageBase64').mockResolvedValue('base64img');
  const nfcPost = jest.spyOn(service as any, 'nfcPost').mockImplementation(async (endpoint: any) => {
    await tick();
    if (endpoint === 'cardkyc') return { response: { customer_id: 'cust-1', status: 'approved' } };
    return { response: { card_id: `card-${Math.random()}` } };
  });
  return { service, prisma, state, nfcPost };
}

describe('StrowalletService.createAndFundCard — une seule création à la fois (audit n°6)', () => {
  it('5 créations simultanées pour le même client → 1 réussie, 4 refusées, un seul débit, une seule carte', async () => {
    const { service, prisma, state, nfcPost } = buildCreate(1_000_000);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => service.createAndFundCard('user-1', 10)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const ko = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ko).toHaveLength(4);
    for (const r of ko) expect(r.reason.message).toBe('Kreyasyon kat ankou...');
    expect(prisma.wallet.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.virtualCard.create).toHaveBeenCalledTimes(1);
    expect(nfcPost.mock.calls.filter((c: any) => c[0] === 'create-nfc-card')).toHaveLength(1);
    expect(state.balance).toBeGreaterThanOrEqual(0);
  });

  it('le verrou est relâché après la fin : une nouvelle demande ultérieure repasse par les contrôles normaux', async () => {
    const { service, prisma } = buildCreate(1_000_000);
    await service.createAndFundCard('user-1', 10);
    prisma.virtualCard.findFirst.mockResolvedValue({ id: 'vc-1', status: 'ACTIVE' });
    await expect(service.createAndFundCard('user-1', 10)).rejects.toThrow('Ou genyen yon kat vityèl deja');
  });

  it('le verrou est relâché même après une erreur', async () => {
    const { service, nfcPost } = buildCreate(1_000_000);
    nfcPost.mockRejectedValueOnce(new Error('provider down'));
    await expect(service.createAndFundCard('user-1', 10)).rejects.toThrow();
    await expect(service.createAndFundCard('user-1', 10)).resolves.toBeDefined();
  });

  it('création « pending » non résolue → nouvelle création refusée, aucun débit', async () => {
    const { service, prisma, nfcPost } = buildCreate(1_000_000, { pending: { id: 'p-1', resolvedAt: null } });
    await expect(service.createAndFundCard('user-1', 10)).rejects.toThrow('Kreyasyon kat ankou...');
    expect(prisma.wallet.updateMany).not.toHaveBeenCalled();
    expect(nfcPost).not.toHaveBeenCalled();
  });

  it('solde insuffisant au moment du débit → message existant, aucun appel fournisseur', async () => {
    const { service, nfcPost, state } = buildCreate(100);
    // user.wallet.balance (lecture) dit 1 000 000 mais le débit conditionnel voit 100.
    (service as any).prisma.user.findUnique.mockResolvedValue({
      ...(await (service as any).prisma.user.findUnique()),
      wallet: { id: 'wallet-1', balance: 1_000_000 },
    });
    await expect(service.createAndFundCard('user-1', 10)).rejects.toThrow(/^Balans ennsifizan\. Ou bezwen \d+ HTG \(depò \$10\)$/);
    expect(nfcPost).not.toHaveBeenCalled();
    expect(state.balance).toBe(100);
  });

  it('cas normal inchangé : un débit conditionnel puis carte + transaction COMPLETED', async () => {
    const { service, prisma } = buildCreate(1_000_000);
    const res: any = await service.createAndFundCard('user-1', 10);
    expect(res.card ?? res).toBeDefined();
    expect(prisma.wallet.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.virtualCard.create).toHaveBeenCalledTimes(1);
  });
});

describe('Remboursement après « pending » rejeté — une seule fois (audit n°6)', () => {
  function buildPending() {
    const { state, wallet } = memWallet(0);
    let resolvedAt: Date | null = null;
    const prisma: any = {
      wallet,
      transaction: { create: jest.fn(async ({ data }: any) => data) },
      cardCreationPending: {
        updateMany: jest.fn(async ({ where, data }: any) => {
          if (where.resolvedAt === null && resolvedAt !== null) return { count: 0 };
          resolvedAt = data.resolvedAt;
          return { count: 1 };
        }),
        update: jest.fn(async ({ data }: any) => { resolvedAt = data.resolvedAt ?? resolvedAt; return {}; }),
      },
      notification: { create: jest.fn(async () => ({})) },
      $transaction: jest.fn(async (cb: any) => cb(prisma)),
    };
    const service = new (StrowalletService as any)(prisma, { get: () => undefined } as any, {} as any, {} as any, {} as any, ACTIVATION_OK);
    const recordFailure = jest.spyOn(service as any, 'recordCardCreationFailure').mockResolvedValue(undefined);
    const p: any = { id: 'p-1', userId: 'user-1', email: 'c@e.com', context: 'CREATE', totalHtg: 2000, amountUsd: 10, resolvedAt: null };
    return { service, prisma, state, p, recordFailure };
  }

  it('deux traitements du même échec (ex. re-essai du cron) → un seul crédit', async () => {
    const { service, state, p, prisma, recordFailure } = buildPending();
    await (service as any).handlePendingCreationFailure(p, 'rejected');
    await (service as any).handlePendingCreationFailure(p, 'rejected');
    expect(state.balance).toBe(2000);
    expect(prisma.transaction.create).toHaveBeenCalledTimes(1);
    expect(recordFailure).toHaveBeenCalledTimes(1);
  });

  it('si l’enregistrement de l’échec plante après le crédit, le passage suivant ne recrédite pas', async () => {
    const { service, state, p, recordFailure } = buildPending();
    recordFailure.mockRejectedValueOnce(new Error('mail down'));
    await expect((service as any).handlePendingCreationFailure(p, 'rejected')).rejects.toThrow('mail down');
    await (service as any).handlePendingCreationFailure(p, 'rejected');
    expect(state.balance).toBe(2000);
  });
});

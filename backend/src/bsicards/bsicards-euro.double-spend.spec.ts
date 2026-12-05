import { BadRequestException } from '@nestjs/common';

// Branch staging : sèvis yo resevwa yon ActivationService anplis (sèy
// aktivasyon) ; sou main agiman sa a inyore. Simile "kont aktive".
const ACTIVATION_OK = { assertActivated: async () => undefined };
import { BSICardsMastercardEuroService } from './bsicards-mastercard-euro.service';

// Odit sekirite n°6 — doub depans kat Mastercard EUR (BSICards).
const tick = () => new Promise((r) => setTimeout(r, 5));

function build(balance: number, opts: { hasCard?: boolean } = {}) {
  const state = { balance };
  const walletRow = () => ({ id: 'wallet-1', userId: 'user-1', balance: state.balance });
  const prisma: any = {
    user: { findUnique: jest.fn(async () => ({ id: 'user-1', email: 'c@e.com', name: 'Jan Pyè', kyc: { status: 'APPROVED', firstName: 'Jan', lastName: 'Pyè' }, wallet: walletRow() })) },
    wallet: {
      findFirst: jest.fn(async () => walletRow()),
      update: jest.fn(async ({ data }: any) => {
        if (data.balance?.increment) state.balance += Number(data.balance.increment);
        if (data.balance?.decrement) state.balance -= Number(data.balance.decrement);
        return walletRow();
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        if (state.balance < Number(where.balance.gte)) return { count: 0 };
        state.balance -= Number(data.balance.decrement);
        return { count: 1 };
      }),
    },
    virtualCard: {
      update: jest.fn(async () => ({})),
      create: jest.fn(async ({ data }: any) => ({ id: 'vc-1', ...data })),
    },
    transaction: { create: jest.fn(async ({ data }: any) => ({ id: 'tx-1', ...data })) },
    ledgerEntry: { create: jest.fn(async () => ({})) },
    $transaction: jest.fn(async (cb: any) => cb(prisma)),
  };
  const service = new (BSICardsMastercardEuroService as any)(prisma, { get: () => undefined } as any, ACTIVATION_OK);
  jest.spyOn(service as any, 'getEurHtgRate').mockResolvedValue(150);
  jest.spyOn(service as any, 'findEuroCard').mockResolvedValue(
    opts.hasCard === false ? null : { cardId: 'eur-1', status: 'ACTIVE' },
  );
  jest.spyOn(service as any, 'resolveIdentity').mockReturnValue({ firstname: 'Jan', lastname: 'Pye' });
  const recordFailure = jest.spyOn(service as any, 'recordCardCreationFailure').mockResolvedValue(undefined);
  const post = jest.spyOn(service as any, 'bsicardsPost').mockImplementation(async (endpoint: any) => {
    await tick();
    if (endpoint === 'mastercard-euro/create-card') return { response: { cardid: `eur-${Math.random()}` } };
    return { status: 'success' };
  });
  return { service, prisma, state, post, recordFailure };
}

describe('BSICards EUR fundCard — doub depans (audit n°6)', () => {
  it('5 rechaj simultane, balans pou 1 sèl → 1 reyisi, 4 refize, balans pa janm negatif', async () => {
    const { service, state, post } = build(1500);
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => service.fundCard('user-1', 1500)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const ko = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ko).toHaveLength(4);
    for (const r of ko) {
      expect(r.reason).toBeInstanceOf(BadRequestException);
      expect(r.reason.message).toBe('Balans ennsifizan. Ou bezwen 1500 HTG');
    }
    expect(state.balance).toBe(0);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('cas normal inchangé', async () => {
    const { service, state, prisma } = build(5000);
    const res = await service.fundCard('user-1', 1500);
    expect(res).toEqual({ message: 'Kat rechaje avèk siksè — €10 ajoute', amountEur: 10, amountHtg: 1500 });
    expect(state.balance).toBe(3500);
    expect(prisma.virtualCard.update).toHaveBeenCalledWith({ where: { cardId: 'eur-1' }, data: { balance: { increment: 10 } } });
  });

  it('échec fournisseur → remboursé une seule fois', async () => {
    const { service, state, post, prisma } = build(5000);
    post.mockRejectedValueOnce(new Error('down'));
    await expect(service.fundCard('user-1', 1500)).rejects.toThrow('down');
    expect(state.balance).toBe(5000);
    expect(prisma.wallet.update.mock.calls.filter((c: any) => c[0].data?.balance?.increment)).toHaveLength(1);
  });
});

describe('BSICards EUR createCard — débit avant fournisseur + une création à la fois (audit n°6)', () => {
  it('5 créations simultanées → 1 réussie, 4 refusées, un seul débit', async () => {
    const { service, state, prisma, post } = build(10_000, { hasCard: false });
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => service.createCard('user-1')));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(4);
    expect(prisma.wallet.updateMany).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(1);
    expect(state.balance).toBe(10_000 - 450);
  });

  it('solde insuffisant → message existant, fournisseur jamais appelé', async () => {
    const { service, post } = build(100, { hasCard: false });
    await expect(service.createCard('user-1')).rejects.toThrow(
      'Balans ensifizan pou depo minimòm €3.00 (450 HTG). Ou bezwen 450 HTG nan wallet ou.',
    );
    expect(post).not.toHaveBeenCalled();
  });

  it('échec fournisseur → débit remboursé une seule fois, solde final identique à avant', async () => {
    const { service, state, post, prisma, recordFailure } = build(10_000, { hasCard: false });
    post.mockRejectedValueOnce(new Error('down'));
    await expect(service.createCard('user-1')).rejects.toThrow('down');
    expect(state.balance).toBe(10_000);
    expect(prisma.wallet.update.mock.calls.filter((c: any) => c[0].data?.balance?.increment)).toHaveLength(1);
    expect(prisma.virtualCard.create).not.toHaveBeenCalled();
    expect(recordFailure).toHaveBeenCalledTimes(1);
  });

  it('cas normal : carte + transaction + écriture comptable, débit unique de 450 HTG', async () => {
    const { service, state, prisma } = build(10_000, { hasCard: false });
    const res = await service.createCard('user-1');
    expect(res.message).toBe('Kat Mastercard EUR BSICards kreye.');
    expect(state.balance).toBe(9_550);
    expect(prisma.wallet.update).not.toHaveBeenCalled(); // plus de second débit
    expect(prisma.transaction.create).toHaveBeenCalledTimes(1);
    expect(prisma.ledgerEntry.create.mock.calls[0][0].data).toEqual(
      expect.objectContaining({ type: 'DEBIT', amount: 450, balanceBefore: 10_000, balanceAfter: 9_550 }),
    );
  });
});

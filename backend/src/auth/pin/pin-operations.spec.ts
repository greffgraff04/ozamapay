import { BadRequestException } from '@nestjs/common';
import { TransactionPinService, PinLockedException, PIN_WRONG_MESSAGE, PIN_REQUIRED_MESSAGE } from './transaction-pin.service';
import { memUser, memUserTable } from './pin-test-helpers';
import { WalletController } from '../../wallet/wallet.controller';
import { StrowalletController } from '../../strowallet/strowallet.controller';
import { GiftCardsController } from '../../giftcards/giftcards.controller';
import { UserService } from '../../users/users.service';
import { WalletService } from '../../wallet/wallet.service';
import { AgentsService } from '../../agents/agents.service';
import { BusinessService } from '../../business/business.service';

// Odit sekirite lo 3 — PIN kòrèk / enkòrèk pou CHAK operasyon sansib, nan 3
// mòd entèriptè a. Sèvis "en aval" yo simile : sa n ap verifye se si yo
// rele (PIN aksepte) oswa pa (PIN refize).
//
// Sèvis yo konstwi ak agiman ki pa gen rapò ak PIN yo sèlman, epi
// TransactionPinService enjekte pa pwopriyete — tès la rete valab menm si
// lòd agiman konstriktè a diferan selon branch (egz. ActivationService sou staging).
function withPin<T>(service: T, pin: TransactionPinService): T {
  (service as any).transactionPinService = pin;
  // Sou staging, kèk sèvis tcheke sèy aktivasyon an tou — simile "kont aktive".
  if (!(service as any).activationService) {
    (service as any).activationService = { assertActivated: async () => undefined };
  }
  return service;
}

const ORIGINAL = process.env.PIN_SERVER_ENFORCEMENT;
function setMode(v?: string) {
  if (v === undefined) delete process.env.PIN_SERVER_ENFORCEMENT;
  else process.env.PIN_SERVER_ENFORCEMENT = v;
}
afterEach(() => setMode(ORIGINAL));

async function pinService() {
  const u = await memUser('u1', '1234');
  const { table } = memUserTable([u]);
  return { pin: new TransactionPinService({ user: table } as any), u };
}

type Op = {
  name: string;
  run: (pin: string | undefined) => Promise<unknown>;
  downstream: jest.Mock;
};

async function operations(): Promise<{ ops: Op[]; u: any }> {
  const { pin, u } = await pinService();
  const req = { user: { id: 'u1' } };

  const walletService = {
    createWithdrawRequest: jest.fn().mockResolvedValue({ ok: true }),
    executeConversion: jest.fn().mockResolvedValue({ ok: true }),
  };
  const wallet = withPin(new (WalletController as any)(walletService as any, {} as any) as WalletController, pin);

  const cardsService = {
    createCard: jest.fn().mockResolvedValue({ ok: true }),
    fundCard: jest.fn().mockResolvedValue({ ok: true }),
    getSecretDetails: jest.fn().mockResolvedValue({ ok: true }),
  };
  const cards = withPin(new (StrowalletController as any)({} as any, {} as any, cardsService as any) as StrowalletController, pin);

  const giftCardsService = { orderGiftCard: jest.fn().mockResolvedValue({ ok: true }) };
  const gifts = withPin(new (GiftCardsController as any)(giftCardsService as any) as GiftCardsController, pin);

  return {
    u,
    ops: [
      { name: 'retrait /wallet/withdraw', downstream: walletService.createWithdrawRequest,
        run: (p) => wallet.createWithdrawRequest(req, { amount: 500, method: 'moncash', accountInfo: '509', pin: p } as any) },
      { name: 'conversion /wallet/convert', downstream: walletService.executeConversion,
        run: (p) => wallet.executeConversion(req, { quoteId: 'q1', pin: p } as any) },
      { name: 'création carte /v1/cards/create', downstream: cardsService.createCard,
        run: (p) => cards.createCard(req, { provider: 'STROWALLET_NFC', amount_usd: 10, pin: p } as any) },
      { name: 'recharge carte /v1/cards/recharge', downstream: cardsService.fundCard,
        run: (p) => cards.fundVirtualCard(req, { amount_usd: 10, pin: p } as any) },
      { name: 'numéro/CVV /v1/cards/secret-details', downstream: cardsService.getSecretDetails,
        run: (p) => cards.getCardSecretDetails(req, { cardId: 'c1', pin: p } as any) },
      { name: 'carte cadeau /giftcards/order', downstream: giftCardsService.orderGiftCard,
        run: (p) => gifts.orderGiftCard(req, 1, 25, undefined, p) },
    ],
  };
}

describe('Opérations sensibles — PIN serveur selon PIN_SERVER_ENFORCEMENT', () => {
  const names = ['retrait', 'conversion', 'création carte', 'recharge carte', 'numéro/CVV', 'carte cadeau'];

  describe.each(names.map((n, i) => [n, i] as const))('%s', (_n, idx) => {
    it('off : sans PIN → opération exécutée (comportement actuel)', async () => {
      setMode(undefined);
      const { ops } = await operations();
      await ops[idx].run(undefined);
      expect(ops[idx].downstream).toHaveBeenCalledTimes(1);
    });

    it('log : sans PIN → opération exécutée (aucun blocage)', async () => {
      setMode('log');
      const { ops } = await operations();
      await ops[idx].run(undefined);
      expect(ops[idx].downstream).toHaveBeenCalledTimes(1);
    });

    it('log : faux PIN → opération exécutée (aucun blocage)', async () => {
      setMode('log');
      const { ops } = await operations();
      await ops[idx].run('9999');
      expect(ops[idx].downstream).toHaveBeenCalledTimes(1);
    });

    it('enforce : bon PIN → opération exécutée', async () => {
      setMode('enforce');
      const { ops } = await operations();
      await ops[idx].run('1234');
      expect(ops[idx].downstream).toHaveBeenCalledTimes(1);
    });

    it('enforce : faux PIN → refusé, opération NON exécutée', async () => {
      setMode('enforce');
      const { ops } = await operations();
      await expect(ops[idx].run('9999')).rejects.toThrow(PIN_WRONG_MESSAGE);
      expect(ops[idx].downstream).not.toHaveBeenCalled();
    });

    it('enforce : sans PIN → refusé, opération NON exécutée', async () => {
      setMode('enforce');
      const { ops } = await operations();
      await expect(ops[idx].run(undefined)).rejects.toThrow(PIN_REQUIRED_MESSAGE);
      expect(ops[idx].downstream).not.toHaveBeenCalled();
    });
  });

  it('enforce : 5 faux PIN répartis sur des routes différentes → blocage sur toutes', async () => {
    setMode('enforce');
    const { ops } = await operations();
    for (let i = 0; i < 5; i++) await ops[i % ops.length].run('9999').catch(() => undefined);
    for (const op of ops) {
      await expect(op.run('1234')).rejects.toBeInstanceOf(PinLockedException);
      expect(op.downstream).not.toHaveBeenCalled();
    }
  });
});

describe('Changement de PIN /user/change-pin (audit n°8)', () => {
  async function build(existing: string | null) {
    const u = await memUser('u1', existing);
    const { table } = memUserTable([u]);
    const prisma: any = { user: table };
    const pin = new TransactionPinService(prisma);
    const service = withPin(new (UserService as any)(prisma, {} as any) as UserService, pin);
    return { service, u };
  }

  it('off : sans ancien PIN → changé (comportement actuel)', async () => {
    setMode(undefined);
    const { service, u } = await build('1234');
    const before = u.transactionPin;
    await service.updateTransactionPin('u1', '5678');
    expect(u.transactionPin).not.toBe(before);
  });

  it('enforce : sans ancien PIN → refusé, PIN inchangé', async () => {
    setMode('enforce');
    const { service, u } = await build('1234');
    const before = u.transactionPin;
    await expect(service.updateTransactionPin('u1', '5678')).rejects.toBeInstanceOf(BadRequestException);
    expect(u.transactionPin).toBe(before);
  });

  it('enforce : mauvais ancien PIN → refusé, PIN inchangé', async () => {
    setMode('enforce');
    const { service, u } = await build('1234');
    const before = u.transactionPin;
    await expect(service.updateTransactionPin('u1', '5678', '0000')).rejects.toThrow('Ansyen kòd PIN ou a enkòrèk.');
    expect(u.transactionPin).toBe(before);
  });

  it('enforce : bon ancien PIN → changé', async () => {
    setMode('enforce');
    const { service, u } = await build('1234');
    const before = u.transactionPin;
    const res = await service.updateTransactionPin('u1', '5678', '1234');
    expect(res.message).toBe('PIN tranzaksyon ou mete ajou ak siksè!');
    expect(u.transactionPin).not.toBe(before);
  });

  it('enforce : premier PIN (aucun existant) → créé sans ancien PIN', async () => {
    setMode('enforce');
    const { service, u } = await build(null);
    await service.updateTransactionPin('u1', '5678');
    expect(u.transactionPin).not.toBeNull();
  });
});

describe('Routes qui exigeaient déjà le PIN — maintenant avec compteur et blocage (tous modes)', () => {
  it('VOYE /wallet/transfer-p2p : faux PIN → message existant ; 5 échecs → bloqué', async () => {
    setMode(undefined); // même en "off"
    const sender = await memUser('u1', '1234');
    const { table } = memUserTable([sender]);
    const prisma: any = { user: table, wallet: { findUnique: jest.fn().mockRejectedValue(new Error('PAST_PIN')) } };
    const pin = new TransactionPinService(prisma);
    const kyc = { assertApproved: jest.fn().mockResolvedValue(undefined) };
    const wallet = withPin(new (WalletService as any)(prisma, {} as any, kyc as any) as WalletService, pin);
    for (let i = 0; i < 4; i++) {
      await expect(wallet.transferP2P('u1', 'x@y.co', 100, '0000')).rejects.toThrow('Kòd PIN sekirite a enkòrèk. Tranzaksyon bloke!');
    }
    await expect(wallet.transferP2P('u1', 'x@y.co', 100, '0000')).rejects.toBeInstanceOf(PinLockedException);
    await expect(wallet.transferP2P('u1', 'x@y.co', 100, '1234')).rejects.toBeInstanceOf(PinLockedException);
  });

  it('VOYE : bon PIN → l’opération continue après l’étape PIN', async () => {
    const sender = await memUser('u1', '1234');
    const { table } = memUserTable([sender]);
    const prisma: any = { user: table, wallet: { findUnique: jest.fn().mockRejectedValue(new Error('PAST_PIN')) } };
    const wallet = withPin(new (WalletService as any)(prisma, {} as any, { assertApproved: jest.fn() } as any) as WalletService, new TransactionPinService(prisma));
    await expect(wallet.transferP2P('u1', 'x@y.co', 100, '1234')).rejects.toThrow('PAST_PIN');
  });

  function agentsSetup(client: any) {
    const agentUser = { id: 'agent-u', email: 'agent@test.local', transactionPin: null, pinFailedAttempts: 0, pinLockedUntil: null };
    const { table } = memUserTable([client, agentUser as any]);
    const prisma: any = {
      user: table,
      agent: { findUnique: jest.fn().mockResolvedValue({ id: 'agent-1', status: 'ACTIVE', wallet: { agentId: 'agent-1' } }) },
      wallet: { findUnique: jest.fn().mockRejectedValue(new Error('PAST_PIN')) },
      $transaction: jest.fn().mockRejectedValue(new Error('PAST_PIN')),
    };
    return withPin(new (AgentsService as any)(prisma, {} as any) as AgentsService, new TransactionPinService(prisma));
  }

  it('withdraw-user (agent) : la force brute sur le PIN d’un client s’arrête après 5 essais', async () => {
    setMode(undefined);
    const client = await memUser('client-1', '4821', 'client@test.local');
    const agents = agentsSetup(client);
    const dto = (userPin: string) => ({ email: 'client@test.local', userPin, amount: 500 }) as any;
    let wrong = 0;
    let locked = false;
    for (let guess = 0; guess < 10_000 && !locked; guess++) {
      const g = String(guess).padStart(4, '0');
      if (g === '4821') continue;
      const err = await agents.withdrawForUser('agent-u', dto(g)).catch((e) => e);
      if (err instanceof PinLockedException) locked = true;
      else { expect(err.message).toBe('PIN kliyan an enkòrèk.'); wrong++; }
    }
    expect(locked).toBe(true);
    expect(wrong).toBe(4); // 4 refus « enkòrèk » puis le 5e déclenche le blocage
    // Même le bon PIN est refusé pendant le blocage.
    await expect(agents.withdrawForUser('agent-u', dto('4821'))).rejects.toBeInstanceOf(PinLockedException);
  });

  it('withdraw-user (agent) : bon PIN client → l’opération continue après l’étape PIN', async () => {
    const client = await memUser('client-1', '4821', 'client@test.local');
    const agents = agentsSetup(client);
    const err = await agents.withdrawForUser('agent-u', { email: 'client@test.local', userPin: '4821', amount: 500 } as any).catch((e) => e);
    expect(err).not.toBeInstanceOf(PinLockedException);
    expect(err.message).not.toBe('PIN kliyan an enkòrèk.');
  });

  it('Business withdraw : faux PIN → message existant « Retrè bloke! » et compté', async () => {
    const owner = await memUser('u1', '1234');
    const { table } = memUserTable([owner]);
    const prisma: any = { user: table, business: { findUnique: jest.fn().mockRejectedValue(new Error('PAST_PIN')) } };
    const business = withPin(new (BusinessService as any)(prisma, {} as any, {} as any) as BusinessService, new TransactionPinService(prisma));
    jest.spyOn(business as any, 'assertMember').mockResolvedValue(undefined);
    await expect(business.withdraw('u1', 'b1', { pin: '0000', amount: 100 } as any)).rejects.toThrow('Kòd PIN sekirite a enkòrèk. Retrè bloke!');
    expect(owner.pinFailedAttempts).toBe(1);
    await expect(business.withdraw('u1', 'b1', { pin: '1234', amount: 100 } as any)).rejects.toThrow('PAST_PIN');
    expect(owner.pinFailedAttempts).toBe(0);
  });
});

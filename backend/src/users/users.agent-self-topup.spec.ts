import { GoneException, HttpStatus } from '@nestjs/common';
import { UserService, AGENT_SELF_TOPUP_CLOSED_MESSAGE } from './users.service';

// Odit sekirite n°1 — POST /user/agent/topup fèmen pa defo (410).
function build() {
  const tx = {
    agent: {
      findUnique: jest.fn().mockResolvedValue({ id: 'agent-1', wallet: { id: 'aw-1' } }),
      update: jest.fn().mockResolvedValue({}),
    },
    agentWallet: { update: jest.fn().mockResolvedValue({ balance: 1500 }) },
  };
  const prisma = { $transaction: jest.fn((fn: any) => fn(tx)) };
  const service = new UserService(prisma as any, {} as any);
  return { service, prisma, tx };
}

describe('UserService.agentSelfTopup — fermé par défaut (audit n°1)', () => {
  const original = process.env.AGENT_SELF_TOPUP_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.AGENT_SELF_TOPUP_ENABLED;
    else process.env.AGENT_SELF_TOPUP_ENABLED = original;
  });

  it.each([[undefined], [''], ['false'], ['TRUE'], ['1'], ['yes'], [' true']])(
    'AGENT_SELF_TOPUP_ENABLED=%p → 410 « Fonksyon sa a fèmen », aucune écriture en base',
    async (value) => {
      if (value === undefined) delete process.env.AGENT_SELF_TOPUP_ENABLED;
      else process.env.AGENT_SELF_TOPUP_ENABLED = value as string;
      const { service, prisma, tx } = build();
      const err = await service.agentSelfTopup('user-1', 1000).catch((e) => e);
      expect(err).toBeInstanceOf(GoneException);
      expect(err.getStatus()).toBe(HttpStatus.GONE);
      expect(err.message).toBe(AGENT_SELF_TOPUP_CLOSED_MESSAGE);
      expect(AGENT_SELF_TOPUP_CLOSED_MESSAGE).toBe('Fonksyon sa a fèmen');
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tx.agentWallet.update).not.toHaveBeenCalled();
    },
  );

  it('AGENT_SELF_TOPUP_ENABLED="true" exactement → comportement historique conservé', async () => {
    process.env.AGENT_SELF_TOPUP_ENABLED = 'true';
    const { service, tx } = build();
    const res = await service.agentSelfTopup('user-1', 1000);
    expect(res).toEqual(expect.objectContaining({ success: true, newBalance: 1500 }));
    expect(tx.agentWallet.update).toHaveBeenCalledWith({
      where: { id: 'aw-1' },
      data: { balance: { increment: 1000 } },
    });
  });
});

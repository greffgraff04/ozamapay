import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AgentAdminController } from './agent-admin.controller';
import { AdminOrSuperAdminGuard } from './admin-or-super-admin.guard';
import { AdminService } from './admin.service';

// Odit sekirite n°10 — apwobasyon likidite : ADMIN/SUPER_ADMIN sèlman, e
// pa janm pwòp demand pa w.
function ctx(role?: string): ExecutionContext {
  return { switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }) } as any;
}

describe('AdminOrSuperAdminGuard', () => {
  const guard = new AdminOrSuperAdminGuard();
  it.each([['AGENT'], ['SUPPORT'], ['USER'], ['COO'], [undefined]])('rôle %p → 403', (role) => {
    expect(() => guard.canActivate(ctx(role as any))).toThrow(ForbiddenException);
  });
  it.each([['ADMIN'], ['SUPER_ADMIN']])('rôle %p → autorisé', (role) => {
    expect(guard.canActivate(ctx(role))).toBe(true);
  });

  it('est appliqué sur la route approve (et seulement elle)', () => {
    const approveGuards = Reflect.getMetadata(GUARDS_METADATA, AgentAdminController.prototype.approveLiquidityRequest) || [];
    expect(approveGuards).toContain(AdminOrSuperAdminGuard);
    const rejectGuards = Reflect.getMetadata(GUARDS_METADATA, AgentAdminController.prototype.rejectLiquidityRequest) || [];
    expect(rejectGuards).not.toContain(AdminOrSuperAdminGuard);
  });

  it('le contrôleur transmet l’identité de l’admin au service', async () => {
    const adminService = { approveLiquidityRequest: jest.fn().mockResolvedValue({ ok: true }) };
    const controller = new AgentAdminController(adminService as any);
    await controller.approveLiquidityRequest('lr-1', { adminNote: 'ok' } as any, { user: { id: 'admin-1' } });
    expect(adminService.approveLiquidityRequest).toHaveBeenCalledWith('lr-1', 'ok', 'admin-1');
  });
});

function buildService(request: any, balance = 1000) {
  const tx = {
    liquidityRequest: {
      findUnique: jest.fn().mockResolvedValue(request),
      update: jest.fn().mockResolvedValue({ ...request, status: 'APPROVED' }),
    },
    agentWallet: {
      findUnique: jest.fn().mockResolvedValue({ agentId: 'agent-1', balance }),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const prisma = { $transaction: jest.fn((fn: any) => fn(tx)) };
  const service = new AdminService(prisma as any, {} as any, {} as any);
  return { service, tx };
}

describe('AdminService.approveLiquidityRequest', () => {
  const request = { id: 'lr-1', agentId: 'agent-1', amount: 500, status: 'PENDING', agent: { userId: 'agent-user-1' } };

  it('un admin qui est lui-même le demandeur → 403, aucun débit', async () => {
    const { service, tx } = buildService(request);
    await expect(service.approveLiquidityRequest('lr-1', undefined, 'agent-user-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.agentWallet.update).not.toHaveBeenCalled();
    expect(tx.liquidityRequest.update).not.toHaveBeenCalled();
  });

  it('sans identité d’approbateur → 403', async () => {
    const { service, tx } = buildService(request);
    await expect(service.approveLiquidityRequest('lr-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.agentWallet.update).not.toHaveBeenCalled();
  });

  it('un autre admin → approbation normale (débit + statut APPROVED)', async () => {
    const { service, tx } = buildService(request);
    const res = await service.approveLiquidityRequest('lr-1', 'payé', 'admin-1');
    expect(tx.agentWallet.update).toHaveBeenCalledWith({ where: { agentId: 'agent-1' }, data: { balance: { decrement: 500 } } });
    expect(tx.liquidityRequest.update).toHaveBeenCalledWith({ where: { id: 'lr-1' }, data: { status: 'APPROVED', adminNote: 'payé' } });
    expect(res.status).toBe('APPROVED');
  });
});

import { BadRequestException } from '@nestjs/common';
import { AuthService } from './auth.service';

// Odit sekirite n°3 — validasyon strik (endepandan de VALIDATION_MODE),
// kòd ki ekspire e ki sèvi YON sèl fwa.
const TOKEN = 'a'.repeat(32) + '0123456789abcdef0123456789abcdef';

function build(user: any = {
  id: 'u1',
  email: 'client@ozama.test',
  resetPasswordToken: TOKEN,
  resetPasswordExpires: new Date(Date.now() + 30 * 60_000),
}) {
  const prisma = {
    user: {
      findFirst: jest.fn().mockResolvedValue(user),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn(),
    },
  };
  const service = new AuthService(prisma as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  return { service, prisma };
}

describe('AuthService.resetPassword — entrées refusées (audit n°3)', () => {
  it.each([
    ['objet Prisma {not:""}', { not: '' }],
    ['objet {contains}', { contains: 'a' }],
    ['tableau', [TOKEN]],
    ['nombre', 123],
    ['booléen', true],
    ['trop court', 'abc123'],
    ['non hexadécimal', 'z'.repeat(64)],
    ['65 caractères', TOKEN + 'a'],
  ])('token = %s → 400, la base n’est jamais interrogée', async (_l, token) => {
    const { service, prisma } = build();
    await expect(service.resetPassword(token as any, 'Nouveau123')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it.each([[undefined], [null], ['']])('token absent (%p) → 400 « obligatwa »', async (token) => {
    const { service, prisma } = build();
    await expect(service.resetPassword(token as any, 'Nouveau123')).rejects.toThrow('Token ak nouvo modpas obligatwa');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    ['objet', { length: 10 }],
    ['nombre', 12345678],
    ['trop court', '12345'],
    ['trop long', 'x'.repeat(129)],
  ])('newPassword = %s → 400', async (_l, pwd) => {
    const { service, prisma } = build();
    await expect(service.resetPassword(TOKEN, pwd as any)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('email fourni mais différent du compte du code → 400, rien modifié', async () => {
    const { service, prisma } = build();
    await expect(service.resetPassword(TOKEN, 'Nouveau123', 'pirate@evil.test')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('email non-texte → 400', async () => {
    const { service } = build();
    await expect(service.resetPassword(TOKEN, 'Nouveau123', { not: '' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('code expiré → 400 « ekspire », rien modifié', async () => {
    const { service, prisma } = build({
      id: 'u1', email: 'client@ozama.test', resetPasswordToken: TOKEN,
      resetPasswordExpires: new Date(Date.now() - 1000),
    });
    await expect(service.resetPassword(TOKEN, 'Nouveau123')).rejects.toThrow('ekspire');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('code inconnu → 400', async () => {
    const { service } = build(null);
    await expect(service.resetPassword(TOKEN, 'Nouveau123')).rejects.toThrow('Token la pa valid');
  });

  it('usage unique : si le code a déjà été consommé entre-temps (count=0) → 400', async () => {
    const { service, prisma } = build();
    prisma.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.resetPassword(TOKEN, 'Nouveau123')).rejects.toThrow('Token la pa valid');
  });
});

describe('AuthService.resetPassword — cas normal inchangé', () => {
  it('{token, newPassword} comme la webapp et l’app → succès, code effacé atomiquement', async () => {
    const { service, prisma } = build();
    const res = await service.resetPassword(TOKEN, 'Nouveau123');
    expect(res.message).toMatch(/Modpas ou chanje/);
    expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { resetPasswordToken: TOKEN } });
    const call = prisma.user.updateMany.mock.calls[0][0];
    expect(call.where).toEqual(expect.objectContaining({ id: 'u1', resetPasswordToken: TOKEN }));
    expect(call.where.resetPasswordExpires.gt).toBeInstanceOf(Date);
    expect(call.data.resetPasswordToken).toBeNull();
    expect(call.data.resetPasswordExpires).toBeNull();
    expect(typeof call.data.password).toBe('string');
    expect(call.data.password).not.toBe('Nouveau123');
  });

  it('token collé avec espaces / majuscules (app mobile) → accepté', async () => {
    const { service, prisma } = build();
    await service.resetPassword(`  ${TOKEN.toUpperCase()}\n`, 'Nouveau123');
    expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { resetPasswordToken: TOKEN } });
  });

  it('email cohérent (casse différente) → accepté', async () => {
    const { service } = build();
    await expect(service.resetPassword(TOKEN, 'Nouveau123', 'Client@Ozama.test')).resolves.toBeDefined();
  });
});

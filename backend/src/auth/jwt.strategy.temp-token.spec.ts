import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { JwtStrategy } from './jwt.strategy';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';
import { isTemporaryTokenPayload } from './token-kind';

// Odit sekirite n°2 — jeton tanporè (2FA / OTP / "pending") JANM aksepte kòm
// jeton konplè ; jeton nòmal yo pa chanje.
const SECRET = 'test-secret-security-criticals';

function buildStrategy() {
  process.env.JWT_SECRET = SECRET;
  const user = { id: 'u1', email: 'a@b.co', role: 'ADMIN', name: 'A', isSuspended: false, wallet: null, kyc: null };
  const prisma = { user: { findUnique: jest.fn().mockResolvedValue(user) } };
  const blacklist = { has: jest.fn().mockResolvedValue(false) };
  const strategy = new JwtStrategy(prisma as any, blacklist as any);
  return { strategy, prisma };
}

function buildAuthService(jwt: JwtService) {
  return new AuthService({} as any, jwt as any, {} as any, {} as any, {} as any, {} as any, {} as any);
}

describe('isTemporaryTokenPayload', () => {
  it.each([
    [{ sub: 'u1', is2FATemp: true }],
    [{ sub: 'u1', purpose: 'device_challenge' }],
    [{ sub: 'u1', purpose: 'phone_change_challenge' }],
    [{ sub: 'u1', purpose: 'anything_pending' }],
    [{ sub: 'u1', is2FATemp: 'yes' }],
  ])('%p → temporaire', (p) => expect(isTemporaryTokenPayload(p)).toBe(true));

  it.each([
    [{ sub: 'u1', email: 'a@b.co', role: 'USER', isMaster: false, jti: 'j' }],
    [{ sub: 'u1', email: 'a@b.co', role: 'USER', isMaster: false, jti: 'j', sid: 's' }],
    [{ sub: 'u1', is2FATemp: false }],
  ])('%p → jeton normal', (p) => expect(isTemporaryTokenPayload(p)).toBe(false));
});

describe('JwtStrategy.validate — refuse les jetons temporaires (audit n°2)', () => {
  const jwt = new JwtService({ secret: SECRET });

  it('jeton 2FA admin temporaire (is2FATemp) → 401, aucune lecture en base', async () => {
    const { strategy, prisma } = buildStrategy();
    const payload = jwt.decode(
      jwt.sign({ sub: 'u1', email: 'a@b.co', role: 'ADMIN', is2FATemp: true }, { expiresIn: '15m' }),
    ) as any;
    await expect(strategy.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('jeton de défi « nouvel appareil » (vrai signChallengeToken) → 401', async () => {
    const { strategy } = buildStrategy();
    const token = buildAuthService(jwt).signChallengeToken('u1', { deviceId: 'd1', deviceName: 'X', platform: 'ios' } as any);
    await expect(strategy.validate(jwt.decode(token) as any)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('jeton de changement de téléphone (purpose phone_change_challenge) → 401', async () => {
    const { strategy } = buildStrategy();
    const payload = jwt.decode(jwt.sign({ sub: 'u1', purpose: 'phone_change_challenge', newPhone: '+509' })) as any;
    await expect(strategy.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('jeton normal (vrai signToken) → accepté comme avant', async () => {
    const { strategy } = buildStrategy();
    const token = buildAuthService(jwt).signToken('u1', 'a@b.co', 'ADMIN');
    const res = await strategy.validate(jwt.decode(token) as any);
    expect(res).toEqual(expect.objectContaining({ id: 'u1', role: 'ADMIN' }));
  });

  it('jeton de session mobile (sid) → accepté comme avant', async () => {
    const { strategy } = buildStrategy();
    const payload = jwt.decode(
      jwt.sign({ sub: 'u1', email: 'a@b.co', role: 'USER', isMaster: false, jti: 'j1', sid: 's1' }),
    ) as any;
    const res = await strategy.validate(payload);
    expect(res).toEqual(expect.objectContaining({ id: 'u1', sid: 's1' }));
  });
});

describe('Les routes de vérification dédiées acceptent toujours leur jeton temporaire', () => {
  const jwt = new JwtService({ secret: SECRET });

  it('verifyChallengeToken accepte le jeton de défi appareil (flux OTP nouvel appareil intact)', async () => {
    const auth = buildAuthService(jwt);
    (auth as any).tokenBlacklist = { has: jest.fn().mockResolvedValue(false) };
    const token = auth.signChallengeToken('u1', { deviceId: 'd1', deviceName: 'X', platform: 'ios' } as any);
    const res = await auth.verifyChallengeToken(token);
    expect(res.userId).toBe('u1');
  });

  it('OtpService — chemin Bearer (REGISTER webapp / DELETE_ACCOUNT) : jeton normal OK, jeton temporaire refusé', () => {
    const otp = new OtpService({} as any, {} as any, {} as any, jwt as any);
    const normal = jwt.sign({ sub: 'u1', email: 'a@b.co', role: 'USER', jti: 'j' });
    expect((otp as any).resolveBearerIdentity(`Bearer ${normal}`)).toEqual({ userId: 'u1' });
    const temp2fa = jwt.sign({ sub: 'u1', is2FATemp: true });
    expect(() => (otp as any).resolveBearerIdentity(`Bearer ${temp2fa}`)).toThrow(UnauthorizedException);
    const device = jwt.sign({ sub: 'u1', purpose: 'device_challenge' });
    expect(() => (otp as any).resolveBearerIdentity(`Bearer ${device}`)).toThrow(UnauthorizedException);
  });
});

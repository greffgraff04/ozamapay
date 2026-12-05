import { HttpStatus } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import {
  PinResetService,
  PIN_RESET_SENT_MESSAGE,
  PIN_RESET_TOO_MANY_REQUESTS_MESSAGE,
  PIN_RESET_NO_CODE_MESSAGE,
  PIN_RESET_EXPIRED_MESSAGE,
  PIN_RESET_WRONG_CODE_MESSAGE,
  PIN_RESET_CODE_BURNED_MESSAGE,
  PIN_RESET_SUCCESS_MESSAGE,
  PIN_RESET_CODE_TTL_MS,
} from './pin-reset.service';
import { TransactionPinService, PinLockedException } from './transaction-pin.service';
import { memUser, memUserTable } from './pin-test-helpers';
import { UserController } from '../../users/users.controller';
import { MailService } from '../../mail/mail.service';

// Sekirite lo 3B — "PIN oublié". Baz simile an memwa ki respekte kondisyon
// WHERE yo (updateMany kondisyonèl = menm garanti ak UPDATE … WHERE Postgres).

type Otp = {
  id: string; userId: string; purpose: string; codeHash: string; attempts: number;
  maxAttempts: number; expiresAt: Date; consumedAt: Date | null; createdAt: Date;
};

function otpTable(rows: Otp[]) {
  const match = (o: Otp, w: any) =>
    (w.id === undefined || o.id === w.id) &&
    (w.userId === undefined || o.userId === w.userId) &&
    (w.purpose === undefined || o.purpose === w.purpose) &&
    (!('consumedAt' in w) || (w.consumedAt === null ? o.consumedAt === null : true)) &&
    (w.attempts?.lt === undefined || o.attempts < w.attempts.lt) &&
    (w.createdAt?.gte === undefined || o.createdAt.getTime() >= w.createdAt.gte.getTime());
  let seq = 0;
  return {
    count: async ({ where }: any) => rows.filter((o) => match(o, where)).length,
    create: async ({ data }: any) => {
      const o: Otp = { id: `otp-${++seq}`, attempts: 0, consumedAt: null, createdAt: new Date(), ...data };
      rows.push(o);
      return { ...o };
    },
    findFirst: async ({ where }: any) => {
      const r = rows.filter((o) => match(o, where)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
      return r[0] ? { ...r[0] } : null;
    },
    findUnique: async ({ where }: any) => {
      const o = rows.find((x) => x.id === where.id);
      return o ? { ...o } : null;
    },
    updateMany: async ({ where, data }: any) => {
      let count = 0;
      for (const o of rows) {
        if (!match(o, where)) continue;
        for (const [k, v] of Object.entries<any>(data)) {
          if (v && typeof v === 'object' && 'increment' in v) (o as any)[k] += v.increment;
          else (o as any)[k] = v;
        }
        count++;
      }
      return { count };
    },
  };
}

async function setup(pin: string | null = '1234') {
  const u = await memUser('u1', pin);
  (u as any).name = 'Jan Pyè';
  const { table } = memUserTable([u]);
  const otps: Otp[] = [];
  const prisma: any = { user: table, otpCode: otpTable(otps) };
  let lastCode = '';
  const mail = {
    sendOtpCode: jest.fn(async (_e: string, _n: string, code: string) => { lastCode = code; }),
    sendPinChangedAlert: jest.fn().mockResolvedValue(undefined),
  };
  const service = new PinResetService(prisma, mail as any);
  return { service, u, otps, mail, prisma, code: () => lastCode };
}

afterEach(() => jest.useRealTimers());

describe('POST /user/pin/forgot/request', () => {
  it('envoie un code 6 chiffres par email au titulaire, stocké hashé, 10 min, 5 essais', async () => {
    const { service, otps, mail, code } = await setup();
    const res = await service.requestCode('u1');
    expect(res).toEqual({ success: true, message: PIN_RESET_SENT_MESSAGE });
    expect(mail.sendOtpCode).toHaveBeenCalledWith('u1@test.local', 'Jan Pyè', expect.stringMatching(/^\d{6}$/), 'RESET_PIN');
    expect(otps).toHaveLength(1);
    expect(otps[0].purpose).toBe('RESET_PIN');
    expect(otps[0].codeHash).not.toBe(code());
    expect(await bcrypt.compare(code(), otps[0].codeHash)).toBe(true);
    expect(otps[0].maxAttempts).toBe(5);
    const ttl = otps[0].expiresAt.getTime() - otps[0].createdAt.getTime();
    expect(Math.abs(ttl - PIN_RESET_CODE_TTL_MS)).toBeLessThan(2000);
    expect(JSON.stringify(res)).not.toContain(code());
  });

  it('limite 3 demandes / heure / compte : la 4e → 429, aucun email', async () => {
    const { service, mail } = await setup();
    for (let i = 0; i < 3; i++) await service.requestCode('u1');
    const err = await service.requestCode('u1').catch((e) => e);
    expect(err.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(err.message).toBe(PIN_RESET_TOO_MANY_REQUESTS_MESSAGE);
    expect(mail.sendOtpCode).toHaveBeenCalledTimes(3);
  });

  it('après 1 heure, une nouvelle demande est de nouveau acceptée', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-05T10:00:00Z') });
    const { service } = await setup();
    for (let i = 0; i < 3; i++) await service.requestCode('u1');
    jest.setSystemTime(new Date('2026-12-05T11:00:01Z'));
    await expect(service.requestCode('u1')).resolves.toMatchObject({ success: true });
  });

  it('une nouvelle demande annule le code précédent', async () => {
    const { service, code } = await setup();
    await service.requestCode('u1');
    const first = code();
    await service.requestCode('u1');
    if (first !== code()) {
      await expect(service.confirm('u1', first, '5678')).rejects.toThrow(PIN_RESET_WRONG_CODE_MESSAGE);
    }
    await expect(service.confirm('u1', code(), '5678')).resolves.toMatchObject({ success: true });
  });

  it('la limite est par compte et par usage (n’affecte pas les autres OTP)', async () => {
    const { service, otps } = await setup();
    for (let i = 0; i < 5; i++) {
      otps.push({ id: `o${i}`, userId: 'u1', purpose: 'NEW_DEVICE', codeHash: 'x', attempts: 0, maxAttempts: 5, expiresAt: new Date(Date.now() + 1e6), consumedAt: null, createdAt: new Date() });
    }
    await expect(service.requestCode('u1')).resolves.toMatchObject({ success: true });
  });
});

describe('POST /user/pin/forgot/confirm', () => {
  it('bon code + nouveau PIN → PIN enregistré (hash), message créole, alerte email', async () => {
    const { service, u, mail, code } = await setup('1234');
    await service.requestCode('u1');
    const res = await service.confirm('u1', code(), '567890');
    expect(res).toEqual({ success: true, message: PIN_RESET_SUCCESS_MESSAGE });
    expect(u.transactionPin).not.toBe('567890');
    expect(await bcrypt.compare('567890', u.transactionPin!)).toBe(true);
    expect(mail.sendPinChangedAlert).toHaveBeenCalledWith('u1@test.local', 'Jan Pyè', expect.any(Date));
  });

  it('code réutilisé → refusé, PIN inchangé', async () => {
    const { service, u, code } = await setup();
    await service.requestCode('u1');
    const c = code();
    await service.confirm('u1', c, '5678');
    const after = u.transactionPin;
    await expect(service.confirm('u1', c, '9999')).rejects.toThrow(PIN_RESET_NO_CODE_MESSAGE);
    expect(u.transactionPin).toBe(after);
  });

  it('code expiré (après 10 min) → refusé, PIN inchangé', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-05T10:00:00Z') });
    const { service, u, code } = await setup();
    await service.requestCode('u1');
    const before = u.transactionPin;
    jest.setSystemTime(new Date('2026-12-05T10:10:01Z'));
    await expect(service.confirm('u1', code(), '5678')).rejects.toThrow(PIN_RESET_EXPIRED_MESSAGE);
    expect(u.transactionPin).toBe(before);
  });

  it('sans demande préalable → refusé', async () => {
    const { service } = await setup();
    await expect(service.confirm('u1', '123456', '5678')).rejects.toThrow(PIN_RESET_NO_CODE_MESSAGE);
  });

  it('5 codes faux → le code est invalidé ; même le bon code est ensuite refusé', async () => {
    const { service, u, otps, code } = await setup();
    await service.requestCode('u1');
    const good = code();
    const wrong = good === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) {
      await expect(service.confirm('u1', wrong, '5678')).rejects.toThrow(PIN_RESET_WRONG_CODE_MESSAGE);
    }
    await expect(service.confirm('u1', wrong, '5678')).rejects.toThrow(PIN_RESET_CODE_BURNED_MESSAGE);
    expect(otps[0].consumedAt).not.toBeNull();
    const before = u.transactionPin;
    await expect(service.confirm('u1', good, '5678')).rejects.toThrow(PIN_RESET_NO_CODE_MESSAGE);
    expect(u.transactionPin).toBe(before);
  });

  it('20 codes faux en parallèle → au plus 5 essais comptés, code invalidé', async () => {
    const { service, otps, code } = await setup();
    await service.requestCode('u1');
    const good = code();
    const guesses = Array.from({ length: 20 }, (_, i) => String(i).padStart(6, '0')).filter((g) => g !== good);
    const results = await Promise.allSettled(guesses.map((g) => service.confirm('u1', g, '5678')));
    const msgs = results.map((r) => (r as PromiseRejectedResult).reason?.message);
    // Seulement les essais qui ont obtenu une place sont réellement comparés
    // (« enkòrèk » / « anile ») ; tous les autres sont refusés sans comparaison.
    const compared = msgs.filter((m) => m === PIN_RESET_WRONG_CODE_MESSAGE || m === PIN_RESET_CODE_BURNED_MESSAGE).length;
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(compared).toBeLessThanOrEqual(5);
    expect(otps[0].attempts).toBeLessThanOrEqual(5);
    expect(otps[0].consumedAt).not.toBeNull();
  });

  it('nouveau PIN au mauvais format → refusé avant toute consommation du code', async () => {
    const { service, otps, code } = await setup();
    await service.requestCode('u1');
    for (const bad of ['123', '1234567', 'abcd']) {
      await expect(service.confirm('u1', code(), bad)).rejects.toThrow('PIN nan dwe gen ant 4 a 6 chif');
    }
    expect(otps[0].attempts).toBe(0);
    expect(otps[0].consumedAt).toBeNull();
  });

  it('un code d’un autre compte ne marche pas', async () => {
    const a = await memUser('a', '1111');
    const b = await memUser('b', '2222');
    const { table } = memUserTable([a, b]);
    const otps: Otp[] = [];
    let last = '';
    const mail = { sendOtpCode: jest.fn(async (_e: any, _n: any, c: string) => { last = c; }), sendPinChangedAlert: jest.fn() };
    const service = new PinResetService({ user: table, otpCode: otpTable(otps) } as any, mail as any);
    await service.requestCode('a');
    await expect(service.confirm('b', last, '5678')).rejects.toThrow(PIN_RESET_NO_CODE_MESSAGE);
  });

  it('l’échec de l’email d’alerte ne fait pas échouer la réinitialisation', async () => {
    const { service, mail, code } = await setup();
    mail.sendPinChangedAlert.mockRejectedValue(new Error('smtp down'));
    await service.requestCode('u1');
    await expect(service.confirm('u1', code(), '5678')).resolves.toMatchObject({ success: true });
  });
});

describe('Levée du blocage PIN (lot 3) par « PIN oublié »', () => {
  it('compte bloqué après 5 PIN faux → reset → compteur à 0, blocage levé, nouveau PIN accepté', async () => {
    const { service, u, prisma, code } = await setup('1234');
    const pin = new TransactionPinService(prisma);
    for (let i = 0; i < 5; i++) await pin.verifyRequiredPin('u1', '0000').catch(() => undefined);
    expect(u.pinLockedUntil).not.toBeNull();
    await expect(pin.verifyRequiredPin('u1', '1234')).rejects.toBeInstanceOf(PinLockedException);

    await service.requestCode('u1');
    await service.confirm('u1', code(), '4321');
    expect(u.pinFailedAttempts).toBe(0);
    expect(u.pinLockedUntil).toBeNull();
    await expect(pin.verifyRequiredPin('u1', '4321')).resolves.toBeUndefined();
    await expect(pin.verifyRequiredPin('u1', '1234')).rejects.toThrow('Kòd PIN sekirite a enkòrèk');
  });

  it('client sans PIN (jamais créé) → la réinitialisation crée son PIN', async () => {
    const { service, u, code } = await setup(null);
    await service.requestCode('u1');
    await service.confirm('u1', code(), '2468');
    expect(await bcrypt.compare('2468', u.transactionPin!)).toBe(true);
  });
});

describe('Alerte email après changement normal /user/change-pin', () => {
  it('change-pin réussi → email « Kòd PIN ou a chanje » au titulaire', async () => {
    const { service, mail } = await setup();
    const userService = { updateTransactionPin: jest.fn().mockResolvedValue({ success: true, message: 'PIN tranzaksyon ou mete ajou ak siksè!' }) };
    const controller = new UserController(userService as any, {} as any, service);
    const res = await controller.changePin({ user: { id: 'u1' } }, { newPin: '5678', oldPin: '1234' } as any);
    expect(res.message).toBe('PIN tranzaksyon ou mete ajou ak siksè!'); // texte existant inchangé
    expect(mail.sendPinChangedAlert).toHaveBeenCalledWith('u1@test.local', 'Jan Pyè', expect.any(Date));
  });

  it('change-pin refusé → aucun email d’alerte', async () => {
    const { service, mail } = await setup();
    const userService = { updateTransactionPin: jest.fn().mockRejectedValue(new Error('Ansyen kòd PIN ou a enkòrèk.')) };
    const controller = new UserController(userService as any, {} as any, service);
    await expect(controller.changePin({ user: { id: 'u1' } }, { newPin: '5678' } as any)).rejects.toThrow();
    expect(mail.sendPinChangedAlert).not.toHaveBeenCalled();
  });

  it('les routes forgot passent l’identifiant du compte connecté (jamais un id du corps)', async () => {
    const { service } = await setup();
    const spyReq = jest.spyOn(service, 'requestCode').mockResolvedValue({ success: true, message: 'x' });
    const spyConf = jest.spyOn(service, 'confirm').mockResolvedValue({ success: true, message: 'x' });
    const controller = new UserController({} as any, {} as any, service);
    await controller.requestPinReset({ user: { id: 'u1' } });
    await controller.confirmPinReset({ user: { id: 'u1' } }, { code: '123456', newPin: '5678', userId: 'other' } as any);
    expect(spyReq).toHaveBeenCalledWith('u1');
    expect(spyConf).toHaveBeenCalledWith('u1', '123456', '5678');
  });
});

describe('Email d’alerte — contenu', () => {
  it('texte créole, WhatsApp +509 3191 9991, aucun nom de fournisseur', async () => {
    const mail = Object.create(MailService.prototype);
    const sent: any[] = [];
    (mail as any).send = async (to: string, subject: string, html: string) => { sent.push({ to, subject, html }); };
    await mail.sendPinChangedAlert('c@test.local', 'Mari', new Date('2026-12-05T15:00:00Z'));
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('c@test.local');
    expect(sent[0].subject).toContain('Kòd PIN ou a chanje');
    expect(sent[0].html).toContain('Kòd PIN ou a chanje');
    expect(sent[0].html).toContain('Si se pa ou, kontakte nou sou WhatsApp +509 3191 9991');
    expect(sent[0].html).not.toMatch(/brevo|hostinger|sendinblue|strowallet|bsicards|sumsub|neon|render/i);
  });
});

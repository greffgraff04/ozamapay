import { BadRequestException, HttpStatus } from '@nestjs/common';
import {
  TransactionPinService,
  PinLockedException,
  PIN_WRONG_MESSAGE,
  PIN_REQUIRED_MESSAGE,
  OLD_PIN_REQUIRED_MESSAGE,
  OLD_PIN_WRONG_MESSAGE,
  PIN_LOCK_DURATION_MS,
  getPinEnforcementMode,
} from './transaction-pin.service';
import { memUser, memUserTable, MemUser } from './pin-test-helpers';

// Odit sekirite lo 3 (n°7, 8, 9).

async function build(pin: string | null = '1234') {
  const u = await memUser('u1', pin);
  const { table, pinReads } = memUserTable([u]);
  const prisma: any = { user: table };
  const service = new TransactionPinService(prisma);
  return { service, u, pinReads };
}

const ORIGINAL = process.env.PIN_SERVER_ENFORCEMENT;
function setMode(v: string | undefined) {
  if (v === undefined) delete process.env.PIN_SERVER_ENFORCEMENT;
  else process.env.PIN_SERVER_ENFORCEMENT = v;
}
afterEach(() => {
  setMode(ORIGINAL);
  jest.useRealTimers();
});

describe('getPinEnforcementMode', () => {
  it.each([
    [undefined, 'off'], ['', 'off'], ['OFF', 'off'], ['ENFORCE', 'off'], ['true', 'off'],
    ['off', 'off'], ['log', 'log'], ['enforce', 'enforce'],
  ])('%p → %p', (v, expected) => {
    setMode(v as any);
    expect(getPinEnforcementMode()).toBe(expected);
  });
});

describe('checkSensitiveOperation — interrupteur PIN_SERVER_ENFORCEMENT', () => {
  it('off (défaut) : aucun contrôle, même sans PIN ni avec un faux PIN', async () => {
    setMode(undefined);
    const { service, u, pinReads } = await build();
    await expect(service.checkSensitiveOperation('u1', undefined, 'WALLET_WITHDRAW')).resolves.toBeUndefined();
    await expect(service.checkSensitiveOperation('u1', '9999', 'WALLET_WITHDRAW')).resolves.toBeUndefined();
    expect(pinReads.count).toBe(0);
    expect(u.pinFailedAttempts).toBe(0);
  });

  it('log : sans PIN → passe et journalise', async () => {
    setMode('log');
    const { service } = await build();
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    await expect(service.checkSensitiveOperation('u1', undefined, 'CARD_CREATE')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('op=CARD_CREATE userId=u1 pin=ABSAN'));
  });

  it('log : faux PIN → passe, journalise, ne compte PAS d’échec', async () => {
    setMode('log');
    const { service, u } = await build();
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    for (let i = 0; i < 7; i++) await service.checkSensitiveOperation('u1', '9999', 'CONVERT');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('pin=ENKÒRÈK'));
    expect(u.pinFailedAttempts).toBe(0);
    expect(u.pinLockedUntil).toBeNull();
  });

  it('log : bon PIN → passe sans journal', async () => {
    setMode('log');
    const { service } = await build();
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    await service.checkSensitiveOperation('u1', '1234', 'CONVERT');
    expect(warn).not.toHaveBeenCalled();
  });

  it('enforce : sans PIN → 400 « obligatwa »', async () => {
    setMode('enforce');
    const { service } = await build();
    await expect(service.checkSensitiveOperation('u1', undefined, 'WALLET_WITHDRAW')).rejects.toThrow(PIN_REQUIRED_MESSAGE);
    await expect(service.checkSensitiveOperation('u1', '', 'WALLET_WITHDRAW')).rejects.toThrow(PIN_REQUIRED_MESSAGE);
  });

  it('enforce : faux PIN → 400 « enkòrèk » et compte 1 échec', async () => {
    setMode('enforce');
    const { service, u } = await build();
    const err = await service.checkSensitiveOperation('u1', '9999', 'WALLET_WITHDRAW').catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toBe(PIN_WRONG_MESSAGE);
    expect(u.pinFailedAttempts).toBe(1);
  });

  it('enforce : bon PIN → passe', async () => {
    setMode('enforce');
    const { service } = await build();
    await expect(service.checkSensitiveOperation('u1', '1234', 'WALLET_WITHDRAW')).resolves.toBeUndefined();
  });

  it('enforce : PIN au mauvais format (objet, nombre, 3 chiffres) → refusé comme incorrect', async () => {
    setMode('enforce');
    const { service } = await build();
    for (const bad of [{ not: '' }, 1234, '123', 'abcd']) {
      await expect(service.checkSensitiveOperation('u1', bad as any, 'X')).rejects.toThrow(PIN_WRONG_MESSAGE);
    }
  });

  it('enforce : client sans PIN défini → refusé (doit d’abord créer un PIN)', async () => {
    setMode('enforce');
    const { service } = await build(null);
    await expect(service.checkSensitiveOperation('u1', '1234', 'X')).rejects.toThrow(PIN_WRONG_MESSAGE);
  });
});

describe('Blocage après 5 PIN incorrects (toutes routes confondues)', () => {
  it('5 faux PIN → le 5e renvoie 429 « bloke », puis même le bon PIN est refusé', async () => {
    const { service, u } = await build();
    for (let i = 1; i <= 4; i++) {
      await expect(service.verifyRequiredPin('u1', '0000')).rejects.toThrow(PIN_WRONG_MESSAGE);
    }
    const fifth = await service.verifyRequiredPin('u1', '0000').catch((e) => e);
    expect(fifth).toBeInstanceOf(PinLockedException);
    expect(fifth.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(fifth.message).toMatch(/^Twòp kòd PIN enkòrèk\. .*30 minit/);
    expect(u.pinLockedUntil).not.toBeNull();

    const correctWhileLocked = await service.verifyRequiredPin('u1', '1234').catch((e) => e);
    expect(correctWhileLocked).toBeInstanceOf(PinLockedException);
  });

  it('le blocage obtenu sur VOYE / withdraw-user bloque aussi les opérations sous interrupteur (enforce)', async () => {
    setMode('enforce');
    const { service } = await build();
    for (let i = 0; i < 5; i++) await service.verifyRequiredPin('u1', '0000').catch(() => undefined);
    await expect(service.checkSensitiveOperation('u1', '1234', 'CARD_RECHARGE')).rejects.toBeInstanceOf(PinLockedException);
    await expect(service.checkSensitiveOperation('u1', undefined, 'CARD_RECHARGE')).rejects.toBeInstanceOf(PinLockedException);
  });

  it('après 30 minutes, le bon PIN repasse et le compteur repart à zéro', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-05T10:00:00Z') });
    const { service, u } = await build();
    for (let i = 0; i < 5; i++) await service.verifyRequiredPin('u1', '0000').catch(() => undefined);
    jest.setSystemTime(new Date(Date.now() + PIN_LOCK_DURATION_MS - 60_000));
    await expect(service.verifyRequiredPin('u1', '1234')).rejects.toBeInstanceOf(PinLockedException);
    jest.setSystemTime(new Date(Date.now() + 61_000));
    await expect(service.verifyRequiredPin('u1', '1234')).resolves.toBeUndefined();
    expect(u.pinFailedAttempts).toBe(0);
    expect(u.pinLockedUntil).toBeNull();
  });

  it('remise à zéro après un PIN correct : 4 faux + 1 bon + 4 faux → toujours pas bloqué', async () => {
    const { service, u } = await build();
    for (let i = 0; i < 4; i++) await service.verifyRequiredPin('u1', '0000').catch(() => undefined);
    await service.verifyRequiredPin('u1', '1234');
    expect(u.pinFailedAttempts).toBe(0);
    for (let i = 0; i < 4; i++) {
      await expect(service.verifyRequiredPin('u1', '0000')).rejects.toThrow(PIN_WRONG_MESSAGE);
    }
    expect(u.pinLockedUntil).toBeNull();
  });

  it('message existant de la route conservé (ex. « PIN kliyan an enkòrèk. »)', async () => {
    const { service } = await build();
    await expect(service.verifyRequiredPin('u1', '0000', 'PIN kliyan an enkòrèk.')).rejects.toThrow('PIN kliyan an enkòrèk.');
  });

  it('force brute en parallèle : 50 essais simultanés → au plus 5 PIN réellement comparés, compte bloqué', async () => {
    const { service, u, pinReads } = await build();
    const guesses = Array.from({ length: 50 }, (_, i) => String(1000 + i * 7).padStart(4, '0')).filter((g) => g !== '1234');
    const results = await Promise.allSettled(guesses.map((g) => service.verifyRequiredPin('u1', g)));
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(pinReads.count).toBeLessThanOrEqual(5);
    expect(u.pinLockedUntil).not.toBeNull();
  });

  it('le compteur est par compte : bloquer un client n’affecte pas un autre', async () => {
    const a = await memUser('a', '1111');
    const b = await memUser('b', '2222');
    const { table } = memUserTable([a, b]);
    const service = new TransactionPinService({ user: table } as any);
    for (let i = 0; i < 5; i++) await service.verifyRequiredPin('a', '0000').catch(() => undefined);
    await expect(service.verifyRequiredPin('b', '2222')).resolves.toBeUndefined();
  });
});

describe('checkPinChange — changement de PIN (audit n°8)', () => {
  it('premier PIN (aucun existant) → toujours autorisé, tous modes', async () => {
    for (const m of [undefined, 'log', 'enforce']) {
      setMode(m);
      const { service } = await build(null);
      await expect(service.checkPinChange('u1', false, undefined)).resolves.toBeUndefined();
    }
  });

  it('off : changement sans ancien PIN autorisé (comportement actuel)', async () => {
    setMode(undefined);
    const { service } = await build();
    await expect(service.checkPinChange('u1', true, undefined)).resolves.toBeUndefined();
  });

  it('log : sans ancien PIN → autorisé mais journalisé', async () => {
    setMode('log');
    const { service } = await build();
    const warn = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);
    await expect(service.checkPinChange('u1', true, undefined)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('op=CHANGE_PIN userId=u1 oldPin=ABSAN'));
  });

  it('enforce : sans ancien PIN → refusé', async () => {
    setMode('enforce');
    const { service } = await build();
    await expect(service.checkPinChange('u1', true, undefined)).rejects.toThrow(OLD_PIN_REQUIRED_MESSAGE);
  });

  it('enforce : mauvais ancien PIN → refusé et compté', async () => {
    setMode('enforce');
    const { service, u } = await build();
    await expect(service.checkPinChange('u1', true, '0000')).rejects.toThrow(OLD_PIN_WRONG_MESSAGE);
    expect(u.pinFailedAttempts).toBe(1);
  });

  it('enforce : bon ancien PIN → autorisé', async () => {
    setMode('enforce');
    const { service } = await build();
    await expect(service.checkPinChange('u1', true, '1234')).resolves.toBeUndefined();
  });

  it('enforce : compte bloqué → changement de PIN refusé même avec le bon ancien PIN', async () => {
    setMode('enforce');
    const { service } = await build();
    for (let i = 0; i < 5; i++) await service.verifyRequiredPin('u1', '0000').catch(() => undefined);
    await expect(service.checkPinChange('u1', true, '1234')).rejects.toBeInstanceOf(PinLockedException);
  });
});

export type { MemUser };

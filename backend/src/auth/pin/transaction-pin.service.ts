import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';

// 05/12/2026 — Odit sekirite lo 3 (HAUTE n°7, 8, 9).
//
// Yon sèl kote pou verifye PIN tranzaksyon an sou sèvè a (menm hash bcrypt ak
// VOYE), ak yon kontè echèk ki pataje ant TOUT wout sansib yo :
// 5 PIN enkòrèk → operasyon sansib yo bloke 30 minit ; yon PIN kòrèk remèt
// kontè a a zewo.
//
// Entèriptè PIN_SERVER_ENFORCEMENT (sèlman pou operasyon ki PA te mande PIN
// avan — retrè, kat, konvèsyon, kat kado, CVV, chanjman PIN) :
//   - "off" (defo, varyab absan oswa nenpòt lòt valè) : konpòtman aktyèl ;
//   - "log"     : pa janm bloke ; jounalize operasyon ki rive SAN PIN (pou
//                 mezire ki moun ki gen yon vye vèsyon app) ak PIN ki ta
//                 enkòrèk ;
//   - "enforce" : PIN obligatwa e kòrèk, sinon refize.
// Wout ki te DEJA egzije PIN (VOYE, retrè ajan pou kliyan, Business) kontinye
// egzije l nan tout mòd yo ; yo jwenn kontè/blokaj la anplis.

export type PinEnforcementMode = 'off' | 'log' | 'enforce';

export const PIN_MAX_FAILED_ATTEMPTS = 5;
export const PIN_LOCK_DURATION_MS = 30 * 60 * 1000;

export const PIN_WRONG_MESSAGE = 'Kòd PIN sekirite a enkòrèk. Tranzaksyon bloke!'; // menm tèks ak VOYE
export const PIN_REQUIRED_MESSAGE = 'Kòd PIN sekirite ou a obligatwa pou operasyon sa a.';
export const OLD_PIN_REQUIRED_MESSAGE = 'Antre ansyen kòd PIN ou a pou ka chanje l.';
export const OLD_PIN_WRONG_MESSAGE = 'Ansyen kòd PIN ou a enkòrèk.';

export function pinLockedMessage(minutesLeft: number): string {
  const m = Math.max(1, minutesLeft);
  return `Twòp kòd PIN enkòrèk. Pou sekirite ou, operasyon sansib yo bloke pou ${m} minit. Eseye ankò pita.`;
}

export function getPinEnforcementMode(): PinEnforcementMode {
  const v = process.env.PIN_SERVER_ENFORCEMENT;
  if (v === 'log' || v === 'enforce') return v;
  return 'off';
}

export class PinLockedException extends HttpException {
  constructor(minutesLeft: number) {
    super(pinLockedMessage(minutesLeft), HttpStatus.TOO_MANY_REQUESTS);
  }
}

const PIN_FORMAT = /^\d{4,6}$/;

@Injectable()
export class TransactionPinService {
  private readonly logger = new Logger('TransactionPin');

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Wout ki te DEJA egzije PIN (VOYE, retrè ajan pou kliyan, Business) :
   * PIN obligatwa nan TOUT mòd, ak kontè + blokaj. `wrongMessage` = tèks
   * egzistan wout la (pa chanje).
   */
  async verifyRequiredPin(userId: string, pin: unknown, wrongMessage: string = PIN_WRONG_MESSAGE): Promise<void> {
    await this.verifyWithCounter(userId, pin, wrongMessage);
  }

  /**
   * Operasyon sansib ki PA te mande PIN avan — pilote pa PIN_SERVER_ENFORCEMENT.
   */
  async checkSensitiveOperation(userId: string, pin: unknown, operation: string): Promise<void> {
    const mode = getPinEnforcementMode();
    if (mode === 'off') return;

    const provided = pin !== undefined && pin !== null && pin !== '';
    if (mode === 'log') {
      if (!provided) {
        this.logger.warn(`[PIN-LOG] op=${operation} userId=${userId} pin=ABSAN (vye kliyan ?)`);
        return;
      }
      // Verifye SAN konte e SAN bloke — mezi sèlman.
      const ok = await this.compareWithoutCounting(userId, pin);
      if (!ok) this.logger.warn(`[PIN-LOG] op=${operation} userId=${userId} pin=ENKÒRÈK (ta refize an mòd enforce)`);
      return;
    }

    // enforce
    await this.assertNotLocked(userId);
    if (!provided) throw new BadRequestException(PIN_REQUIRED_MESSAGE);
    await this.verifyWithCounter(userId, pin, PIN_WRONG_MESSAGE);
  }

  /**
   * Chanjman PIN (n°8) : ansyen PIN an egzije an mòd "enforce" (si itilizatè a
   * gen yon PIN deja). Premye fwa (pa gen PIN) → pa gen ansyen pou mande.
   */
  async checkPinChange(userId: string, hasExistingPin: boolean, oldPin: unknown): Promise<void> {
    if (!hasExistingPin) return;
    const mode = getPinEnforcementMode();
    if (mode === 'off') return;

    const provided = oldPin !== undefined && oldPin !== null && oldPin !== '';
    if (mode === 'log') {
      if (!provided) {
        this.logger.warn(`[PIN-LOG] op=CHANGE_PIN userId=${userId} oldPin=ABSAN (vye kliyan ?)`);
      } else if (!(await this.compareWithoutCounting(userId, oldPin))) {
        this.logger.warn(`[PIN-LOG] op=CHANGE_PIN userId=${userId} oldPin=ENKÒRÈK (ta refize an mòd enforce)`);
      }
      return;
    }

    await this.assertNotLocked(userId);
    if (!provided) throw new BadRequestException(OLD_PIN_REQUIRED_MESSAGE);
    await this.verifyWithCounter(userId, oldPin, OLD_PIN_WRONG_MESSAGE);
  }

  // ─── Entèn ─────────────────────────────────────────────────────────────

  private async assertNotLocked(userId: string): Promise<void> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { pinLockedUntil: true },
    });
    const until = u?.pinLockedUntil;
    if (until && until.getTime() > Date.now()) {
      throw new PinLockedException(Math.ceil((until.getTime() - Date.now()) / 60000));
    }
  }

  private async compareWithoutCounting(userId: string, pin: unknown): Promise<boolean> {
    if (typeof pin !== 'string' || !PIN_FORMAT.test(pin)) return false;
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { transactionPin: true } });
    return !!u?.transactionPin && (await bcrypt.compare(pin, u.transactionPin));
  }

  /**
   * Chak tantativ "rezève" yon plas AVAN konparezon bcrypt la (UPDATE
   * kondisyonèl atomik) : menm avèk anpil demann an menm tan, pa janm plis
   * pase PIN_MAX_FAILED_ATTEMPTS tantativ pa peryòd.
   */
  private async verifyWithCounter(userId: string, pin: unknown, wrongMessage: string): Promise<void> {
    const now = new Date();

    // 1. Blokaj ki fin ekspire → remèt a zewo.
    await this.prisma.user.updateMany({
      where: { id: userId, pinLockedUntil: { lte: now } },
      data: { pinFailedAttempts: 0, pinLockedUntil: null },
    });

    // 2. Rezève yon tantativ (sèlman si pa bloke e kontè < max).
    const reserved = await this.prisma.user.updateMany({
      where: { id: userId, pinLockedUntil: null, pinFailedAttempts: { lt: PIN_MAX_FAILED_ATTEMPTS } },
      data: { pinFailedAttempts: { increment: 1 } },
    });
    if (reserved.count === 0) {
      const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { pinLockedUntil: true } });
      if (!u) throw new BadRequestException(wrongMessage);
      const until = u.pinLockedUntil?.getTime() ?? Date.now() + PIN_LOCK_DURATION_MS;
      throw new PinLockedException(Math.ceil((until - Date.now()) / 60000));
    }

    // 3. Konpare.
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { transactionPin: true, pinFailedAttempts: true },
    });
    const ok =
      typeof pin === 'string' &&
      PIN_FORMAT.test(pin) &&
      !!user?.transactionPin &&
      (await bcrypt.compare(pin, user.transactionPin));

    if (ok) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { pinFailedAttempts: 0, pinLockedUntil: null },
      });
      return;
    }

    // 4. Echèk : si kontè a rive nan max → bloke 30 min.
    const after = await this.prisma.user.findUnique({ where: { id: userId }, select: { pinFailedAttempts: true } });
    if ((after?.pinFailedAttempts ?? 0) >= PIN_MAX_FAILED_ATTEMPTS) {
      await this.prisma.user.updateMany({
        where: { id: userId, pinLockedUntil: null },
        data: { pinLockedUntil: new Date(Date.now() + PIN_LOCK_DURATION_MS) },
      });
      this.logger.warn(`[PIN-LOCK] userId=${userId} bloke ${PIN_LOCK_DURATION_MS / 60000} min apre ${PIN_MAX_FAILED_ATTEMPTS} PIN enkòrèk`);
      throw new PinLockedException(PIN_LOCK_DURATION_MS / 60000);
    }
    throw new BadRequestException(wrongMessage);
  }
}

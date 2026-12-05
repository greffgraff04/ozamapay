import { BadRequestException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { randomInt } from 'crypto';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../../mail/mail.service';

// 05/12/2026 — Sekirite lo 3B : flux "PIN oublié" (kliyan KONEKTE).
//
// Reitilize sistèm OTP email ki egziste a : menm tab OtpCode (purpose
// RESET_PIN), menm kòd 6 chif crypto.randomInt hash bcrypt, menm imel
// MailService.sendOtpCode (menm modèl, menm chemen voye), menm 10 min / 5 tantativ.
//
// Diferans ak lòt OTP yo (egzijans lo 3B) :
//  - limit 3 demann / ÈDTAN / kont (pa 10 min) ;
//  - chak tantativ "rezève" plas li AVAN konparezon an (UPDATE kondisyonèl
//    atomik) : menm an paralèl, jamè plis pase 5 kòd eseye ; 5yèm echèk la
//    ANILE kòd la.

export const PIN_RESET_CODE_TTL_MS = 10 * 60 * 1000;
export const PIN_RESET_MAX_ATTEMPTS = 5;
export const PIN_RESET_MAX_REQUESTS_PER_HOUR = 3;

export const PIN_RESET_SENT_MESSAGE =
  'Nou voye yon kòd 6 chif nan email ou. Li valab 10 minit.';
export const PIN_RESET_TOO_MANY_REQUESTS_MESSAGE =
  'Ou mande twòp kòd pou chanje PIN ou. Eseye ankò nan yon èdtan.';
export const PIN_RESET_NO_CODE_MESSAGE = 'Pa gen kòd aktif. Mande yon nouvo kòd.';
export const PIN_RESET_EXPIRED_MESSAGE = 'Kòd la ekspire. Mande yon nouvo kòd.';
export const PIN_RESET_WRONG_CODE_MESSAGE = 'Kòd la enkòrèk.';
export const PIN_RESET_CODE_BURNED_MESSAGE =
  'Twòp kòd enkòrèk. Kòd sa a anile — mande yon nouvo kòd.';
export const PIN_RESET_SUCCESS_MESSAGE = 'Nouvo kòd PIN ou anrejistre ak siksè!';

const PURPOSE = 'RESET_PIN' as const;

@Injectable()
export class PinResetService {
  private readonly logger = new Logger('PinReset');

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
  ) {}

  async requestCode(userId: string): Promise<{ success: true; message: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new BadRequestException('Itilizatè sa a pa egziste.');

    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const recent = await this.prisma.otpCode.count({
      where: { userId, purpose: PURPOSE, createdAt: { gte: hourAgo } },
    });
    if (recent >= PIN_RESET_MAX_REQUESTS_PER_HOUR) {
      throw new HttpException(PIN_RESET_TOO_MANY_REQUESTS_MESSAGE, HttpStatus.TOO_MANY_REQUESTS);
    }

    // Yon sèl kòd aktif alafwa : ansyen kòd yo anile.
    await this.prisma.otpCode.updateMany({
      where: { userId, purpose: PURPOSE, consumedAt: null },
      data: { consumedAt: new Date() },
    });

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.prisma.otpCode.create({
      data: {
        userId,
        purpose: PURPOSE,
        codeHash: await bcrypt.hash(code, 10),
        expiresAt: new Date(Date.now() + PIN_RESET_CODE_TTL_MS),
        maxAttempts: PIN_RESET_MAX_ATTEMPTS,
      },
    });

    // `code` pase SÈLMAN nan email la — jamè nan yon log ni nan repons API la.
    await this.mailService.sendOtpCode(user.email, user.name || 'Kliyan', code, PURPOSE);
    return { success: true, message: PIN_RESET_SENT_MESSAGE };
  }

  async confirm(userId: string, code: string, newPin: string): Promise<{ success: true; message: string }> {
    if (typeof newPin !== 'string' || !/^\d{4,6}$/.test(newPin)) {
      throw new BadRequestException('PIN nan dwe gen ant 4 a 6 chif sèlman (chif sèlman).');
    }

    const otp = await this.prisma.otpCode.findFirst({
      where: { userId, purpose: PURPOSE, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp) throw new BadRequestException(PIN_RESET_NO_CODE_MESSAGE);
    if (otp.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException(PIN_RESET_EXPIRED_MESSAGE);
    }

    // Rezève tantativ la (atomik) — si kòd la deja itilize/anile oswa 5
    // tantativ deja fèt, count = 0.
    const reserved = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, consumedAt: null, attempts: { lt: PIN_RESET_MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (reserved.count === 0) throw new BadRequestException(PIN_RESET_NO_CODE_MESSAGE);

    const ok = typeof code === 'string' && /^\d{6}$/.test(code) && (await bcrypt.compare(code, otp.codeHash));
    if (!ok) {
      const after = await this.prisma.otpCode.findUnique({ where: { id: otp.id }, select: { attempts: true } });
      if ((after?.attempts ?? PIN_RESET_MAX_ATTEMPTS) >= PIN_RESET_MAX_ATTEMPTS) {
        await this.prisma.otpCode.updateMany({
          where: { id: otp.id, consumedAt: null },
          data: { consumedAt: new Date() },
        });
        this.logger.warn(`[PIN-RESET] userId=${userId} kòd anile apre ${PIN_RESET_MAX_ATTEMPTS} kòd enkòrèk`);
        throw new BadRequestException(PIN_RESET_CODE_BURNED_MESSAGE);
      }
      throw new BadRequestException(PIN_RESET_WRONG_CODE_MESSAGE);
    }

    // Konsome kòd la (yon sèl fwa, menm an paralèl).
    const consumed = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count === 0) throw new BadRequestException(PIN_RESET_NO_CODE_MESSAGE);

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        transactionPin: await bcrypt.hash(newPin, 10),
        pinFailedAttempts: 0,
        pinLockedUntil: null,
      },
    });
    this.logger.log(`[PIN-RESET] userId=${userId} PIN reyinisyalize, blokaj PIN leve`);

    await this.sendChangedAlert(user.email, user.name);
    return { success: true, message: PIN_RESET_SUCCESS_MESSAGE };
  }

  /** Apre /user/change-pin reyisi : alèt bay titilè kont lan. */
  async notifyPinChanged(userId: string): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } });
      if (user?.email) await this.sendChangedAlert(user.email, user.name);
    } catch (e: any) {
      this.logger.warn(`[PIN-ALERT] imel alèt pa pati : ${e?.message ?? e}`);
    }
  }

  /** Alèt "Kòd PIN ou a chanje" — pa janm fè operasyon an echwe si imel la pa pati. */
  async sendChangedAlert(email: string, name: string | null | undefined): Promise<void> {
    try {
      await this.mailService.sendPinChangedAlert(email, name || 'Kliyan', new Date());
    } catch (e: any) {
      this.logger.warn(`[PIN-ALERT] imel alèt pa pati : ${e?.message ?? e}`);
    }
  }
}

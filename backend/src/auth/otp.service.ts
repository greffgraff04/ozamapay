import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomInt, randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';

import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { AuthService, DeviceInfo } from './auth.service';
import { SendOtpDto, VerifyOtpDto } from './dto/auth.dto';
import {
  isReviewAccountEmail,
  isReviewAccountLoginBypassActive,
  getReviewAccountOtpCode,
} from '../common/review-account/review-account.config';
import { logReviewAccountActivity } from '../common/review-account/review-account-audit';
import { isTemporaryTokenPayload } from './token-kind';

const OTP_TTL_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
// "3 par 10 min par compte" (en plus du Throttle par IP sur la route) —
// compté directement sur OtpCode.createdAt, pas besoin d'une table en plus.
const OTP_MAX_SENDS_PER_WINDOW = 3;
const OTP_RATE_LIMIT_WINDOW_MINUTES = 10;

export type OtpPurposeUpper = 'REGISTER' | 'NEW_DEVICE' | 'RESET' | 'DELETE_ACCOUNT' | 'CHANGE_PHONE';

interface ResolvedIdentity {
  userId: string | null;
  deviceInfo?: DeviceInfo;
  newPhone?: string;
}

@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    private readonly authService: AuthService,
    private readonly jwtService: JwtService,
  ) {}

  private resolveBearerIdentity(authHeader?: string): { userId: string } {
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : authHeader;
    if (!token) throw new UnauthorizedException('Konekte anvan ou mande yon kòd');
    let payload: any;
    try {
      payload = this.jwtService.verify(token);
    } catch {
      throw new UnauthorizedException('Sesyon ekspire — rekonekte w');
    }
    // Odit sekirite n°2 — chemen Bearer sa a (REGISTER webapp, DELETE_ACCOUNT)
    // mande yon jeton KONPLÈ ; yon jeton tanporè (2FA, defi aparèy, chanjman
    // telefòn) pa ka sèvi isit la.
    if (isTemporaryTokenPayload(payload)) {
      throw new UnauthorizedException('Sesyon ekspire — rekonekte w');
    }
    return { userId: payload.sub };
  }

  private async resolveIdentity(
    purpose: OtpPurposeUpper,
    dto: { email?: string; challengeToken?: string },
    authHeader?: string,
  ): Promise<ResolvedIdentity> {
    if (purpose === 'REGISTER') {
      // App mobil (plan endpoints-app, lo L3) — /auth/register pa bay
      // okenn token tout tan email pa verifye, donk idantite a soti nan
      // challengeToken a, menm chemen ak NEW_DEVICE.
      if (dto.challengeToken) {
        const { userId, deviceInfo } = await this.authService.verifyChallengeToken(dto.challengeToken);
        return { userId, deviceInfo };
      }
      // Chemen altènatif (webapp/ansyen app ki ta deja gen yon Bearer) —
      // pa itilize pou kounye a men rete disponib san danje.
      return this.resolveBearerIdentity(authHeader);
    }

    if (purpose === 'NEW_DEVICE') {
      if (!dto.challengeToken) throw new BadRequestException('challengeToken obligatwa');
      const { userId, deviceInfo } = await this.authService.verifyChallengeToken(dto.challengeToken);
      return { userId, deviceInfo };
    }

    if (purpose === 'DELETE_ACCOUNT') {
      // Itilizatè a deja konekte (Bearer) — wè plan endpoints-app, lo L4.
      return this.resolveBearerIdentity(authHeader);
    }

    if (purpose === 'CHANGE_PHONE') {
      // Idantite + nouvo telefòn ki vle aplike soti nan challengeToken a
      // (siyen pa initiatePhoneChange(), pa pa dto.challengeToken brit) —
      // pa gen Bearer obligatwa isit la paske /auth/otp/verify pa gen
      // JwtAuthGuard, menm jan ak NEW_DEVICE/REGISTER.
      if (!dto.challengeToken) throw new BadRequestException('challengeToken obligatwa');
      const { userId, newPhone } = this.verifyPhoneChangeToken(dto.challengeToken);
      return { userId, newPhone };
    }

    // RESET — anti-enumerasyon : jwenn oswa pa, menm repons jenerik pi ba.
    if (!dto.email) throw new BadRequestException('email obligatwa');
    const user = await this.prisma.user.findUnique({ where: { email: dto.email.toLowerCase() } });
    return { userId: user?.id ?? null };
  }

  async send(dto: SendOtpDto, authHeader?: string): Promise<{ message: string }> {
    const purpose = dto.purpose.toUpperCase() as OtpPurposeUpper;
    const { userId, deviceInfo } = await this.resolveIdentity(purpose, dto, authHeader);
    const generic = { message: 'Si demand lan valid, yon kòd te voye pa email.' };

    // RESET sou yon email ki pa egziste — pa kreye OTP, pa voye email,
    // menm repons jenerik (menm pwensip ak AuthService.forgotPassword).
    if (!userId) return generic;

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) return generic;

    const windowStart = new Date(Date.now() - OTP_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000);
    const recentCount = await this.prisma.otpCode.count({
      where: { userId, purpose, createdAt: { gte: windowStart } },
    });
    if (recentCount >= OTP_MAX_SENDS_PER_WINDOW) {
      throw new HttpException('Twòp demann kòd — eseye ankò nan kèk minit', HttpStatus.TOO_MANY_REQUESTS);
    }

    // Envalide tout ansyen kòd pa konsome pou menm (userId, purpose) —
    // yon sèl kòd aktif alafwa.
    await this.prisma.otpCode.updateMany({
      where: { userId, purpose, consumedAt: null },
      data: { consumedAt: new Date() },
    });

    // Kont demo App Store/Google Play review (si switch la aktive) — kòd
    // FIKS la soti nan env, pa gen imel reyèl voye (reviewer a pa gen aksè
    // a bwat imel sa a). Rete sou MENM chemen OtpCode pi ba a (menm fenèt
    // débi, menm envalidasyon ansyen kòd, menm expiration/tantativ nan
    // verify()) — sèl diferans se ki kòd ki hash epi si imel la pati vre.
    const reviewBypassActive = isReviewAccountLoginBypassActive(user.email);
    const reviewCode = reviewBypassActive ? getReviewAccountOtpCode() : null;

    // crypto.randomInt — jamè Math.random() pou yon kòd sekirite. Si switch
    // la aktive ak email la nan lis la men APP_REVIEW_OTP_CODE pa konfigire,
    // ret sou konpòtman nòmal (kòd aleatwa + imel reyèl) — pa janm aksepte
    // `null` kòm yon "kòd".
    const code = reviewCode || randomInt(0, 1_000_000).toString().padStart(6, '0');
    const codeHash = await bcrypt.hash(code, 10);
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

    await this.prisma.otpCode.create({
      data: { userId, purpose, codeHash, expiresAt, maxAttempts: OTP_MAX_ATTEMPTS },
    });

    if (reviewCode) {
      await logReviewAccountActivity(this.prisma, {
        userId,
        email: user.email,
        method: 'POST',
        path: '/auth/otp/send',
      });
    } else {
      // `code` pase SÈLMAN nan email la — jamè nan yon log, jamè nan repons
      // API la (menm an staging).
      await this.mailService.sendOtpCode(user.email, user.name || 'Kliyan', code, purpose);
    }

    void deviceInfo; // pa itilize isit la — sèlman verify() bezwen l

    return generic;
  }

  // Jwenn, verifye, epi konsome (si bon) dènye kòd aktif pou (userId,
  // purpose). Pataje ant verify() (wout piblik /auth/otp/verify) ak
  // AccountDeletionService (ki konsome yon kòd DIREKTEMAN nan
  // /account/deletion-request, san yon etap /auth/otp/verify separe).
  private async consumeValidCode(userId: string, purpose: OtpPurposeUpper, code: string): Promise<void> {
    const otp = await this.prisma.otpCode.findFirst({
      where: { userId, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    if (!otp) throw new BadRequestException('Kòd envalid oswa ekspire');
    if (otp.expiresAt < new Date()) throw new BadRequestException('Kòd ekspire — mande yon nouvo kòd');
    if (otp.attempts >= otp.maxAttempts) {
      throw new BadRequestException('Twòp tantativ — mande yon nouvo kòd');
    }

    const match = await bcrypt.compare(code, otp.codeHash);
    if (!match) {
      await this.prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: otp.attempts + 1 } });
      throw new BadRequestException('Kòd envalid');
    }

    await this.prisma.otpCode.update({ where: { id: otp.id }, data: { consumedAt: new Date() } });
  }

  // API piblik pou AccountDeletionService — konsome yon kòd purpose=
  // DELETE_ACCOUNT san okenn "swit" aksyon (sa se AccountDeletionService ki
  // deside sa k ap pase apre).
  async verifyCodeOnly(userId: string, purpose: OtpPurposeUpper, code: string): Promise<void> {
    await this.consumeValidCode(userId, purpose, code);
  }

  // challengeToken separe de signChallengeToken (AuthService, device_challenge)
  // — pòte nouvo telefòn ki tann konfimasyon, pa deviceInfo. Rete isit la
  // (pa nan AuthService) paske OtpService deja gen JwtService enjekte e sa
  // evite touche AuthService pou yon fonksyonalite ki pa gen rapò ak aparèy.
  private signPhoneChangeToken(userId: string, newPhone: string): string {
    return this.jwtService.sign(
      { sub: userId, purpose: 'phone_change_challenge', newPhone, jti: randomUUID() },
      { expiresIn: '10m' },
    );
  }

  private verifyPhoneChangeToken(token: string): { userId: string; newPhone: string } {
    let payload: any;
    try {
      payload = this.jwtService.verify(token);
    } catch {
      throw new BadRequestException('challengeToken envalid oswa ekspire');
    }
    if (payload.purpose !== 'phone_change_challenge' || !payload.newPhone) {
      throw new BadRequestException('challengeToken envalid');
    }
    return { userId: payload.sub, newPhone: payload.newPhone };
  }

  // Lo L6 — PATCH /user/profile (app mobil, X-Device-Id prezan) rele isit
  // la DIREKTEMAN kote yon chanjman telefòn detekte; pa gen OTP voye deja
  // (pa gen /auth/otp/send separe pou chemen sa a), menm wòl/limit/hash ak
  // tout lòt purpose (10 min, 5 tantativ, 3 demann/10 min pa kont).
  async initiatePhoneChange(userId: string, newPhone: string): Promise<{ challengeToken: string }> {
    const purpose: OtpPurposeUpper = 'CHANGE_PHONE';
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new BadRequestException('Itilizatè pa egziste');

    const windowStart = new Date(Date.now() - OTP_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000);
    const recentCount = await this.prisma.otpCode.count({
      where: { userId, purpose, createdAt: { gte: windowStart } },
    });
    if (recentCount >= OTP_MAX_SENDS_PER_WINDOW) {
      throw new HttpException('Twòp demann kòd — eseye ankò nan kèk minit', HttpStatus.TOO_MANY_REQUESTS);
    }

    await this.prisma.otpCode.updateMany({
      where: { userId, purpose, consumedAt: null },
      data: { consumedAt: new Date() },
    });

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const codeHash = await bcrypt.hash(code, 10);
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);

    await this.prisma.otpCode.create({
      data: { userId, purpose, codeHash, expiresAt, maxAttempts: OTP_MAX_ATTEMPTS },
    });

    await this.mailService.sendOtpCode(user.email, user.name || 'Kliyan', code, purpose);

    return { challengeToken: this.signPhoneChangeToken(userId, newPhone) };
  }

  async verify(dto: VerifyOtpDto, authHeader?: string): Promise<any> {
    const purpose = dto.purpose.toUpperCase() as OtpPurposeUpper;
    const { userId, deviceInfo, newPhone } = await this.resolveIdentity(purpose, dto, authHeader);

    if (!userId) throw new BadRequestException('Kòd envalid');

    // Switch kill la dwe efikas IMEDYATMAN, menm pou yon verify ki deja an
    // vòl ak yon kòd ki te hash anvan switch la koupe — pa depann de si yon
    // OtpCode te deja kreye ak kòd fiks la. isReviewAccountEmail la PÈMANAN
    // (pa depann de switch la, kontrèman ak isReviewAccountLoginBypassActive),
    // se egzateman sa ki fè l detekte "switch koupe pou yon email ki konfigire".
    const reviewAccountUser = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    const isReviewEmail = !!reviewAccountUser && isReviewAccountEmail(reviewAccountUser.email);
    if (isReviewEmail && !isReviewAccountLoginBypassActive(reviewAccountUser!.email)) {
      throw new UnauthorizedException('Kont demonstrasyon dezaktive.');
    }

    await this.consumeValidCode(userId, purpose, dto.code);

    if (isReviewEmail) {
      await logReviewAccountActivity(this.prisma, {
        userId,
        email: reviewAccountUser!.email,
        method: 'POST',
        path: '/auth/otp/verify',
      });
    }

    if (purpose === 'REGISTER') {
      await this.prisma.user.update({
        where: { id: userId },
        data: { emailVerified: true, emailVerificationToken: null },
      });

      // App mobil (challengeToken, deviceInfo prezan) — kounye a ke email
      // la verifye, aparèy la vin "konni" (Session kreye) e app la resevwa
      // vrè pè token li t ap tann depi /auth/register — plan endpoints-app,
      // lo L3. Chemen Bearer (webapp/altènatif, pa gen deviceInfo) kontinye
      // egzakteman jan l te ye nan lo L2.
      if (deviceInfo) {
        return this.authService.completeDeviceVerification(userId, deviceInfo);
      }
      return { message: 'Email konfime', emailVerified: true };
    }

    if (purpose === 'NEW_DEVICE') {
      if (!deviceInfo) throw new BadRequestException('challengeToken envalid');
      return this.authService.completeDeviceVerification(userId, deviceInfo);
    }

    if (purpose === 'DELETE_ACCOUNT') {
      // Konfimasyon kòd la sèlman — /account/deletion-request se li ki
      // kreye demand la reyèlman (pa gen "swit" otomatik isit la).
      return { message: 'Kòd konfime', verified: true };
    }

    if (purpose === 'CHANGE_PHONE') {
      if (!newPhone) throw new BadRequestException('challengeToken envalid');
      const user = await this.prisma.user.update({
        where: { id: userId },
        data: { phone: newPhone },
        select: { id: true, name: true, email: true, phone: true },
      });
      await this.mailService.sendPhoneChangedAlert(user.email, user.name || 'Kliyan', user.phone || '');
      return { success: true, message: 'Telefòn ou chanje ak siksè', phone: user.phone };
    }

    // RESET — jwenn chemen EGZAK /auth/reset-password deja itilize a, san
    // modifye okenn liy nan li : menm User.resetPasswordToken/Expires.
    const crypto = await import('crypto');
    const resetToken = crypto.randomBytes(32).toString('hex');
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        resetPasswordToken: resetToken,
        resetPasswordExpires: new Date(Date.now() + 3_600_000),
      },
    });
    return { message: 'Kòd konfime', resetToken };
  }
}

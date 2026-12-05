import { Injectable, BadRequestException, NotFoundException, GoneException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OtpService } from '../auth/otp.service';
import { TransactionPinService } from '../auth/pin/transaction-pin.service';
import * as bcrypt from 'bcrypt';

const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 04/12/2026 — Odit sekirite n°1 : POST /user/agent/topup te pèmèt yon ajan
// kredite pwòp bous ajan li SAN peye. Wout la FÈMEN pa defo (410). Re-louvri
// SÈLMAN si AGENT_SELF_TOPUP_ENABLED vaut egzakteman "true". Kòd la rete.
export const AGENT_SELF_TOPUP_CLOSED_MESSAGE = 'Fonksyon sa a fèmen';
export function isAgentSelfTopupEnabled(): boolean {
  return process.env.AGENT_SELF_TOPUP_ENABLED === 'true';
}

@Injectable()
export class UserService {
  constructor(
    private prisma: PrismaService,
    private otpService: OtpService,
    private transactionPinService: TransactionPinService,
  ) {}

  // Scanner QR app mobil — rale sèlman non/imel/foto destinatè a, JAMÈ
  // balans, telefòn, KYC, oswa id. select: {} la anpeche menm yon erè
  // pwogramasyon pita soti lòt chan san fè espre. Imel envalid, pa jwenn,
  // sispann, oswa kont efase (deletionExecutedAt) → menm 404 jenerik la,
  // pou pa kite yon moun distenge "pa egziste" ak "sispann"/"efase".
  async lookupByEmail(email?: string) {
    const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!EMAIL_FORMAT.test(normalized)) {
      throw new NotFoundException('Nou pa jwenn kont sa a.');
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalized },
      select: {
        name: true,
        email: true,
        photoUrl: true,
        isSuspended: true,
        deletionExecutedAt: true,
      },
    });

    if (!user || user.isSuspended || user.deletionExecutedAt) {
      throw new NotFoundException('Nou pa jwenn kont sa a.');
    }

    return { name: user.name, email: user.email, photoUrl: user.photoUrl };
  }

  /**
   * 1. RALE PROFIL AJAN AN POU DASHBOARD LI
   * Rale Agent, AgentWallet (wallet), ak enfòmasyon User ki lye a
   */
  async getAgentProfile(userId: any) {
    const stringUserId = String(userId);

    const agent = await this.prisma.agent.findUnique({
      where: { userId: stringUserId },
      include: {
        user: {
          select: {
            name: true,
            email: true,
            phone: true,
            role: true,
          },
        },
        wallet: true, // Rale AgentWallet otomatikman
      },
    });

    if (!agent) {
      throw new BadRequestException("Profil Ajan sa a pa egziste nan sistèm nan.");
    }

    return {
      success: true,
      agentCode: agent.agentCode,
      businessName: agent.businessName || "Ozama Agent",
      status: agent.status,
      level: agent.level,
      trustScore: Number(agent.trustScore),
      commissionRate: Number(agent.commissionRate),
      dailyLimit: Number(agent.dailyLimit),
      agentBalance: agent.wallet?.balance ? Number(agent.wallet.balance) : 0.00, 
      commissions: agent.totalCommission ? Number(agent.totalCommission) : 0.00,
      totalTopupVolume: Number(agent.totalTopupVolume),
      totalWithdrawalVolume: Number(agent.totalWithdrawalVolume),
      totalKyc: agent.totalKyc,
      name: agent.user.name,
      email: agent.user.email,
    };
  }

  /**
   * 2. RECHARGE KONT AJAN LI MENM (0% FRAIS)
   * Ogmante balans ki nan AgentWallet la dirèkteman san pran okenn frè
   */
  async agentSelfTopup(userId: any, amount: number) {
    if (!isAgentSelfTopupEnabled()) {
      throw new GoneException(AGENT_SELF_TOPUP_CLOSED_MESSAGE);
    }
    const stringUserId = String(userId);
    const topupAmount = Number(amount);

    if (topupAmount <= 0) {
      throw new BadRequestException("Kantite kòb la dwe pi gwo pase 0.");
    }

    return await this.prisma.$transaction(async (tx) => {
      const agent = await tx.agent.findUnique({
        where: { userId: stringUserId },
        include: { wallet: true }
      });

      if (!agent) {
        throw new BadRequestException("Ajan sa a pa egziste.");
      }

      if (!agent.wallet) {
        throw new BadRequestException("Ajan sa a pa gen yon bous (AgentWallet) ki aktive.");
      }

      const updatedWallet = await tx.agentWallet.update({
        where: { id: agent.wallet.id },
        data: {
          balance: {
            increment: topupAmount,
          },
        },
      });

      await tx.agent.update({
        where: { id: agent.id },
        data: {
          totalTopupVolume: {
            increment: topupAmount,
          }
        }
      });

      return {
        success: true,
        message: `Kont ajan ou rechaje ak ${topupAmount} HTG avèk siksè (0% Frais)!`,
        newBalance: Number(updatedWallet.balance),
      };
    });
  }

  /**
   * 3. KREYE OSOVA METE AJOU PIN TRANZAKSYON KLIYAN AN
   * Sove kòd PIN 4 a 6 chif la pou sekirize kont lan kont move retrè
   */
  async updateTransactionPin(userId: any, newPin: string, oldPin?: string) {
    const stringUserId = String(userId);

    if (!/^\d{4,6}$/.test(newPin)) {
      throw new BadRequestException("PIN nan dwe gen ant 4 a 6 chif sèlman (chif sèlman).");
    }

    const user = await this.prisma.user.findUnique({
      where: { id: stringUserId },
    });

    if (!user) {
      throw new BadRequestException("Itilizatè sa a pa egziste.");
    }

    // Odit lo 3 (n°8) — si yon PIN egziste deja, ansyen PIN an egzije an mòd
    // PIN_SERVER_ENFORCEMENT=enforce (kontè/blokaj pataje ak lòt wout yo).
    // Premye definisyon PIN (pa gen PIN) → pa gen ansyen pou mande.
    await this.transactionPinService.checkPinChange(stringUserId, !!user.transactionPin, oldPin);

    await this.prisma.user.update({
      where: { id: stringUserId },
      data: {
        transactionPin: await bcrypt.hash(newPin, 10),
      },
    });

    return {
      success: true,
      message: "PIN tranzaksyon ou mete ajou ak siksè!",
    };
  }

  // Lo L6 — chanjman telefòn pa app mobil (X-Device-Id prezan) mande OTP
  // anvan aplikasyon; webapp (isMobileDevice=false) kenbe ansyen chemen an
  // dirèkteman pou pa kraze l.
  // Lo L6b — X-Device-Id se yon header kliyan ka chanje/retire, donk pa yon
  // vrè garanti sekirite pou li menm sèl. PHONE_CHANGE_OTP_ALL_CLIENTS=true
  // (defo false — webapp dwe deja adapte avèk siksè AVAN flag sa a aktive,
  // wè deploy order nan plan L6b) mande OTP pou TOUT kliyan, X-Device-Id
  // prezan oswa non.
  async updateProfile(
    userId: string,
    data: { name?: string; phone?: string },
    isMobileDevice = false,
  ) {
    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });
    const phoneChanged = typeof data.phone === 'string' && data.phone !== current?.phone;
    const otpRequiredForAllClients = process.env.PHONE_CHANGE_OTP_ALL_CLIENTS === 'true';

    if (phoneChanged && (isMobileDevice || otpRequiredForAllClients)) {
      if (data.name) {
        await this.prisma.user.update({ where: { id: userId }, data: { name: data.name } });
      }
      const { challengeToken } = await this.otpService.initiatePhoneChange(userId, data.phone!);
      return { requiresOtp: true, challengeToken };
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(data.name && { name: data.name }),
        ...(data.phone && { phone: data.phone }),
      },
      select: { id: true, name: true, phone: true, email: true },
    });
    return { success: true, ...updated };
  }

  async updateProfilePhoto(userId: string, photoUrl: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { photoUrl },
    });
    return { success: true, photoUrl };
  }
}
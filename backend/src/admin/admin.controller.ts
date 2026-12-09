import { Controller, Get, Patch, Post, Delete, Param, Body, Req, Res, UseGuards, HttpCode, HttpStatus, Query } from '@nestjs/common';
import type { Response } from 'express';
import { AdminService } from './admin.service';
import { TrackingService } from '../tracking/tracking.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminGuard } from './admin.guard';
import { MasterGuard } from './master.guard';
import { CooGuard } from './coo.guard';
import { AgentAccessGuard } from './agent-access.guard';
import {
  AdminTopupDto,
  UpdateAgentPackageDto,
  ProcessFinanceRequestDto,
  ProcessTransactionDto,
  UpdateBusinessTierDto,
} from './dto/admin-money.dto';
import {
  ReviewKycDto,
  SuspendUserDto,
  InviteEmployeeDto,
  RejectReasonDto,
} from './dto/admin-misc.dto';

@Controller('admin')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly trackingService: TrackingService,
  ) {}

  @Get('live-activity')
  async getLiveActivity() {
    return this.trackingService.getLiveActivity();
  }

  @Get('dashboard-stats')
  async getDashboardStats() {
    return this.adminService.getDashboardStats();
  }

  @Get('users')
  async getAllUsers() {
    return this.adminService.getAllUsers();
  }

  @Get('agents')
  @UseGuards(CooGuard)
  async getAllAgents() {
    return this.adminService.getAllAgents();
  }

  @Patch('kyc/:id/review')
  @UseGuards(CooGuard)
  async reviewKyc(
    @Param('id') kycId: string,
    @Body() body: ReviewKycDto,
    @Req() req: any
  ) {
    const adminId = req.user?.id || body.adminId || "ADMIN-SYS";
    const ip = ((req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()) || req.ip;
    const result = await this.adminService.reviewKyc(kycId, body.status, adminId);
    await this.adminService.logActivity(adminId, `KYC_${body.status}`, `KYC ${kycId} — ${body.status}`, ip);
    return result;
  }

  // Consultation d'une pièce KYC SANS exposer l'URL ImageKit : le backend va
  // chercher les octets côté serveur et les renvoie. Chaque consultation est
  // journalisée (piste d'audit). which ∈ { id, selfie }.
  @Get('kyc/:id/document/:which')
  @UseGuards(CooGuard)
  async getKycDocument(
    @Param('id') kycId: string,
    @Param('which') which: 'id' | 'selfie',
    @Req() req: any,
    @Res() res: Response,
  ) {
    const adminId = req.user?.id || 'ADMIN-SYS';
    const ip = ((req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()) || req.ip;

    const { url } = await this.adminService.getKycDocumentSource(kycId, which);

    const upstream = await fetch(url);
    if (!upstream.ok) {
      res.status(502).json({ message: 'Dokiman an pa ka rekipere kounye a' });
      return;
    }
    const buffer = Buffer.from(await upstream.arrayBuffer());
    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';

    // Journal de consultation (piste d'audit). Jamais l'URL dans la réponse.
    await this.adminService.logActivity(adminId, 'KYC_DOC_VIEW', `KYC ${kycId} — ${which}`, ip);

    res.set({
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'Content-Disposition': 'inline',
    });
    res.send(buffer);
  }

  @Post('users/:userId/topup')
  @UseGuards(CooGuard)
  async adminTopup(
    @Param('userId') userId: string,
    @Body() body: AdminTopupDto,
    @Req() req: any
  ) {
    const adminId = req.user?.id || req.user?.sub;
    const ip = ((req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()) || req.ip;
    const result = await this.adminService.adminTopup(userId, body.amount);
    await this.adminService.logActivity(adminId, 'ADMIN_TOPUP', `Topup ${body.amount} HTG → user ${userId}`, ip);
    return result;
  }

  @Patch('agents/:agentId/activate')
  @UseGuards(CooGuard)
  async activateAgent(@Param('agentId') agentId: string) {
    return this.adminService.activateAgent(agentId);
  }

  @Patch('agents/:agentId/package')
  @UseGuards(CooGuard)
  async updateAgentPackage(
    @Param('agentId') agentId: string,
    @Body() body: UpdateAgentPackageDto,
  ) {
    return this.adminService.updateAgentPackage(agentId, body);
  }

  @Post('agents/:agentId/topup')
  @UseGuards(CooGuard)
  async adminTopupAgent(
    @Param('agentId') agentId: string,
    @Body() body: AdminTopupDto
  ) {
    return this.adminService.adminTopupAgent(agentId, body.amount);
  }

  @Patch('users/:userId/suspend')
  @UseGuards(CooGuard)
  async suspendUser(
    @Param('userId') userId: string,
    @Body() body: SuspendUserDto
  ) {
    return this.adminService.suspendUser(userId, body.isSuspended);
  }

  @Get('finance-requests')
  @UseGuards(CooGuard)
  async getFinanceRequests() {
    return this.adminService.getFinanceRequests();
  }

  @Patch('finance-requests/:id/process')
  @UseGuards(CooGuard)
  @HttpCode(HttpStatus.OK)
  async processFinanceRequest(
    @Param('id') id: string,
    @Body() body: ProcessFinanceRequestDto,
  ) {
    return this.adminService.processFinanceRequest(id, body.status, body.adminNote);
  }

  @Get('transactions/pending')
  @UseGuards(CooGuard)
  async getPendingRequests() {
    return this.adminService.getPendingRequests();
  }

  @Post('send-kyc-reminder')
  @UseGuards(JwtAuthGuard, MasterGuard)
  @HttpCode(HttpStatus.OK)
  async sendKycReminder() {
    return this.adminService.sendKycReminder();
  }

  @Patch('transactions/:id/process')
  @UseGuards(CooGuard)
  async processManualTransaction(
    @Param('id') txId: string,
    @Body() body: ProcessTransactionDto,
    @Req() req: any
  ) {
    const adminId = req.user?.id || body.adminId || "ADMIN-SYS";
    const ip = ((req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()) || req.ip;
    const result = await this.adminService.processManualTransaction(txId, body.status, adminId);
    await this.adminService.logActivity(adminId, `TX_${body.status}`, `Transaction ${txId} — ${body.status}`, ip);
    return result;
  }

  // ── CEO-ONLY: INVITATION & DAILY CODE ─────────────────────────────────────

  @Post('invite')
  @UseGuards(JwtAuthGuard, MasterGuard)
  @HttpCode(HttpStatus.CREATED)
  async inviteEmployee(
    @Body() body: InviteEmployeeDto,
    @Req() req: any,
  ) {
    return this.adminService.inviteEmployee(body.email, body.role, req.user.id);
  }

  @Get('invitations')
  @UseGuards(JwtAuthGuard, MasterGuard)
  async getInvitations() {
    return this.adminService.getInvitations();
  }

  @Delete('invitations/:id')
  @UseGuards(JwtAuthGuard, MasterGuard)
  async deleteInvitation(@Param('id') id: string) {
    return this.adminService.deleteInvitation(id);
  }

  @Get('daily-code')
  @UseGuards(JwtAuthGuard, MasterGuard)
  async getDailyCode() {
    return this.adminService.getCurrentDailyCode();
  }

  @Post('generate-code')
  @UseGuards(JwtAuthGuard, MasterGuard)
  @HttpCode(HttpStatus.OK)
  async generateCode() {
    return this.adminService.generateDailyCode();
  }

  @Get('sessions')
  @UseGuards(JwtAuthGuard, MasterGuard)
  async getSessions() {
    return this.adminService.getSessions();
  }

  @Get('activity-logs')
  @UseGuards(JwtAuthGuard, MasterGuard)
  async getActivityLogs() {
    return this.adminService.getActivityLogs();
  }

  @Post('send-promo-mondiale')
  @UseGuards(JwtAuthGuard, MasterGuard)
  @HttpCode(HttpStatus.OK)
  async sendPromoMondiale() {
    return this.adminService.sendPromoEmail();
  }

  // ── BUSINESS ADMIN ────────────────────────────────────────────────────────

  @Get('business-applications')
  @UseGuards(CooGuard)
  async getBusinessApplications(@Query('status') status?: string) {
    return this.adminService.getBusinessApplications(status);
  }

  @Patch('business-applications/:businessId/approve')
  @UseGuards(CooGuard)
  async approveBusinessApplication(
    @Param('businessId') businessId: string,
    @Req() req: any,
  ) {
    const adminId = req.user?.id;
    const ip = ((req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()) || req.ip;
    const result = await this.adminService.approveBusinessApplication(businessId);
    await this.adminService.logActivity(adminId, 'BUSINESS_APPROVED', `Business ${businessId} apwouve`, ip);
    return result;
  }

  @Patch('business-applications/:businessId/reject')
  @UseGuards(CooGuard)
  async rejectBusinessApplication(
    @Param('businessId') businessId: string,
    @Body() body: RejectReasonDto,
    @Req() req: any,
  ) {
    const adminId = req.user?.id;
    const ip = ((req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()) || req.ip;
    const result = await this.adminService.rejectBusinessApplication(businessId, body.reason);
    await this.adminService.logActivity(adminId, 'BUSINESS_REJECTED', `Business ${businessId} refize`, ip);
    return result;
  }

  @Get('businesses')
  @UseGuards(CooGuard)
  async getAllBusinesses() {
    return this.adminService.getAllBusinesses();
  }

  @Patch('businesses/:id/tier')
  @UseGuards(CooGuard)
  async updateBusinessTier(
    @Param('id') id: string,
    @Body() body: UpdateBusinessTierDto,
    @Req() req: any,
  ) {
    const adminId = req.user?.id;
    const ip = ((req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()) || req.ip;
    const result = await this.adminService.updateBusinessTier(id, body.tier);
    await this.adminService.logActivity(adminId, 'BUSINESS_TIER_CHANGED', `Tyè biznis ${id} chanje: ${result.previousTier} → ${result.tier}`, ip);
    return result;
  }

  // ── BUSINESS WITHDRAWALS (MonCash/Bank manual processing) ─────────────────

  @Get('business-withdrawals/pending')
  @UseGuards(CooGuard)
  async getPendingBusinessWithdrawals() {
    return this.adminService.getPendingBusinessWithdrawals();
  }

  @Patch('business-withdrawals/:id/approve')
  @UseGuards(CooGuard)
  async approveBusinessWithdrawal(@Param('id') id: string, @Req() req: any) {
    const adminId = req.user?.id;
    const ip = ((req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()) || req.ip;
    const result = await this.adminService.approveBusinessWithdrawal(id);
    await this.adminService.logActivity(adminId, 'BUSINESS_WITHDRAWAL_APPROVED', `Retrè biznis ${id} apwouve`, ip);
    return result;
  }

  @Patch('business-withdrawals/:id/reject')
  @UseGuards(CooGuard)
  async rejectBusinessWithdrawal(
    @Param('id') id: string,
    @Body() body: RejectReasonDto,
    @Req() req: any,
  ) {
    const adminId = req.user?.id;
    const ip = ((req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()) || req.ip;
    const result = await this.adminService.rejectBusinessWithdrawal(id, body.reason);
    await this.adminService.logActivity(adminId, 'BUSINESS_WITHDRAWAL_REJECTED', `Retrè biznis ${id} rejte${body.reason ? ': ' + body.reason : ''}`, ip);
    return result;
  }
}
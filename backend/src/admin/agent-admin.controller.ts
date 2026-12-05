import { Controller, Get, Patch, Param, Body, UseGuards, Req } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AgentAccessGuard } from './agent-access.guard';
import { AdminOrSuperAdminGuard } from './admin-or-super-admin.guard';
import { AdminService } from './admin.service';
import { AdminNoteDto } from './dto/admin-misc.dto';

@Controller('admin')
@UseGuards(JwtAuthGuard, AgentAccessGuard)
export class AgentAdminController {
  constructor(private readonly adminService: AdminService) {}

  // Lo 2 sekirite (05/12/2026) — yon AGENT wè SÈLMAN pwòp demand pa l (pa
  // kowòdone peman lòt ajan yo) ; ADMIN/SUPER_ADMIN wè tout, jan sa te ye.
  @Get('liquidity-requests')
  async getLiquidityRequests(@Req() req: any) {
    const role = req.user?.role;
    if (role === 'ADMIN' || role === 'SUPER_ADMIN') {
      return this.adminService.getLiquidityRequests();
    }
    const userId = req.user?.id || req.user?.sub;
    return this.adminService.getLiquidityRequests({ agentUserId: String(userId) });
  }

  // Odit sekirite n°10 — ADMIN/SUPER_ADMIN sèlman (AGENT retire), e yon admin
  // pa ka apwouve pwòp demand pa l (tcheke nan AdminService).
  @Patch('liquidity-requests/:id/approve')
  @UseGuards(AdminOrSuperAdminGuard)
  async approveLiquidityRequest(
    @Param('id') id: string,
    @Body() body: AdminNoteDto,
    @Req() req: any,
  ) {
    const approverUserId = req.user?.id || req.user?.sub;
    return this.adminService.approveLiquidityRequest(id, body.adminNote, approverUserId);
  }

  // Lo 2 sekirite — rejè rezève a ADMIN/SUPER_ADMIN (AGENT retire).
  @Patch('liquidity-requests/:id/reject')
  @UseGuards(AdminOrSuperAdminGuard)
  async rejectLiquidityRequest(
    @Param('id') id: string,
    @Body() body: AdminNoteDto,
  ) {
    return this.adminService.rejectLiquidityRequest(id, body.adminNote);
  }
}

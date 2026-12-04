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

  @Get('liquidity-requests')
  async getLiquidityRequests() {
    return this.adminService.getLiquidityRequests();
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

  @Patch('liquidity-requests/:id/reject')
  async rejectLiquidityRequest(
    @Param('id') id: string,
    @Body() body: AdminNoteDto,
  ) {
    return this.adminService.rejectLiquidityRequest(id, body.adminNote);
  }
}

import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';

// 04/12/2026 — Odit sekirite n°10 : apwobasyon demand likidite (ki deklanche
// yon peman pa finans) rezève a ADMIN ak SUPER_ADMIN sèlman — pa AGENT, pa
// SUPPORT. Gad sa a aplike SÈLMAN sou wout apwobasyon an.
@Injectable()
export class AdminOrSuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const role = context.switchToHttp().getRequest().user?.role;
    if (role !== 'ADMIN' && role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Aksè refize — Admin sèlman');
    }
    return true;
  }
}

import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { isOutsideParty } from '@engineeringos/types';

/** The main contractor's own tools: outside consultants and subcontractors are refused, reads included. */
@Injectable()
export class MainContractorOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!isOutsideParty(context.switchToHttp().getRequest().user?.companyRole)) return true;
    throw new ForbiddenException({ code: 'ROLE_NOT_PERMITTED', message: 'This is a main contractor tool.' });
  }
}

import 'reflect-metadata';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  COMPANY_ROLES, COMPANY_ROLE_WEIGHT, EDAR_REVIEWER_COMPANY_ROLES, canReviewEdarByRole, type CompanyRole,
} from '@engineeringos/types';
import { ExactRolesGuard } from '../../../common/guards/exact-roles.guard';
import { EXACT_ROLES_KEY } from '../../../common/decorators/require-exact-roles.decorator';
import { CATEGORY_ACTION_KEY } from '../../../common/decorators/require-category-action.decorator';
import { EdarController, EDAR_SETTINGS_ROLES } from './edar.controller';

// The EDAR route gates were added on top of EdarService's own checks (assertReviewer, canManageEdar) without changing
// who may do what. These cases prove that for every company role: the route lets a role through exactly when the
// service rule does, so the pair together admits the same people the service alone did.

type Method = keyof EdarController;
const handler = (m: Method) => Object.getOwnPropertyDescriptor(EdarController.prototype, m)!.value as () => unknown;

function contextFor(m: Method, companyRole: CompanyRole): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u1', companyId: 'c1', companyRole } }) }),
    getHandler: () => handler(m),
    getClass: () => EdarController,
  } as unknown as ExecutionContext;
}

function guardAdmits(m: Method, role: CompanyRole): boolean {
  const guard = new ExactRolesGuard(new Reflector());
  try {
    return guard.canActivate(contextFor(m, role));
  } catch (e) {
    if (e instanceof ForbiddenException) return false;
    throw e;
  }
}

// The service rule for settings and the reconciliation, restated from EdarService's canManageEdar.
const serviceCanManage = (role: CompanyRole) =>
  canReviewEdarByRole(role) || (COMPANY_ROLE_WEIGHT[role] ?? 0) >= COMPANY_ROLE_WEIGHT.company_admin;

const REVIEWER_ROUTES: Method[] = [
  'start', 'reviewer', 'release', 'bulk', 'hold', 'resume', 'reopen', 'assign', 'verify', 'closeNoChange',
];

// The assigned engineer, not only a reviewer, may act on these, so the gate has to stay in the service.
const RECORD_DEPENDENT_ROUTES: Method[] = ['respond', 'externalApproval', 'evidenceUploadUrl', 'attachEvidence'];

describe('EdarController route gates', () => {
  it.each(REVIEWER_ROUTES)('%s is gated on the engineering reviewer roles', (m) => {
    expect(Reflect.getMetadata(EXACT_ROLES_KEY, handler(m))).toEqual([...EDAR_REVIEWER_COMPANY_ROLES]);
  });

  it.each(REVIEWER_ROUTES)('%s admits exactly the roles EdarService.assertReviewer admits, for every company role', (m) => {
    for (const role of COMPANY_ROLES) {
      expect({ role, admitted: guardAdmits(m, role) }).toEqual({ role, admitted: canReviewEdarByRole(role) });
    }
  });

  it('putSettings admits exactly the roles canManageEdar admits (reviewers, company_admin, super_admin)', () => {
    expect(Reflect.getMetadata(EXACT_ROLES_KEY, handler('putSettings'))).toEqual([...EDAR_SETTINGS_ROLES]);
    for (const role of COMPANY_ROLES) {
      expect({ role, admitted: guardAdmits('putSettings', role) }).toEqual({ role, admitted: serviceCanManage(role) });
    }
  });

  // Written out by hand on purpose: a change to who reviews engineering drawings has to change this list too.
  it('the reviewer list is the agreed one', () => {
    expect([...EDAR_REVIEWER_COMPANY_ROLES].sort()).toEqual([
      'architect', 'electrical_engineer', 'engineering_manager', 'mechanical_engineer', 'mechanical_engineer_general',
      'senior_architect', 'senior_electrical_engineer', 'senior_mechanical_engineer', 'senior_mechanical_engineer_general',
      'super_admin', 'technical_coordinator', 'technical_manager',
    ]);
    expect(guardAdmits('release', 'company_admin')).toBe(false);
    expect(guardAdmits('release', 'technical_director')).toBe(false);
    expect(guardAdmits('putSettings', 'company_admin')).toBe(true);
    expect(guardAdmits('putSettings', 'technical_director')).toBe(false);
  });

  it.each(RECORD_DEPENDENT_ROUTES)('%s has no role gate on the route (the assigned engineer may act; checked in the service)', (m) => {
    expect(Reflect.getMetadata(EXACT_ROLES_KEY, handler(m))).toBeUndefined();
  });

  it('submissions and comment registration keep the Drawings create gate', () => {
    for (const m of ['submit', 'registerComments'] as Method[]) {
      expect(Reflect.getMetadata(CATEGORY_ACTION_KEY, handler(m))).toEqual({
        module: 'drawings', action: 'create', fallbackPermissions: ['manage_project_records'],
      });
      expect(Reflect.getMetadata(EXACT_ROLES_KEY, handler(m))).toBeUndefined();
    }
  });
});

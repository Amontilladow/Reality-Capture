import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { DatabaseService } from '../../database/database.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ALLOW_PENDING_KEY } from '../decorators/allow-pending.decorator';
import { TenantNotFoundException } from '../exceptions/tenant-not-found.exception';
import { TenancyGuard } from './tenancy.guard';
import { PendingApprovalGuard } from './pending-approval.guard';

// Both guards run on every request (app.module.ts APP_GUARD chain).

function context(request: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

function reflector(meta: Record<string, boolean> = {}): Reflector {
  return { getAllAndOverride: (key: string) => meta[key] } as unknown as Reflector;
}

describe('TenancyGuard', () => {
  function build(companyRows: unknown[]) {
    const withSystemBypass = jest.fn((fn: (sql: unknown) => unknown) => fn(() => Promise.resolve(companyRows)));
    return { db: { withSystemBypass } as unknown as DatabaseService, withSystemBypass };
  }

  it('lets an active company through and attaches companyId to the request', async () => {
    const { db } = build([{ id: 'co-1' }]);
    const request: Record<string, unknown> = { user: { companyId: 'co-1' } };
    await expect(new TenancyGuard(db, reflector()).canActivate(context(request))).resolves.toBe(true);
    expect(request.companyId).toBe('co-1');
  });

  it('rejects a deactivated or unknown company, even with a valid token', async () => {
    const { db } = build([]);
    await expect(new TenancyGuard(db, reflector()).canActivate(context({ user: { companyId: 'gone' } })))
      .rejects.toBeInstanceOf(TenantNotFoundException);
  });

  it('refuses a request with no tenant on the user', async () => {
    const { db, withSystemBypass } = build([{ id: 'x' }]);
    await expect(new TenancyGuard(db, reflector()).canActivate(context({ user: {} }))).resolves.toBe(false);
    expect(withSystemBypass).not.toHaveBeenCalled();
  });

  it('skips @Public() routes without touching the database', async () => {
    const { db, withSystemBypass } = build([]);
    await expect(new TenancyGuard(db, reflector({ [IS_PUBLIC_KEY]: true })).canActivate(context({}))).resolves.toBe(true);
    expect(withSystemBypass).not.toHaveBeenCalled();
  });
});

describe('PendingApprovalGuard', () => {
  const pending = { user: { id: 'u', pendingApproval: true } };

  it('blocks a pending user with a PENDING_APPROVAL 403', () => {
    try {
      new PendingApprovalGuard(reflector()).canActivate(context(pending));
      throw new Error('expected a rejection');
    } catch (e) {
      expect(e).toBeInstanceOf(ForbiddenException);
      expect((e as ForbiddenException).getResponse()).toMatchObject({ code: 'PENDING_APPROVAL' });
    }
  });

  it('lets a pending user reach @AllowPending() routes', () => {
    expect(new PendingApprovalGuard(reflector({ [ALLOW_PENDING_KEY]: true })).canActivate(context(pending))).toBe(true);
  });

  it('lets approved users and @Public() routes through', () => {
    expect(new PendingApprovalGuard(reflector()).canActivate(context({ user: { id: 'u', pendingApproval: false } }))).toBe(true);
    expect(new PendingApprovalGuard(reflector({ [IS_PUBLIC_KEY]: true })).canActivate(context(pending))).toBe(true);
  });
});

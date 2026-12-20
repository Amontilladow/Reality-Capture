import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import postgres from 'postgres';
import { int8AsNumber } from '../../database/database.module';
import { DatabaseService } from '../../database/database.service';
import { FEATURE_KEY } from '../decorators/require-feature.decorator';
import { PaymentRequiredException } from '../exceptions/payment-required.exception';
import { SubscriptionGuard } from './subscription.guard';

// ════════════════════════════════════════════════════════════════════════════════════════════
// SubscriptionGuard against a REAL Postgres, reading as the RLS-subject app_user role, so the
// tenant_isolation policy on company_subscriptions is in force. The guard previously queried
// without tenant context, which sees no row under that role and would have rejected every
// @RequireFeature() route for every company.
//
// SAFETY: runs only when SUB_PG_URL (app_user) and SUB_PG_ADMIN_URL (superuser, used to seed)
// are set, both on localhost, database name containing "scratch" or "test".
// ════════════════════════════════════════════════════════════════════════════════════════════

const APP_URL = process.env.SUB_PG_URL;
const ADMIN_URL = process.env.SUB_PG_ADMIN_URL;
const d = APP_URL && ADMIN_URL ? describe : describe.skip;

function assertDisposable(url: string) {
  const u = new URL(url);
  if (!['localhost', '127.0.0.1'].includes(u.hostname) || !/(scratch|test)/.test(u.pathname)) {
    throw new Error('Refusing to run: the database must be local and named *scratch* or *test*.');
  }
}

const CO_ENTERPRISE = '5ab00000-0000-4000-8000-000000000001';
const CO_STARTER = '5ab00000-0000-4000-8000-000000000002';
const CO_EXPIRED_TRIAL = '5ab00000-0000-4000-8000-000000000003';
const CO_NONE = '5ab00000-0000-4000-8000-000000000004';
const COMPANIES = [CO_ENTERPRISE, CO_STARTER, CO_EXPIRED_TRIAL, CO_NONE];

function ctx(companyId: string): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u', companyId } }) }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as unknown as ExecutionContext;
}

function reflectorFor(feature: string | undefined): Reflector {
  return { getAllAndOverride: (key: string) => (key === FEATURE_KEY ? feature : undefined) } as unknown as Reflector;
}

d('SubscriptionGuard (real Postgres, RLS as app_user)', () => {
  let admin: postgres.Sql | undefined;
  let app: postgres.Sql | undefined;
  let db: DatabaseService;

  beforeAll(async () => {
    assertDisposable(APP_URL!);
    assertDisposable(ADMIN_URL!);
    const a = postgres(ADMIN_URL!, { max: 1, onnotice: () => {} });
    admin = a;
    app = postgres(APP_URL!, { max: 2, transform: postgres.camel, types: { bigint: int8AsNumber } });
    db = new DatabaseService(app);

    await cleanup(a);
    for (const [i, id] of COMPANIES.entries()) {
      await a`INSERT INTO companies (id, name, slug) VALUES (${id}, ${'Sub co ' + i}, ${'sub-guard-co-' + i})`;
    }
    const sub = (companyId: string, tier: string, status: string, trialEndsAt: string | null) => a`
      INSERT INTO company_subscriptions (company_id, plan_id, status, trial_ends_at, current_period_start, current_period_end)
      SELECT ${companyId}, id, ${status}, ${trialEndsAt}, NOW(), NOW() + INTERVAL '1 year'
      FROM subscription_plans WHERE tier = ${tier}`;
    await sub(CO_ENTERPRISE, 'enterprise', 'active', null);
    await sub(CO_STARTER, 'starter', 'active', null);
    await sub(CO_EXPIRED_TRIAL, 'enterprise', 'trial', '2000-01-01T00:00:00Z');
  });

  async function cleanup(sql: postgres.Sql) {
    await sql`DELETE FROM company_subscriptions WHERE company_id = ANY(${COMPANIES})`;
    await sql`DELETE FROM companies WHERE id = ANY(${COMPANIES})`;
  }

  afterAll(async () => {
    if (admin) await cleanup(admin);
    await app?.end();
    await admin?.end();
  });

  it('allows a company whose plan includes the feature', async () => {
    const guard = new SubscriptionGuard(db, reflectorFor('workforce'));
    await expect(guard.canActivate(ctx(CO_ENTERPRISE))).resolves.toBe(true);
  });

  it('rejects with 402 when the plan lacks the feature', async () => {
    const guard = new SubscriptionGuard(db, reflectorFor('workforce'));
    await expect(guard.canActivate(ctx(CO_STARTER))).rejects.toBeInstanceOf(PaymentRequiredException);
  });

  it('rejects an expired trial even on a plan that includes the feature', async () => {
    const guard = new SubscriptionGuard(db, reflectorFor('bim'));
    await expect(guard.canActivate(ctx(CO_EXPIRED_TRIAL))).rejects.toBeInstanceOf(PaymentRequiredException);
  });

  it('rejects a company with no subscription', async () => {
    const guard = new SubscriptionGuard(db, reflectorFor('auditExport'));
    await expect(guard.canActivate(ctx(CO_NONE))).rejects.toBeInstanceOf(PaymentRequiredException);
  });

  it('does not gate routes without @RequireFeature()', async () => {
    const guard = new SubscriptionGuard(db, reflectorFor(undefined));
    await expect(guard.canActivate(ctx(CO_NONE))).resolves.toBe(true);
  });
});

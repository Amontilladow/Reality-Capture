import { TenancyService, generateSignupCode, hashInviteToken } from './tenancy.service';
import type { DatabaseService } from '../../database/database.service';

describe('generateSignupCode', () => {
  const ALLOWED = new Set('ABCDEFGHJKMNPQRSTUVWXYZ23456789'.split(''));

  it('produces an 8-character code using only the unambiguous alphabet', () => {
    const code = generateSignupCode();
    expect(code).toHaveLength(8);
    expect([...code].every((ch) => ALLOWED.has(ch))).toBe(true);
  });

  it('excludes visually ambiguous characters (0/O, 1/I/L)', () => {
    for (const ch of ['0', 'O', '1', 'I', 'L']) {
      expect(ALLOWED.has(ch)).toBe(false);
    }
  });

  it('is not deterministic across calls', () => {
    const codes = new Set(Array.from({ length: 20 }, () => generateSignupCode()));
    expect(codes.size).toBeGreaterThan(1);
  });
});

// Only the new self-signup-code methods are covered here; the rest of
// TenancyService has no prior test coverage and is out of scope for this
// change.
describe('TenancyService self-signup code', () => {
  const companyId = 'company-1';

  function makeService(responder: (text: string) => unknown[] | undefined) {
    const query = jest.fn((strings: TemplateStringsArray) => {
      const text = strings.join('?');
      return Promise.resolve(responder(text) ?? []);
    });
    const withTenant = jest.fn((_companyId: string, fn: (sql: unknown) => unknown) => fn(query));
    const db = { withTenant };
    return new TenancyService(db as unknown as DatabaseService);
  }

  describe('getSignupCode', () => {
    it('returns null when no code has ever been generated', async () => {
      const svc = makeService(() => [{ signupCode: null }]);
      await expect(svc.getSignupCode(companyId)).resolves.toEqual({ signupCode: null });
    });

    it('returns the existing code', async () => {
      const svc = makeService(() => [{ signupCode: 'ABCD1234' }]);
      await expect(svc.getSignupCode(companyId)).resolves.toEqual({ signupCode: 'ABCD1234' });
    });
  });

  describe('regenerateSignupCode', () => {
    it('writes an UPDATE and returns the shape callers depend on', async () => {
      // The stub sql tag can't echo back the real bound value (no template
      // binding simulated here): generateSignupCode() itself is covered
      // directly above; this only confirms the method runs the write and
      // surfaces whatever the DB returned.
      const svc = makeService(() => [{ signupCode: 'WXYZ6789' }]);
      await expect(svc.regenerateSignupCode(companyId)).resolves.toEqual({ signupCode: 'WXYZ6789' });
    });
  });
});

// Invite-only company registration (finding F-04): the invitation claim must happen first,
// atomically, and a bad/used/expired/wrong-email token must create nothing.
describe('TenancyService.register (invite-only)', () => {
  const dto = {
    companyName: 'Test Co', slug: 'test-co', adminEmail: 'Owner@Example.com',
    adminFirstName: 'Own', adminLastName: 'Er', adminPassword: 'a-long-password',
    inviteToken: 'a'.repeat(64),
  };

  function makeService(opts: { inviteClaimed: boolean; slugTaken?: boolean }) {
    const statements: string[] = [];
    const sql = jest.fn((strings: TemplateStringsArray, ..._values: unknown[]) => {
      const text = strings.join('?');
      statements.push(text);
      if (text.includes('UPDATE company_registration_invites') && text.includes('SET used_at')) return Promise.resolve(opts.inviteClaimed ? [{ id: 'invite-1' }] : []);
      if (text.includes('FROM companies WHERE slug')) return Promise.resolve(opts.slugTaken ? [{ taken: 1 }] : []);
      if (text.includes('FROM subscription_plans')) return Promise.resolve([{ id: 'plan-1' }]);
      if (text.includes('INSERT INTO companies')) return Promise.resolve([{ id: 'company-1', name: dto.companyName }]);
      if (text.includes('INSERT INTO users')) return Promise.resolve([{ id: 'user-1', email: 'owner@example.com', companyRole: 'super_admin' }]);
      return Promise.resolve([]);
    });
    const db = { withSystemBypass: jest.fn((fn: (s: unknown) => unknown) => fn(sql)) };
    return { svc: new TenancyService(db as unknown as DatabaseService), statements, sql };
  }

  it('rejects a missing/unknown/used/expired/wrong-email invitation with 403 and creates nothing', async () => {
    const { svc, statements } = makeService({ inviteClaimed: false });
    await expect(svc.register(dto)).rejects.toMatchObject({ response: { code: 'REGISTRATION_CLOSED' } });
    expect(statements.some((s) => s.includes('INSERT INTO companies'))).toBe(false);
    expect(statements.some((s) => s.includes('INSERT INTO users'))).toBe(false);
  });

  it('stays closed (403 REGISTRATION_CLOSED, not 500) when the invitations table does not exist yet (migration 106 not applied)', async () => {
    const statements: string[] = [];
    const sql = jest.fn((strings: TemplateStringsArray) => {
      const text = strings.join('?'); statements.push(text);
      if (text.includes('UPDATE company_registration_invites')) return Promise.reject(Object.assign(new Error('relation "company_registration_invites" does not exist'), { code: '42P01' }));
      return Promise.resolve([]);
    });
    const db = { withSystemBypass: jest.fn((fn: (s: unknown) => unknown) => fn(sql)) };
    const svc = new TenancyService(db as unknown as DatabaseService);
    await expect(svc.register(dto)).rejects.toMatchObject({ response: { code: 'REGISTRATION_CLOSED' } });
    expect(statements.some((s) => s.includes('INSERT INTO companies'))).toBe(false);
  });

  it('any other database error during the claim still propagates (no silent fallback)', async () => {
    const sql = jest.fn(() => Promise.reject(Object.assign(new Error('boom'), { code: '08006' })));
    const db = { withSystemBypass: jest.fn((fn: (s: unknown) => unknown) => fn(sql)) };
    const svc = new TenancyService(db as unknown as DatabaseService);
    await expect(svc.register(dto)).rejects.toMatchObject({ code: '08006' });
  });

  it('claims the invitation for the lower-cased email and by token hash only (never the raw token)', async () => {
    const { svc, sql } = makeService({ inviteClaimed: true });
    await svc.register(dto);
    const claim = sql.mock.calls.find((c) => (c[0] as TemplateStringsArray).join('?').includes('SET used_at'))!;
    const values = claim.slice(1);
    expect(values).toContain(hashInviteToken(dto.inviteToken));
    expect(values).toContain('owner@example.com');
    expect(values).not.toContain(dto.inviteToken);
  });

  it('creates the company and a super_admin only after the invitation is claimed, and links the invite to it', async () => {
    const { svc, statements } = makeService({ inviteClaimed: true });
    const result = await svc.register(dto);
    expect(result.user).toMatchObject({ companyRole: 'super_admin' });
    const claimAt = statements.findIndex((s) => s.includes('SET used_at'));
    const companyAt = statements.findIndex((s) => s.includes('INSERT INTO companies'));
    expect(claimAt).toBeGreaterThanOrEqual(0);
    expect(claimAt).toBeLessThan(companyAt);
    expect(statements.some((s) => s.includes('SET used_company_id'))).toBe(true);
  });

  it('a taken slug throws 409 after the claim and before any company row (transaction rolls the claim back)', async () => {
    const { svc, statements } = makeService({ inviteClaimed: true, slugTaken: true });
    await expect(svc.register(dto)).rejects.toThrow(/already taken/);
    expect(statements.some((s) => s.includes('INSERT INTO companies'))).toBe(false);
  });
});

describe('hashInviteToken', () => {
  it('is a deterministic 64-char hex digest that differs from the token', () => {
    expect(hashInviteToken('x')).toBe(hashInviteToken('x'));
    expect(hashInviteToken('x')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashInviteToken('x')).not.toBe('x');
  });
});

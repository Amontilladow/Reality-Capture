import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WorkforceAgentService, WORKFORCE_AGENT_INSTALLER_URL } from './workforce-agent.service';
import { normaliseEnrollmentCode, sha256Hex } from '../../cad-agents/cad-tokens';
import type { DatabaseService } from '../../../database/database.service';

type Call = { text: string; values: unknown[] };

// A fake tagged-template sql that answers each query from a queue of row sets and records what it ran.
function fakeDb(answers: unknown[][]) {
  const calls: Call[] = [];
  const sql = (s: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: s.join('?').replace(/\s+/g, ' '), values });
    return Promise.resolve(answers.shift() ?? []);
  };
  const db = {
    withTenant: jest.fn((_c: string, cb: (s: unknown) => unknown) => cb(sql)),
    withSystemBypass: jest.fn((cb: (s: unknown) => unknown) => cb(sql)),
  } as unknown as DatabaseService;
  return { db, calls };
}

describe('WorkforceAgentService', () => {
  it('creates a single-use code for one employee and stores only its hash', async () => {
    const { db, calls } = fakeDb([[{ id: 'u-7', fullName: 'Rahul K', email: 'r@m4.com', isActive: true }], []]);
    const out = await new WorkforceAgentService(db).createEnrollmentCode('co-1', 'admin-1', 'u-7');
    expect(out.code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    expect(out.employee).toEqual({ id: 'u-7', name: 'Rahul K' });
    expect(out.installerUrl).toBe(WORKFORCE_AGENT_INSTALLER_URL);
    const insert = calls[1];
    expect(insert.text).toContain('INSERT INTO workforce_agent_enrollment_codes');
    expect(insert.values).toContain(sha256Hex(out.code));
    expect(insert.values).not.toContain(out.code);
    expect(new Date(out.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 3600 * 1000);
  });

  it('refuses a code for someone outside the company or deactivated', async () => {
    await expect(new WorkforceAgentService(fakeDb([[]]).db).createEnrollmentCode('co-1', 'a', 'other')).rejects.toBeInstanceOf(NotFoundException);
    await expect(new WorkforceAgentService(fakeDb([[{ id: 'u', fullName: 'X', email: 'x', isActive: false }]]).db)
      .createEnrollmentCode('co-1', 'a', 'u')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('enrolls a PC: consumes the code, stores only the token hash, and returns the token once', async () => {
    const { db, calls } = fakeDb([
      [{ id: 'code-1', companyId: 'co-1', userId: 'u-7' }],          // consume code
      [{ fullName: 'Rahul K', email: 'r@m4.com', isActive: true }],    // employee
      [{ id: 'dev-9' }],                                               // insert device
      [],                                                               // link code -> device
      [{ screenshotEnabled: true, windowTitleEnabled: false, screenshotIntervalMinutes: 45 }], // config
    ]);
    const out = await new WorkforceAgentService(db).enroll({ code: 'k7q2 9mxa-4trb h3zp', hostname: 'DRAFT-07', agentVersion: '0.1.0' });
    expect(calls[0].values).toEqual([sha256Hex(normaliseEnrollmentCode('K7Q2-9MXA-4TRB-H3ZP'))]);
    expect(out.token).toMatch(/^wfa_/);
    expect(out.deviceId).toBe('dev-9');
    expect(out.employeeName).toBe('Rahul K');
    expect(calls[2].values).toContain(sha256Hex(out.token));
    expect(calls[2].values).not.toContain(out.token);
    expect(out.config).toEqual({ screenshotEnabled: true, screenshotIntervalMinutes: 45, windowTitleEnabled: false, sampleSeconds: 10, flushSeconds: 60 });
  });

  it('refuses a wrong, used or expired code with ENROLLMENT_CODE_INVALID', async () => {
    const err = await new WorkforceAgentService(fakeDb([[]]).db).enroll({ code: 'AAAA-BBBB-CCCC-DDDD' }).catch(e => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).getResponse()).toMatchObject({ code: 'ENROLLMENT_CODE_INVALID' });
  });

  it('gives the agent safe defaults when the company has no settings row yet', async () => {
    expect(await new WorkforceAgentService(fakeDb([[]]).db).config('co-1'))
      .toEqual({ screenshotEnabled: false, screenshotIntervalMinutes: 30, windowTitleEnabled: false, sampleSeconds: 10, flushSeconds: 60 });
  });
});

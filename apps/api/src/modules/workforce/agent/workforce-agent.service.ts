import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { DatabaseService } from '../../../database/database.service';
import { newEnrollmentCode, normaliseEnrollmentCode, sha256Hex } from '../../cad-agents/cad-tokens';
import { WORKFORCE_AGENT_TOKEN_PREFIX } from './workforce-agent-auth.guard';
import type { EnrollWorkforceAgentDto, WorkforceAgentHeartbeatDto } from './dto/agent.dto';

/** Fixed download address of the Windows installer, published by .github/workflows/workforce-agent.yml. */
export const WORKFORCE_AGENT_INSTALLER_URL =
  'https://github.com/Amontilladow/Reality-Capture/releases/download/workforce-agent-latest/M4OS-WorkforceAgent-Setup.exe';

/** An enrollment code is good for 7 days, once. */
export const WORKFORCE_ENROLLMENT_CODE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface WorkforceAgentConfig {
  screenshotEnabled: boolean;
  screenshotIntervalMinutes: number;
  windowTitleEnabled: boolean;
  sampleSeconds: number;
  flushSeconds: number;
}

export function newWorkforceDeviceToken(): string {
  return `${WORKFORCE_AGENT_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
}

@Injectable()
export class WorkforceAgentService {
  constructor(private readonly db: DatabaseService) {}

  /** Super admin: a single-use code that enrolls one PC for one employee of this company. */
  async createEnrollmentCode(companyId: string, createdBy: string, userId: string) {
    const code = newEnrollmentCode();
    const expiresAt = new Date(Date.now() + WORKFORCE_ENROLLMENT_CODE_TTL_MS).toISOString();
    return this.db.withTenant(companyId, async (sql) => {
      // RLS scopes users to this company, so another company's user id is simply not found.
      const [employee] = await sql<{ id: string; fullName: string; email: string; isActive: boolean }[]>`
        SELECT id, TRIM(first_name || ' ' || last_name) AS full_name, email, is_active FROM users WHERE id = ${userId}`;
      if (!employee) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'That person is not in this company.' });
      if (!employee.isActive) throw new BadRequestException({ code: 'USER_INACTIVE', message: 'That account is deactivated.' });
      await sql`
        INSERT INTO workforce_agent_enrollment_codes (company_id, user_id, code_hash, created_by, expires_at)
        VALUES (${companyId}, ${userId}, ${sha256Hex(code)}, ${createdBy}, ${expiresAt})`;
      return {
        code, expiresAt, installerUrl: WORKFORCE_AGENT_INSTALLER_URL,
        employee: { id: employee.id, name: employee.fullName || employee.email },
      };
    });
  }

  /** Agent: exchange a code for a device token. The code row is consumed atomically. */
  async enroll(dto: EnrollWorkforceAgentDto) {
    const codeHash = sha256Hex(normaliseEnrollmentCode(dto.code));
    const token = newWorkforceDeviceToken();
    // System bypass: the company is what the code resolves.
    const result = await this.db.withSystemBypass(async (sql) => {
      const [code] = await sql<{ id: string; companyId: string; userId: string }[]>`
        UPDATE workforce_agent_enrollment_codes SET used_at = NOW()
        WHERE code_hash = ${codeHash} AND used_at IS NULL AND expires_at > NOW()
        RETURNING id, company_id, user_id`;
      if (!code) return null;
      const [employee] = await sql<{ fullName: string; email: string; isActive: boolean }[]>`
        SELECT TRIM(first_name || ' ' || last_name) AS full_name, email, is_active FROM users WHERE id = ${code.userId} AND company_id = ${code.companyId}`;
      if (!employee?.isActive) return null;
      const [device] = await sql<{ id: string }[]>`
        INSERT INTO devices (company_id, user_id, platform, hostname, agent_version, os_version, token_hash, last_seen_at)
        VALUES (${code.companyId}, ${code.userId}, 'windows', ${dto.hostname ?? null}, ${dto.agentVersion ?? null},
          ${dto.osVersion ?? null}, ${sha256Hex(token)}, NOW())
        RETURNING id`;
      await sql`UPDATE workforce_agent_enrollment_codes SET used_by_device_id = ${device.id} WHERE id = ${code.id}`;
      return { companyId: code.companyId, deviceId: device.id, employeeName: employee.fullName || employee.email };
    });
    if (!result) {
      throw new BadRequestException({ code: 'ENROLLMENT_CODE_INVALID', message: 'This enrollment code is wrong, already used or expired. Ask the super admin for a new one.' });
    }
    return { token, deviceId: result.deviceId, employeeName: result.employeeName, config: await this.config(result.companyId) };
  }

  async heartbeat(companyId: string, deviceId: string, dto: WorkforceAgentHeartbeatDto): Promise<WorkforceAgentConfig> {
    await this.db.withTenant(companyId, sql => sql`
      UPDATE devices SET last_seen_at = NOW(), agent_version = COALESCE(${dto.agentVersion ?? null}, agent_version)
      WHERE id = ${deviceId}`);
    return this.config(companyId);
  }

  async touch(companyId: string, deviceId: string): Promise<void> {
    await this.db.withTenant(companyId, sql => sql`UPDATE devices SET last_seen_at = NOW() WHERE id = ${deviceId}`);
  }

  async config(companyId: string): Promise<WorkforceAgentConfig> {
    const [s] = await this.db.withTenant(companyId, sql => sql<{ screenshotEnabled: boolean; windowTitleEnabled: boolean; screenshotIntervalMinutes: number | null }[]>`
      SELECT screenshot_enabled, window_title_enabled, screenshot_interval_minutes
      FROM workforce_privacy_settings WHERE company_id = ${companyId}`);
    return {
      screenshotEnabled: !!s?.screenshotEnabled,
      screenshotIntervalMinutes: Number(s?.screenshotIntervalMinutes ?? 30),
      windowTitleEnabled: !!s?.windowTitleEnabled,
      sampleSeconds: 10,
      flushSeconds: 60,
    };
  }
}

import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CAD_AGENT_DEFAULT_POLICY, type CadAgent, type CadAgentAvailability, type CadAgentPolicy, type CadEnrollmentCode,
} from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import {
  CAD_ENROLLMENT_CODE_TTL_HOURS, CAD_HEARTBEAT_SECONDS, CAD_LEASE_RENEW_SECONDS, CAD_LEASE_SECONDS, CAD_OFFLINE_AFTER_SECONDS,
} from './cad-agent.constants';
import { newDeviceToken, newEnrollmentCode, normaliseEnrollmentCode, sha256Hex } from './cad-tokens';
import type { CadHeartbeatDto, EnrollCadAgentDto, UpdateCadAgentDto } from './dto/cad-agent.dto';

export interface CadAgentRow {
  id: string; companyId: string; name: string; agentVersion: string | null; osVersion: string | null;
  autocadProduct: string | null; autocadVersion: string | null; accoreconsolePath: string | null; accoreconsoleFound: boolean;
  qcToolSha256: string | null; health: Record<string, unknown>; availability: CadAgentAvailability; availabilityReason: string | null;
  cpuLoadPct: number | null; memoryAvailableMb: number | null; lastHeartbeatAt: string | Date | null; currentJobId: string | null;
  currentJobFilename?: string | null; policy: CadAgentPolicy; enabled: boolean; revokedAt: string | Date | null;
  revokedReason: string | null; createdAt: string | Date;
}

/** What every heartbeat and enrollment answer tells the agent: timings and its scheduling policy. */
export interface CadAgentDirectives {
  heartbeatSeconds: number;
  leaseSeconds: number;
  leaseRenewSeconds: number;
  policy: Required<CadAgentPolicy>;
  /** SHA-256 of the approved official QC tool (CAD_QC_TOOL_SHA256). The agent refuses jobs if its FAS differs. */
  approvedQcToolSha256: string | null;
  /** Controlled update offered by an administrator (CAD_AGENT_LATEST_VERSION + URL + SHA-256); null = none. */
  update: { version: string; url: string; sha256: string } | null;
}

// Enrollment, heartbeat, revocation and the admin list for CAD workstations. Job scheduling lives in
// CadJobsService. Everything here is operational data; see migration 129 for what is deliberately absent.
@Injectable()
export class CadAgentsService {
  private readonly approvedQcToolSha256: string | null;
  private readonly updateOffer: CadAgentDirectives['update'];

  constructor(private readonly db: DatabaseService, config: ConfigService) {
    const fas = (config.get<string>('CAD_QC_TOOL_SHA256') ?? '').trim().toLowerCase();
    this.approvedQcToolSha256 = /^[a-f0-9]{64}$/.test(fas) ? fas : null;
    // An update is offered only when all three are set and well-formed; the agent re-checks the SHA-256 itself.
    const version = (config.get<string>('CAD_AGENT_LATEST_VERSION') ?? '').trim();
    const url = (config.get<string>('CAD_AGENT_UPDATE_URL') ?? '').trim();
    const sha = (config.get<string>('CAD_AGENT_UPDATE_SHA256') ?? '').trim().toLowerCase();
    this.updateOffer = /^\d+\.\d+\.\d+$/.test(version) && url.startsWith('https://') && /^[a-f0-9]{64}$/.test(sha) ? { version, url, sha256: sha } : null;
  }

  get approvedQcTool(): string | null { return this.approvedQcToolSha256; }

  async createEnrollmentCode(companyId: string, userId: string, label?: string): Promise<CadEnrollmentCode> {
    const code = newEnrollmentCode();
    const [row] = await this.db.withTenant(companyId, sql => sql<{ id: string; label: string | null; expiresAt: Date }[]>`
      INSERT INTO cad_agent_enrollment_codes (company_id, code_hash, label, created_by, expires_at)
      VALUES (${companyId}, ${sha256Hex(code)}, ${label ?? null}, ${userId}, now() + make_interval(hours => ${CAD_ENROLLMENT_CODE_TTL_HOURS}))
      RETURNING id, label, expires_at
    `);
    return { id: row.id, code, label: row.label ?? undefined, expiresAt: iso(row.expiresAt)! };
  }

  /**
   * Exchanges a single-use code for a device token. The code is consumed in the same statement that checks it
   * (UPDATE ... WHERE used_at IS NULL AND expires_at > now()), so two workstations can never use one code.
   */
  async enroll(dto: EnrollCadAgentDto): Promise<{ agentId: string; token: string; directives: CadAgentDirectives }> {
    const codeHash = sha256Hex(normaliseEnrollmentCode(dto.code));
    const token = newDeviceToken();
    // System bypass: the company is what the code resolves. The code row is locked and consumed atomically.
    const agent = await this.db.withSystemBypass(async (sql) => {
      const [code] = await sql<{ id: string; companyId: string; createdBy: string }[]>`
        UPDATE cad_agent_enrollment_codes SET used_at = now()
        WHERE code_hash = ${codeHash} AND used_at IS NULL AND expires_at > now()
        RETURNING id, company_id, created_by
      `;
      if (!code) return null;
      const [row] = await sql<CadAgentRow[]>`
        INSERT INTO cad_agents (company_id, name, token_hash, agent_version, os_version, autocad_product, autocad_version,
          accoreconsole_path, accoreconsole_found, qc_tool_sha256, enrolled_by, policy)
        VALUES (${code.companyId}, ${dto.name}, ${sha256Hex(token)}, ${dto.agentVersion ?? null}, ${dto.osVersion ?? null},
          ${dto.autocadProduct ?? null}, ${dto.autocadVersion ?? null}, ${dto.accoreconsolePath ?? null}, ${dto.accoreconsoleFound ?? false},
          ${dto.qcToolSha256 ?? null}, ${code.createdBy}, '{}'::jsonb)
        RETURNING *
      `;
      await sql`UPDATE cad_agent_enrollment_codes SET used_by_agent_id = ${row.id} WHERE id = ${code.id}`;
      await sql`
        INSERT INTO cad_job_events (company_id, agent_id, actor_id, event_type, detail)
        VALUES (${code.companyId}, ${row.id}, ${code.createdBy}, 'AGENT_ENROLLED', ${sql.json({ name: dto.name, agentVersion: dto.agentVersion ?? null })})
      `;
      return row;
    });
    if (!agent) {
      throw new UnauthorizedException({ code: 'CAD_ENROLLMENT_CODE_INVALID', message: 'This enrollment code is wrong, already used or expired. Ask an administrator for a new one.' });
    }
    return { agentId: agent.id, token, directives: this.directives(agent.policy) };
  }

  async heartbeat(companyId: string, agentId: string, dto: CadHeartbeatDto): Promise<CadAgentDirectives & { revoked: false }> {
    const [row] = await this.db.withTenant(companyId, sql => sql<CadAgentRow[]>`
      UPDATE cad_agents SET
        name = ${dto.name}, agent_version = ${dto.agentVersion ?? null}, os_version = ${dto.osVersion ?? null},
        autocad_product = ${dto.autocadProduct ?? null}, autocad_version = ${dto.autocadVersion ?? null},
        accoreconsole_path = ${dto.accoreconsolePath ?? null}, accoreconsole_found = ${dto.accoreconsoleFound ?? false},
        qc_tool_sha256 = ${dto.qcToolSha256 ?? null}, availability = ${dto.availability}, availability_reason = ${dto.availabilityReason ?? null},
        cpu_load_pct = ${dto.cpuLoadPct ?? null}, memory_available_mb = ${dto.memoryAvailableMb ?? null},
        health = ${sql.json(sanitiseHealth(dto.health))}, last_heartbeat_at = now()
      WHERE id = ${agentId}
      RETURNING *
    `);
    if (!row) throw new NotFoundException('CAD agent not found.');
    return { ...this.directives(row.policy), revoked: false };
  }

  async list(companyId: string): Promise<CadAgent[]> {
    const rows = await this.db.withTenant(companyId, sql => sql<CadAgentRow[]>`
      SELECT a.*, j.source_filename AS current_job_filename
      FROM cad_agents a LEFT JOIN cad_jobs j ON j.id = a.current_job_id
      ORDER BY a.revoked_at NULLS FIRST, a.name
    `);
    return rows.map(toAgent);
  }

  async update(companyId: string, agentId: string, userId: string, dto: UpdateCadAgentDto): Promise<CadAgent> {
    const [row] = await this.db.withTenant(companyId, async (sql) => {
      const [current] = await sql<CadAgentRow[]>`SELECT * FROM cad_agents WHERE id = ${agentId}`;
      if (!current) return [];
      const policy = dto.policy ? { ...current.policy, ...stripUndefined(dto.policy as Record<string, unknown>) } : current.policy;
      if (policy.workingHoursStart && !policy.workingHoursEnd) throw new BadRequestException('Set both working-hour times, or neither.');
      const updated = await sql<CadAgentRow[]>`
        UPDATE cad_agents SET enabled = ${dto.enabled ?? current.enabled}, policy = ${sql.json(policy as never)}
        WHERE id = ${agentId} RETURNING *
      `;
      await sql`
        INSERT INTO cad_job_events (company_id, agent_id, actor_id, event_type, detail)
        VALUES (${companyId}, ${agentId}, ${userId}, 'AGENT_UPDATED', ${sql.json({ enabled: dto.enabled ?? null, policy: (dto.policy ?? null) as never })})
      `;
      return updated;
    });
    if (!row) throw new NotFoundException('CAD agent not found.');
    return toAgent(row);
  }

  /**
   * Revocation takes effect on the device's next request (the guard refuses it). A job it was running goes
   * straight back to the queue for another workstation, without counting as a failed attempt.
   */
  async revoke(companyId: string, agentId: string, userId: string, reason?: string): Promise<CadAgent> {
    const [row] = await this.db.withTenant(companyId, async (sql) => {
      const updated = await sql<CadAgentRow[]>`
        UPDATE cad_agents SET revoked_at = COALESCE(revoked_at, now()), revoked_by = ${userId}, revoked_reason = ${reason ?? null},
          enabled = false, availability = 'UNAVAILABLE', current_job_id = NULL
        WHERE id = ${agentId} RETURNING *
      `;
      if (!updated[0]) return [];
      const released = await sql<{ id: string; status: string; attempt: number }[]>`
        UPDATE cad_jobs SET status = 'WAITING', agent_id = NULL, lease_token = NULL, lease_expires_at = NULL,
          attempt = GREATEST(attempt - 1, 0), next_attempt_at = NULL, updated_at = now()
        WHERE agent_id = ${agentId} AND status IN ('CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING')
        RETURNING id, status, attempt
      `;
      await sql`
        INSERT INTO cad_job_events (company_id, agent_id, actor_id, event_type, detail)
        VALUES (${companyId}, ${agentId}, ${userId}, 'AGENT_REVOKED', ${sql.json({ reason: reason ?? null, releasedJobs: released.map(r => r.id) })})
      `;
      for (const j of released) {
        await sql`
          INSERT INTO cad_job_events (company_id, job_id, agent_id, actor_id, event_type, to_status, attempt, detail)
          VALUES (${companyId}, ${j.id}, ${agentId}, ${userId}, 'REQUEUED_AGENT_REVOKED', 'WAITING', ${j.attempt}, '{}'::jsonb)
        `;
      }
      return updated;
    });
    if (!row) throw new NotFoundException('CAD agent not found.');
    return toAgent(row);
  }

  directives(policy: CadAgentPolicy | null | undefined): CadAgentDirectives {
    return {
      heartbeatSeconds: CAD_HEARTBEAT_SECONDS,
      leaseSeconds: CAD_LEASE_SECONDS,
      leaseRenewSeconds: CAD_LEASE_RENEW_SECONDS,
      policy: { ...CAD_AGENT_DEFAULT_POLICY, ...stripUndefined((policy ?? {}) as Record<string, unknown>) } as Required<CadAgentPolicy>,
      approvedQcToolSha256: this.approvedQcToolSha256,
      update: this.updateOffer,
    };
  }
}

// Health is a small map of check name -> boolean / short code. Anything else is dropped, so free text
// (paths with user names, window titles) can never be stored through it.
export function sanitiseHealth(health: Record<string, unknown> | undefined): Record<string, boolean | number | string> {
  const out: Record<string, boolean | number | string> = {};
  for (const [k, v] of Object.entries(health ?? {}).slice(0, 30)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)) continue;
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
    else if (typeof v === 'string' && /^[A-Z0-9_.-]{1,40}$/.test(v)) out[k] = v;
  }
  return out;
}

export function isOnline(lastHeartbeatAt: string | Date | null, now = Date.now()): boolean {
  if (!lastHeartbeatAt) return false;
  return now - new Date(lastHeartbeatAt).getTime() <= CAD_OFFLINE_AFTER_SECONDS * 1000;
}

export function toAgent(r: CadAgentRow): CadAgent {
  return {
    id: r.id, name: r.name, agentVersion: r.agentVersion ?? undefined, osVersion: r.osVersion ?? undefined,
    autocadProduct: r.autocadProduct ?? undefined, autocadVersion: r.autocadVersion ?? undefined,
    accoreconsoleFound: r.accoreconsoleFound, qcToolSha256: r.qcToolSha256 ?? undefined,
    availability: r.availability, availabilityReason: r.availabilityReason ?? undefined,
    online: !r.revokedAt && isOnline(r.lastHeartbeatAt), cpuLoadPct: r.cpuLoadPct ?? undefined,
    memoryAvailableMb: r.memoryAvailableMb ?? undefined, lastHeartbeatAt: iso(r.lastHeartbeatAt),
    currentJobId: r.currentJobId ?? undefined, currentJobFilename: r.currentJobFilename ?? undefined,
    policy: r.policy ?? {}, enabled: r.enabled, revokedAt: iso(r.revokedAt), revokedReason: r.revokedReason ?? undefined,
    createdAt: iso(r.createdAt)!,
  };
}

export function iso(v: string | Date | null | undefined): string | undefined {
  if (!v) return undefined;
  return v instanceof Date ? v.toISOString() : v;
}

function stripUndefined(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}


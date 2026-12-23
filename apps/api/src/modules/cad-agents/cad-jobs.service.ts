import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { errorMessage } from '../../common/exceptions/error-message';
import JSZip from 'jszip';
import {
  CAD_JOB_STATUS_LABEL, type CadJob, type CadJobEvent, type CadJobOutput, type CadJobStatus, type CadQcParseResult, type CadQcRow,
} from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { StorageService } from '../storage/storage.service';
import {
  CAD_DEFAULT_TIMEOUT_SECONDS, CAD_DWG_FORMAT, CAD_LEASE_RENEW_SECONDS, CAD_LEASE_SECONDS, CAD_MAX_OUTPUT_BYTES,
  CAD_RETRY_BACKOFF_BASE_SECONDS, CAD_SWEEP_GRACE_SECONDS, CAD_UPLOAD_URL_SECONDS, CAD_VERIFY_DOWNLOAD_MAX_BYTES,
} from './cad-agent.constants';
import type { CadAgentContext } from './cad-agent-auth.guard';
import { CadAgentsService, iso } from './cad-agents.service';
import { parseQcReport } from './cad-qc-parser';
import { sha256Hex } from './cad-tokens';
import type { CadCompleteDto, CadFailDto, CadProgressDto } from './dto/cad-agent.dto';

export interface CadJobRow {
  id: string; companyId: string; projectId: string; gisPrepJobId: string | null; sourceOutputPath: string; sourceFilename: string;
  sourceStorageKey: string; sourceSha256: string | null; status: CadJobStatus; priority: number; attempt: number; maxAttempts: number;
  timeoutSeconds: number; nextAttemptAt: string | Date | null; agentId: string | null; agentName?: string | null; leaseToken: string | null;
  leaseExpiresAt: string | Date | null; claimedAt: string | Date | null; startedAt: string | Date | null; finishedAt: string | Date | null;
  outputs: CadJobOutput[] | null; packageStorageKey: string | null; dwgVersion: string | null; autocadVersion: string | null;
  qcToolSha256: string | null; qcErrorCount: number | null; qcWarningCount: number | null; qcRows: CadQcRow[] | null;
  qcReportParsed: boolean | null; execution: Record<string, unknown> | null; errorMessage: string | null; createdBy: string | null;
  createdAt: string | Date; updatedAt: string | Date;
}

/** Everything the agent needs to run one job. The input URL is short-lived and only for this file. */
export interface CadClaimedJob {
  jobId: string;
  leaseToken: string;
  attempt: number;
  maxAttempts: number;
  sourceFilename: string;
  sourceSha256: string | null;
  inputUrl: string;
  timeoutSeconds: number;
  leaseSeconds: number;
  leaseRenewSeconds: number;
  dwgFormat: string;
  approvedQcToolSha256: string | null;
}

const ACTIVE: CadJobStatus[] = ['CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING'];
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,199}$/;
const CONTENT_TYPES: Record<string, string> = {
  dwg: 'application/acad', err: 'text/plain; charset=windows-1252', log: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8',
  json: 'application/json', zip: 'application/zip',
};

// The CAD job queue: creation from a finished GIS preparation run, claiming with leases (SQL functions in
// migration 129), progress, verified completion and recovery. The GIS preparation workflow itself
// (gis_prep_jobs, the 'gis-prep' Bull queue) is not changed by anything here.
@Injectable()
export class CadJobsService {
  private readonly logger = new Logger(CadJobsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly agents: CadAgentsService,
  ) {}

  // ── Creation ──────────────────────────────────────────────────────────────

  /**
   * Creates one CAD job per prepared DXF of a finished GIS run (output/*.dxf in its package). Idempotent:
   * an output that already has a live job is skipped (unique index), so a repeated call never duplicates work.
   */
  async createForGisJob(companyId: string, projectId: string, gisPrepJobId: string, userId: string | null, outputPaths?: string[]): Promise<CadJob[]> {
    const [gis] = await this.db.withTenant(companyId, sql => sql<{ id: string; status: string; outputs: { path: string; storageKey: string; sizeBytes: number }[] | null }[]>`
      SELECT id, status, outputs FROM gis_prep_jobs WHERE id = ${gisPrepJobId} AND project_id = ${projectId}
    `);
    if (!gis) throw new NotFoundException(`GIS preparation job ${gisPrepJobId} not found.`);
    if (gis.status === 'QUEUED' || gis.status === 'RUNNING') {
      throw new BadRequestException('GIS preparation is still running. The CAD step starts when it has finished.');
    }
    const prepared = preparedDrawings(gis.outputs ?? []);
    const chosen = outputPaths?.length ? prepared.filter(o => outputPaths.includes(o.path)) : prepared;
    if (chosen.length === 0) {
      throw new BadRequestException('This GIS preparation run has no prepared DXF drawing to send to a CAD workstation.');
    }

    const created: CadJob[] = [];
    for (const out of chosen) {
      const body = await this.storage.download(out.storageKey);
      const filename = out.path.split('/').pop()!;
      const rows = await this.db.withTenant(companyId, async (sql) => {
        const inserted = await sql<CadJobRow[]>`
          INSERT INTO cad_jobs (company_id, project_id, gis_prep_job_id, source_output_path, source_filename, source_storage_key,
            source_sha256, timeout_seconds, created_by)
          VALUES (${companyId}, ${projectId}, ${gisPrepJobId}, ${out.path}, ${filename}, ${out.storageKey}, ${sha256Hex(body)},
            ${CAD_DEFAULT_TIMEOUT_SECONDS}, ${userId})
          ON CONFLICT (gis_prep_job_id, source_output_path) WHERE status IN ('WAITING', 'CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING')
          DO NOTHING
          RETURNING *
        `;
        if (inserted[0]) {
          await sql`
            INSERT INTO cad_job_events (company_id, job_id, actor_id, event_type, to_status, attempt, detail)
            VALUES (${companyId}, ${inserted[0].id}, ${userId}, 'CREATED', 'WAITING', 0,
              ${sql.json({ gisPrepJobId, sourceOutputPath: out.path, sourceSha256: inserted[0].sourceSha256 })})
          `;
        }
        return inserted;
      });
      if (rows[0]) created.push(toCadJob(rows[0]));
    }
    return created;
  }

  // ── Engineer views ────────────────────────────────────────────────────────

  async listForGisJob(companyId: string, projectId: string, gisPrepJobId: string): Promise<CadJob[]> {
    const rows = await this.db.withTenant(companyId, sql => sql<CadJobRow[]>`
      SELECT j.*, a.name AS agent_name FROM cad_jobs j LEFT JOIN cad_agents a ON a.id = j.agent_id
      WHERE j.project_id = ${projectId} AND j.gis_prep_job_id = ${gisPrepJobId}
      ORDER BY j.created_at DESC LIMIT 100
    `);
    return Promise.all(rows.map(r => this.withUrls(toCadJob(r), r)));
  }

  async getJob(companyId: string, projectId: string, cadJobId: string): Promise<CadJob> {
    const { row, events } = await this.db.withTenant(companyId, async (sql) => {
      const [r] = await sql<CadJobRow[]>`
        SELECT j.*, a.name AS agent_name FROM cad_jobs j LEFT JOIN cad_agents a ON a.id = j.agent_id
        WHERE j.id = ${cadJobId} AND j.project_id = ${projectId}
      `;
      const ev = r ? await sql<EventRow[]>`
        SELECT e.*, a.name AS agent_name FROM cad_job_events e LEFT JOIN cad_agents a ON a.id = e.agent_id
        WHERE e.job_id = ${cadJobId} ORDER BY e.id
      ` : [];
      return { row: r, events: ev };
    });
    if (!row) throw new NotFoundException(`CAD job ${cadJobId} not found.`);
    const job = await this.withUrls(toCadJob(row), row);
    job.events = events.map(toEvent);
    return job;
  }

  // ── Agent protocol ────────────────────────────────────────────────────────

  async claim(agent: CadAgentContext, idle: boolean): Promise<CadClaimedJob | null> {
    const approved = this.agents.approvedQcTool;
    const row = await this.db.withTenant(agent.companyId, async (sql) => {
      const [a] = await sql<{ qcToolSha256: string | null; accoreconsoleFound: boolean; availability: string; policy: { preferIdleGraceSeconds?: number } }[]>`
        SELECT qc_tool_sha256, accoreconsole_found, availability, policy FROM cad_agents WHERE id = ${agent.agentId}
      `;
      if (!a || !a.accoreconsoleFound) return null;                       // not ready: never hand it work
      if (approved && a.qcToolSha256 !== approved) return null;           // not the approved official QC tool
      const grace = a.policy?.preferIdleGraceSeconds ?? this.agents.directives(a.policy).policy.preferIdleGraceSeconds;
      const [j] = await sql<CadJobRow[]>`SELECT * FROM cad_claim_job(${agent.agentId}, ${idle}, ${CAD_LEASE_SECONDS}, ${grace})`;
      return j ?? null;
    });
    if (!row) return null;
    return {
      jobId: row.id, leaseToken: row.leaseToken!, attempt: row.attempt, maxAttempts: row.maxAttempts,
      sourceFilename: row.sourceFilename, sourceSha256: row.sourceSha256,
      inputUrl: await this.storage.getReadUrl(row.sourceStorageKey, CAD_UPLOAD_URL_SECONDS),
      timeoutSeconds: row.timeoutSeconds, leaseSeconds: CAD_LEASE_SECONDS, leaseRenewSeconds: CAD_LEASE_RENEW_SECONDS,
      dwgFormat: CAD_DWG_FORMAT, approvedQcToolSha256: approved,
    };
  }

  /** Lease renewal (status omitted) or one step forward. A lost lease answers 409 CAD_LEASE_LOST: stop work. */
  async progress(agent: CadAgentContext, jobId: string, dto: CadProgressDto): Promise<{ status: CadJobStatus; leaseExpiresAt: string; cancelled: false }> {
    const row = await this.transition(agent, jobId, dto.leaseToken, dto.status ?? null, dto.detail ?? {});
    return { status: row.status, leaseExpiresAt: iso(row.leaseExpiresAt)!, cancelled: false };
  }

  /** contentType must be sent unchanged on the PUT: it is part of the presigned signature. */
  async uploadUrls(agent: CadAgentContext, jobId: string, leaseToken: string, files: string[]): Promise<{ files: { name: string; storageKey: string; uploadUrl: string; contentType: string }[] }> {
    const row = await this.transition(agent, jobId, leaseToken, null, {});
    const out = [];
    for (const name of files) {
      if (!SAFE_NAME.test(name) || name.includes('..')) throw new BadRequestException(`File name "${name}" is not allowed.`);
      const storageKey = `${outputPrefix(row)}/${name}`;
      const type = contentType(name);
      const { uploadUrl } = await this.storage.getUploadUrl(storageKey, type, CAD_MAX_OUTPUT_BYTES);
      out.push({ name, storageKey, uploadUrl, contentType: type });
    }
    return { files: out };
  }

  /**
   * Accepts the results only after checking them in storage: every file exists at the key issued for this job
   * and attempt, has the declared size and SHA-256, the DWG header is the expected format, and the .err parses.
   * The .err is kept exactly as uploaded; the parsed rows are a display copy. Calling again after a dropped
   * response returns the same result (idempotent).
   */
  async complete(agent: CadAgentContext, jobId: string, dto: CadCompleteDto): Promise<CadJob> {
    const [current] = await this.db.withTenant(agent.companyId, sql => sql<CadJobRow[]>`SELECT * FROM cad_jobs WHERE id = ${jobId}`);
    if (!current) throw new NotFoundException(`CAD job ${jobId} not found.`);
    if ((current.status === 'COMPLETED' || current.status === 'REVIEW_REQUIRED') && current.agentId === agent.agentId
        && sameOutputs(current.outputs ?? [], dto.outputs)) {
      return toCadJob(current);                                            // repeated completion: already done
    }
    if (!ACTIVE.includes(current.status) || current.agentId !== agent.agentId || current.leaseToken !== dto.leaseToken) {
      throw new ConflictException({ code: 'CAD_LEASE_LOST', message: 'This workstation no longer holds this job.' });
    }

    const verified = await this.verifyOutputs(current, dto.outputs);
    const qc = parseQcReport(verified.errBody);
    const status: CadJobStatus = qc.parsed && qc.totalErrors === 0 ? 'COMPLETED' : 'REVIEW_REQUIRED';
    const packageKey = `${outputPrefix(current)}/package.zip`;
    await this.storage.upload(packageKey, await this.buildPackage(current, verified, qc, dto), CONTENT_TYPES.zip);

    const problems = [...verified.problems, ...qc.problems];
    const updated = await this.db.withTenant(agent.companyId, async (sql) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const j = (v: unknown) => sql.json(v as any);
      const [u] = await sql<CadJobRow[]>`
        UPDATE cad_jobs SET status = ${status}, outputs = ${j(verified.outputs)}, package_storage_key = ${packageKey},
          dwg_version = ${verified.dwgVersion}, autocad_version = ${dto.autocadVersion ?? null}, qc_tool_sha256 = ${dto.qcToolSha256 ?? null},
          qc_error_count = ${qc.totalErrors}, qc_warning_count = ${qc.warnings}, qc_rows = ${j(qc.rows)}, qc_report_parsed = ${qc.parsed},
          execution = ${j(dto.execution ?? {})}, error_message = ${problems.length ? problems.join(' ') : null},
          lease_token = NULL, lease_expires_at = NULL, finished_at = now(), updated_at = now()
        WHERE id = ${jobId} AND agent_id = ${agent.agentId} AND lease_token = ${dto.leaseToken}
          AND status IN ('CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING')
        RETURNING *
      `;
      if (!u) return null;
      await sql`UPDATE cad_agents SET current_job_id = NULL, availability = 'AVAILABLE' WHERE id = ${agent.agentId} AND current_job_id = ${jobId}`;
      await sql`
        INSERT INTO cad_job_events (company_id, job_id, agent_id, event_type, from_status, to_status, attempt, detail)
        VALUES (${agent.companyId}, ${jobId}, ${agent.agentId}, ${status}, ${current.status}, ${status}, ${current.attempt},
          ${j({ qcErrorCount: qc.totalErrors, qcReportParsed: qc.parsed, dwgVersion: verified.dwgVersion, problems,
            files: verified.outputs.map(o => ({ kind: o.kind, name: o.name, sha256: o.sha256, sizeBytes: o.sizeBytes })) })})
      `;
      return u;
    });
    if (!updated) throw new ConflictException({ code: 'CAD_LEASE_LOST', message: 'This workstation no longer holds this job.' });
    return toCadJob(updated);
  }

  async fail(agent: CadAgentContext, jobId: string, dto: CadFailDto): Promise<{ status: CadJobStatus; willRetry: boolean }> {
    const result = await this.db.withTenant(agent.companyId, async (sql) => {
      const [cur] = await sql<CadJobRow[]>`
        SELECT * FROM cad_jobs WHERE id = ${jobId} AND agent_id = ${agent.agentId} AND lease_token = ${dto.leaseToken}
          AND status IN ('CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING') FOR UPDATE
      `;
      if (!cur) return null;
      // A workstation that was not ready (QC tool missing, AutoCAD not found) or restarted mid-job does not
      // use up one of the drawing's attempts: the drawing did nothing wrong.
      const notCounted = dto.reason === 'AGENT_NOT_READY' || dto.reason === 'AGENT_RESTARTED';
      const attempt = notCounted ? Math.max(cur.attempt - 1, 0) : cur.attempt;
      const retry = dto.retryable && attempt < cur.maxAttempts;
      const to: CadJobStatus = retry ? 'WAITING' : 'FAILED';
      const backoff = notCounted ? 0 : CAD_RETRY_BACKOFF_BASE_SECONDS * 2 ** Math.max(attempt - 1, 0);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const j = (v: unknown) => sql.json(v as any);
      await sql`
        UPDATE cad_jobs SET status = ${to}, attempt = ${attempt}, lease_token = NULL, lease_expires_at = NULL,
          agent_id = ${retry ? null : agent.agentId},
          next_attempt_at = ${retry ? sql`now() + make_interval(secs => ${backoff})` : null},
          finished_at = ${retry ? null : sql`now()`}, error_message = ${dto.message.slice(0, 2000)},
          execution = ${j(dto.execution ?? {})}, updated_at = now()
        WHERE id = ${jobId}
      `;
      await sql`UPDATE cad_agents SET current_job_id = NULL, availability = 'AVAILABLE' WHERE id = ${agent.agentId} AND current_job_id = ${jobId}`;
      await sql`
        INSERT INTO cad_job_events (company_id, job_id, agent_id, event_type, from_status, to_status, attempt, detail)
        VALUES (${agent.companyId}, ${jobId}, ${agent.agentId}, ${'FAILED_' + dto.reason}, ${cur.status}, ${to}, ${cur.attempt},
          ${j({ message: dto.message.slice(0, 500), retryable: dto.retryable, willRetry: retry })})
      `;
      return { status: to, willRetry: retry };
    });
    if (!result) throw new ConflictException({ code: 'CAD_LEASE_LOST', message: 'This workstation no longer holds this job.' });
    return result;
  }

  // ── Administration ────────────────────────────────────────────────────────

  async adminList(companyId: string, view: 'queue' | 'failed' | 'recent'): Promise<CadJob[]> {
    const rows = await this.db.withTenant(companyId, sql => sql<CadJobRow[]>`
      SELECT j.*, a.name AS agent_name FROM cad_jobs j LEFT JOIN cad_agents a ON a.id = j.agent_id
      WHERE ${view === 'queue' ? sql`j.status IN ('WAITING', 'CLAIMED', 'CONVERTING', 'RUNNING_QC', 'UPLOADING')`
        : view === 'failed' ? sql`j.status IN ('FAILED', 'REVIEW_REQUIRED')` : sql`TRUE`}
      ORDER BY ${view === 'queue' ? sql`j.priority DESC, j.created_at` : sql`j.updated_at DESC`}
      LIMIT 100
    `);
    return rows.map(toCadJob);
  }

  /** A failed or cancelled job goes back to the queue with a fresh set of attempts; its history stays. */
  async retry(companyId: string, jobId: string, userId: string): Promise<CadJob> {
    const [row] = await this.db.withTenant(companyId, async (sql) => {
      const u = await sql<CadJobRow[]>`
        UPDATE cad_jobs SET status = 'WAITING', attempt = 0, agent_id = NULL, next_attempt_at = NULL, finished_at = NULL,
          error_message = NULL, updated_at = now()
        WHERE id = ${jobId} AND status IN ('FAILED', 'CANCELLED') RETURNING *
      `;
      if (u[0]) {
        await sql`
          INSERT INTO cad_job_events (company_id, job_id, actor_id, event_type, to_status, attempt, detail)
          VALUES (${companyId}, ${jobId}, ${userId}, 'RETRIED', 'WAITING', 0, '{}'::jsonb)
        `;
      }
      return u;
    }).catch((err: { code?: string }) => {
      if (err?.code === '23505') throw new ConflictException('This drawing already has a CAD job waiting or running.');
      throw err;
    });
    if (!row) throw new BadRequestException('Only a failed or cancelled CAD job can be retried.');
    return toCadJob(row);
  }

  /** Cancelling a running job takes the lease away; the agent's next renewal is refused and it stops. */
  async cancel(companyId: string, jobId: string, userId: string): Promise<CadJob> {
    const [row] = await this.db.withTenant(companyId, async (sql) => {
      const [cur] = await sql<CadJobRow[]>`SELECT * FROM cad_jobs WHERE id = ${jobId} FOR UPDATE`;
      if (!cur || !['WAITING', ...ACTIVE].includes(cur.status)) return [];
      const u = await sql<CadJobRow[]>`
        UPDATE cad_jobs SET status = 'CANCELLED', lease_token = NULL, lease_expires_at = NULL, finished_at = now(), updated_at = now()
        WHERE id = ${jobId} RETURNING *
      `;
      if (cur.agentId) await sql`UPDATE cad_agents SET current_job_id = NULL WHERE id = ${cur.agentId} AND current_job_id = ${jobId}`;
      await sql`
        INSERT INTO cad_job_events (company_id, job_id, agent_id, actor_id, event_type, from_status, to_status, attempt, detail)
        VALUES (${companyId}, ${jobId}, ${cur.agentId}, ${userId}, 'CANCELLED', ${cur.status}, 'CANCELLED', ${cur.attempt}, '{}'::jsonb)
      `;
      return u;
    });
    if (!row) throw new BadRequestException('Only a waiting or running CAD job can be cancelled.');
    return toCadJob(row);
  }

  /** Recovery for every company: expired leases and over-time runs go back to the queue or fail (migration 129). */
  async sweep(): Promise<{ jobId: string; companyId: string; action: string }[]> {
    const rows = await this.db.withSystemBypass(sql => sql<{ jobId: string; companyId: string; action: string }[]>`
      SELECT * FROM cad_sweep_leases(${CAD_SWEEP_GRACE_SECONDS}, ${CAD_RETRY_BACKOFF_BASE_SECONDS})
    `);
    for (const r of rows) this.logger.warn(`CAD job ${r.jobId}: ${r.action}`);
    return rows;
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private async transition(agent: CadAgentContext, jobId: string, leaseToken: string, to: CadJobStatus | null, detail: Record<string, unknown>): Promise<CadJobRow> {
    try {
      const [row] = await this.db.withTenant(agent.companyId, sql => sql<CadJobRow[]>`
        SELECT * FROM cad_transition(${jobId}, ${agent.agentId}, ${leaseToken}, ${to}::cad_job_status_enum, ${CAD_LEASE_SECONDS},
          ${sql.json(sanitiseDetail(detail))})
      `);
      return row;
    } catch (err) {
      const message = errorMessage(err);
      if (message.startsWith('CAD_LEASE_LOST')) {
        throw new ConflictException({ code: 'CAD_LEASE_LOST', message: 'This workstation no longer holds this job. Stop and clean up.' });
      }
      if (message.startsWith('CAD_BAD_TRANSITION')) throw new ConflictException({ code: 'CAD_BAD_TRANSITION', message });
      throw err;
    }
  }

  private async verifyOutputs(job: CadJobRow, declared: CadCompleteDto['outputs']): Promise<VerifiedOutputs> {
    const prefix = outputPrefix(job);
    const problems: string[] = [];
    const outputs: CadJobOutput[] = [];
    let errBody: Buffer | null = null;
    let dwgVersion: string | null = null;
    const count = (k: string) => declared.filter(o => o.kind === k).length;
    if (count('dwg') !== 1 || count('err') !== 1 || count('metadata') !== 1 || count('log') < 1) {
      throw new UnprocessableEntityException('Completion needs exactly one DWG, one .err report, one metadata file and at least one log.');
    }
    for (const o of declared) {
      if (!SAFE_NAME.test(o.name) || o.storageKey !== `${prefix}/${o.name}`) {
        throw new UnprocessableEntityException(`${o.name} was not uploaded to the location issued for this job.`);
      }
      const size = await this.storage.getObjectSize(o.storageKey);
      if (size === null) throw new UnprocessableEntityException(`${o.name} is missing from storage. Upload it again.`);
      if (size !== o.sizeBytes) throw new UnprocessableEntityException(`${o.name} is ${size} bytes in storage, but ${o.sizeBytes} were declared.`);
      if (size <= CAD_VERIFY_DOWNLOAD_MAX_BYTES) {
        const body = await this.storage.download(o.storageKey);
        if (sha256Hex(body) !== o.sha256) throw new UnprocessableEntityException(`${o.name} does not match its SHA-256. Upload it again.`);
        if (o.kind === 'err') errBody = body;
        if (o.kind === 'dwg') {
          dwgVersion = body.subarray(0, 6).toString('latin1');
          if (dwgVersion !== CAD_DWG_FORMAT) {
            throw new UnprocessableEntityException(`The DWG header is ${JSON.stringify(dwgVersion)}, not ${CAD_DWG_FORMAT} (AutoCAD 2018 format).`);
          }
        }
      } else if (o.kind === 'err') {
        throw new UnprocessableEntityException('The .err report is unexpectedly large.');
      } else {
        problems.push(`${o.name} is larger than ${Math.round(CAD_VERIFY_DOWNLOAD_MAX_BYTES / 1048576)} MB, so only its size was checked on the server.`);
      }
      outputs.push({ kind: o.kind, name: o.name, storageKey: o.storageKey, sha256: o.sha256, sizeBytes: o.sizeBytes });
    }
    return { outputs, errBody: errBody!, dwgVersion, problems };
  }

  private async buildPackage(job: CadJobRow, v: VerifiedOutputs, qc: CadQcParseResult, dto: CadCompleteDto): Promise<Buffer> {
    const zip = new JSZip();
    for (const o of v.outputs) {
      // Same bytes as uploaded: the .err in the package is the original report, unmodified.
      zip.file(o.name, await this.storage.download(o.storageKey));
    }
    zip.file('MANIFEST.json', JSON.stringify({
      product: 'M4OS CAD Agent', jobId: job.id, gisPrepJobId: job.gisPrepJobId, attempt: job.attempt,
      source: { path: job.sourceOutputPath, filename: job.sourceFilename, sha256: job.sourceSha256 },
      autocadVersion: dto.autocadVersion ?? null, dwgFormat: v.dwgVersion, officialQcToolSha256: dto.qcToolSha256 ?? null,
      officialQc: { errors: qc.totalErrors, warnings: qc.warnings, reportParsed: qc.parsed, toolVersion: qc.toolVersion ?? null },
      files: v.outputs.map(o => ({ kind: o.kind, name: o.name, sha256: o.sha256, sizeBytes: o.sizeBytes })),
      note: 'The .err file is the official QC report exactly as the tool wrote it. M4OS shows a parsed copy for convenience only.',
      packagedAt: new Date().toISOString(),
    }, null, 2));
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  }

  private async withUrls(job: CadJob, row: CadJobRow): Promise<CadJob> {
    job.outputs = await Promise.all(job.outputs.map(async o => ({
      ...o, url: await this.storage.getDownloadUrl(o.storageKey, o.name, CAD_UPLOAD_URL_SECONDS),
    })));
    if (row.packageStorageKey) {
      job.packageUrl = await this.storage.getDownloadUrl(row.packageStorageKey, `${job.sourceFilename.replace(/\.dxf$/i, '')}-cad-package.zip`, CAD_UPLOAD_URL_SECONDS);
    }
    return job;
  }
}

interface VerifiedOutputs { outputs: CadJobOutput[]; errBody: Buffer; dwgVersion: string | null; problems: string[] }

interface EventRow {
  id: string | number; eventType: string; fromStatus: CadJobStatus | null; toStatus: CadJobStatus | null; attempt: number | null;
  agentName: string | null; detail: Record<string, unknown>; createdAt: string | Date;
}

/** Prepared drawings of a GIS package: DXF files under output/. Reports and manifests are not sent. */
export function preparedDrawings<T extends { path: string }>(outputs: T[]): T[] {
  return outputs.filter(o => /^output\/[^/]+\.dxf$/i.test(o.path));
}

export function outputPrefix(job: Pick<CadJobRow, 'companyId' | 'projectId' | 'id' | 'attempt'>): string {
  return `${job.companyId}/cad-jobs/${job.projectId}/${job.id}/a${job.attempt}`;
}

function contentType(name: string): string {
  return CONTENT_TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

function sameOutputs(stored: CadJobOutput[], declared: { storageKey: string; sha256: string }[]): boolean {
  if (stored.length !== declared.length) return false;
  const key = (o: { storageKey: string; sha256: string }) => `${o.storageKey}|${o.sha256}`;
  const s = new Set(stored.map(key));
  return declared.every(o => s.has(key(o)));
}

/** Progress detail is operational only: short scalar values, bounded size. */
export function sanitiseDetail(detail: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(detail).slice(0, 20)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)) continue;
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 300);
  }
  return out;
}

export function toCadJob(r: CadJobRow): CadJob {
  return {
    id: r.id, projectId: r.projectId, gisPrepJobId: r.gisPrepJobId ?? undefined, sourceOutputPath: r.sourceOutputPath,
    sourceFilename: r.sourceFilename, sourceSha256: r.sourceSha256 ?? undefined, status: r.status,
    statusLabel: CAD_JOB_STATUS_LABEL[r.status], attempt: r.attempt, maxAttempts: r.maxAttempts,
    agentId: r.agentId ?? undefined, agentName: r.agentName ?? undefined, autocadVersion: r.autocadVersion ?? undefined,
    dwgVersion: r.dwgVersion ?? undefined, qcToolSha256: r.qcToolSha256 ?? undefined, qcErrorCount: r.qcErrorCount ?? undefined,
    qcWarningCount: r.qcWarningCount ?? undefined, qcReportParsed: r.qcReportParsed ?? undefined, qcRows: r.qcRows ?? undefined,
    outputs: (r.outputs ?? []).map(o => ({ ...o })), errorMessage: r.errorMessage ?? undefined,
    claimedAt: iso(r.claimedAt), startedAt: iso(r.startedAt), finishedAt: iso(r.finishedAt), createdAt: iso(r.createdAt)!,
  };
}

function toEvent(e: EventRow): CadJobEvent {
  return {
    id: Number(e.id), eventType: e.eventType, fromStatus: e.fromStatus ?? undefined, toStatus: e.toStatus ?? undefined,
    attempt: e.attempt ?? undefined, agentName: e.agentName ?? undefined, detail: e.detail ?? {}, createdAt: iso(e.createdAt)!,
  };
}

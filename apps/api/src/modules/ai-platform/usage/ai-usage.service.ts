import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { CompanyRole } from '@engineeringos/types';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import type { AiRoleLimit, AiRoleLimits } from '../../../config/ai.config';
import { DatabaseService } from '../../../database/database.service';
import { errorMessage } from '../../../common/exceptions/error-message';

// The user a paid AI call (briefing, explanation, assistant) is charged to.
export type AiQuotaSubject = { id: string; companyRole: CompanyRole };

// What a feature tells the user when checkAndReserve() refuses the call.
export const AI_QUOTA_REACHED = "You've reached your AI usage limit for now. Please try again later.";

// Above the most one Mujax question can use (about 3,000 tokens in and 400 out on the default model).
export const NEURON_RESERVATION = 40;
const COUNTER_TTL_SECONDS = 60 * 60 * 26;

export interface UsageCheckResult {
  allowed: boolean;
  reason?: 'daily_limit' | 'rate_limit';
  dailyUsed: number;
  dailyLimit: number;
}

export interface UsageLogEntry {
  companyId: string;
  projectId?: string;
  userId: string;
  userRole: CompanyRole;
  status: 'allowed' | 'blocked' | 'error';
  category?: string;
  provider?: string;
  model?: string;
  aiMode?: 'realitycapture' | 'byo';
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  blockReason?: string;
  errorMessage?: string;
}

// Configurable per-role daily + per-minute limits, enforced server-side,
// with a clean "you've hit your limit" message and NO quota consumed by a
// domain-guard-blocked question (checkAndReserve() is only ever called once
// the domain guard has already allowed a question through; see AiService.ask()).
//
// Counters live in Redis (already a dependency via BullModule, just not
// previously exposed as its own injectable client) for fast, cheap
// per-minute/per-day arithmetic; ai_usage_log in Postgres is the
// permanent telemetry record (the usage dashboard's source),
// not the hot path for every request's rate check.
@Injectable()
export class AiUsageService implements OnModuleDestroy {
  private readonly logger = new Logger(AiUsageService.name);
  private readonly redis: Redis;

  constructor(
    private readonly config: ConfigService,
    private readonly db: DatabaseService,
  ) {
    this.redis = new Redis({
      host: this.config.get('redis.host'),
      port: this.config.get('redis.port'),
      password: this.config.get('redis.password'),
      lazyConnect: false,
    });
    this.redis.on('error', (err) => this.logger.warn(`Redis connection error: ${err.message}`));
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }

  private limitForRole(role: string): AiRoleLimit {
    const limits = this.config.get<AiRoleLimits>('ai.roleLimits');
    if (!limits) throw new Error('ai.roleLimits is not configured.');
    // A role this build doesn't know (an old token, a retired role) gets the default bucket.
    const byRole: Partial<Record<string, AiRoleLimit>> = limits;
    return byRole[role] ?? limits.default;
  }

  // Atomically checks AND reserves one request against both the per-minute
  // and daily buckets in a single round trip; callers must not call this
  // speculatively and then skip the request, since it already counts.
  async checkAndReserve(userId: string, role: string): Promise<UsageCheckResult> {
    const limit = this.limitForRole(role);
    const dayKey = `ai:usage:day:${userId}:${new Date().toISOString().slice(0, 10)}`;
    const minuteKey = `ai:usage:minute:${userId}:${Math.floor(Date.now() / 60_000)}`;

    const dailyUsed = await this.redis.incr(dayKey);
    if (dailyUsed === 1) await this.redis.expire(dayKey, 60 * 60 * 26); // comfortably past midnight in any timezone
    if (dailyUsed > limit.dailyLimit) {
      await this.redis.decr(dayKey);
      return { allowed: false, reason: 'daily_limit', dailyUsed: dailyUsed - 1, dailyLimit: limit.dailyLimit };
    }

    const minuteUsed = await this.redis.incr(minuteKey);
    if (minuteUsed === 1) await this.redis.expire(minuteKey, 60);
    if (minuteUsed > limit.perMinuteLimit) {
      await this.redis.decr(dayKey);
      await this.redis.decr(minuteKey);
      return { allowed: false, reason: 'rate_limit', dailyUsed: dailyUsed - 1, dailyLimit: limit.dailyLimit };
    }

    return { allowed: true, dailyUsed, dailyLimit: limit.dailyLimit };
  }

  // Gives back one reserved request when the provider call itself failed
  // (credit ran out, key rejected, outage): the person got no answer, so the
  // "X / Y requests today" count must not go up (user test 19 Dec, 4.11).
  async release(userId: string): Promise<void> {
    const dayKey = `ai:usage:day:${userId}:${new Date().toISOString().slice(0, 10)}`;
    try {
      const left = await this.redis.decr(dayKey);
      if (left < 0) await this.redis.set(dayKey, '0', 'KEEPTTL');
    } catch (err) {
      this.logger.warn(`Failed to release AI usage reservation: ${errorMessage(err)}`);
    }
  }

  async getRemaining(userId: string, role: string): Promise<{ dailyUsed: number; dailyLimit: number }> {
    const limit = this.limitForRole(role);
    const dayKey = `ai:usage:day:${userId}:${new Date().toISOString().slice(0, 10)}`;
    const used = parseInt((await this.redis.get(dayKey)) ?? '0', 10);
    return { dailyUsed: used, dailyLimit: limit.dailyLimit };
  }

  // ── Cloudflare Workers AI daily allowance (Neurons) ──
  // One counter for the whole platform, because the free allowance belongs to the Cloudflare account.
  // Mujax and the AI assistant share it, first come, first served.
  // Each call reserves an estimate up front and settleNeurons() replaces that with what
  // Cloudflare reported, so calls running at the same time cannot overshoot the limit together.
  // Returns the counter's key (pass it to settleNeurons), or why the call is not allowed.
  // mujaxUserId also counts the question against Mujax's own per-person limit; the assistant passes null,
  // because checkAndReserve() already limits it per role.
  async reserveNeurons(mujaxUserId: string | null, amount = NEURON_RESERVATION): Promise<{ key: string } | { refused: 'neuron_limit' | 'user_limit' }> {
    const day = new Date().toISOString().slice(0, 10);
    const key = `ai:cloudflare:neurons:${day}`;

    if (mujaxUserId) {
      const userKey = `ai:mujax:day:${mujaxUserId}:${day}`;
      const asked = await this.redis.incr(userKey);
      if (asked === 1) await this.redis.expire(userKey, COUNTER_TTL_SECONDS);
      if (asked > (this.config.get<number>('ai.mujax.dailyPerUser') ?? 0)) return { refused: 'user_limit' };
    }

    const used = await this.redis.incrby(key, amount);
    if (used === amount) await this.redis.expire(key, COUNTER_TTL_SECONDS);
    if (used > this.neuronLimit()) {
      await this.redis.decrby(key, amount);
      return { refused: 'neuron_limit' };
    }
    return { key };
  }

  // neurons: what the call really used (0 when Cloudflare refused it).
  async settleNeurons(key: string, neurons: number, reserved = NEURON_RESERVATION): Promise<void> {
    try {
      const used = await this.redis.incrby(key, Math.ceil(neurons) - reserved);
      const limit = this.neuronLimit();
      if (used >= limit * 0.8 && used - Math.ceil(neurons) < limit * 0.8) {
        this.logger.warn(`Cloudflare AI: ${used} of ${limit} Neurons used today (80% reached)`);
      }
    } catch (err) {
      this.logger.warn(`Failed to record Cloudflare Neurons: ${errorMessage(err)}`);
    }
  }

  // Cloudflare says today's allowance is gone (other apps on the account share it): stop asking until tomorrow.
  async markNeuronsExhausted(key: string): Promise<void> {
    this.logger.warn('Cloudflare AI: the daily free allowance is used up; paused until 00:00 UTC');
    try {
      await this.redis.set(key, String(this.neuronLimit()), 'EX', COUNTER_TTL_SECONDS);
    } catch (err) {
      this.logger.warn(`Failed to pause Cloudflare AI: ${errorMessage(err)}`);
    }
  }

  async getNeuronUsage(): Promise<{ used: number; limit: number }> {
    const used = await this.redis.get(`ai:cloudflare:neurons:${new Date().toISOString().slice(0, 10)}`);
    return { used: parseInt(used ?? '0', 10), limit: this.neuronLimit() };
  }

  private neuronLimit(): number {
    return this.config.get<number>('ai.cloudflare.dailyNeurons') ?? 0;
  }

  // Fire-and-forget write to the permanent log: mirrors AuditInterceptor's
  // own error-isolation pattern (a logging failure must never fail or
  // delay the actual assistant response). Called for every outcome
  // (allowed/blocked/error) so the usage dashboard can
  // show blocked-vs-allowed, not just successes.
  log(entry: UsageLogEntry): void {
    this.db.withTenant(entry.companyId, (sql) => sql`
      INSERT INTO ai_usage_log (
        company_id, project_id, user_id, user_role, status, category,
        provider, model, input_tokens, output_tokens, latency_ms,
        block_reason, error_message, ai_mode
      ) VALUES (
        ${entry.companyId}, ${entry.projectId ?? null}, ${entry.userId}, ${entry.userRole}, ${entry.status}, ${entry.category ?? null},
        ${entry.provider ?? null}, ${entry.model ?? null}, ${entry.inputTokens ?? null}, ${entry.outputTokens ?? null}, ${entry.latencyMs ?? null},
        ${entry.blockReason ?? null}, ${entry.errorMessage ?? null}, ${entry.aiMode ?? null}
      )
    `).catch((err: unknown) => {
      this.logger.warn(`Failed to write ai_usage_log: ${errorMessage(err)}`);
    });
  }
}

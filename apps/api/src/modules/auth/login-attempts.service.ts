import { HttpException, HttpStatus, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import Redis from 'ioredis';

export const MAX_SIGN_IN_ATTEMPTS = 10;
export const SIGN_IN_LOCK_SECONDS = 15 * 60;

// Limits password guessing against one address, whichever IP addresses it comes from (the route throttle only
// limits each IP). After MAX_SIGN_IN_ATTEMPTS without a success the address is refused for SIGN_IN_LOCK_SECONDS.
// Addresses with no account are counted the same way, so the refusal does not reveal which have one.
// Fails open when Redis is unavailable, like the other Redis checks on the sign-in path.
@Injectable()
export class LoginAttemptsService implements OnModuleDestroy {
  private readonly logger = new Logger(LoginAttemptsService.name);
  private readonly redis: Redis;

  constructor(config: ConfigService) {
    this.redis = new Redis({
      host: config.get('redis.host'),
      port: config.get('redis.port'),
      password: config.get('redis.password'),
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      commandTimeout: 1000,
      retryStrategy: (times: number) => Math.min(times * 100, 1000),
    });
    this.redis.on('error', (err) => this.logger.warn(`Redis connection error: ${err.message}`));
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }

  private key(email: string): string {
    return `auth:sign-in:${createHash('sha256').update(email.trim().toLowerCase()).digest('hex')}`;
  }

  /** Counts this attempt and refuses it when the address is locked. Counted first, so parallel guesses cannot slip by. */
  async recordAttempt(email: string): Promise<void> {
    const key = this.key(email);
    let count: number;
    try {
      // SET NX gives the counter its lifetime in the same step that creates it, so it can never be left without one.
      const replies = await this.redis.multi().set(key, 0, 'EX', SIGN_IN_LOCK_SECONDS, 'NX').incr(key).exec();
      count = Number(replies?.[1]?.[1] ?? 0);
      // The last allowed attempt starts the lock; attempts while locked do not extend it.
      if (count === MAX_SIGN_IN_ATTEMPTS) await this.redis.expire(key, SIGN_IN_LOCK_SECONDS);
    } catch (err) {
      this.logger.warn(`Redis unavailable for the sign-in attempt limit, failing open: ${(err as Error).message}`);
      return;
    }
    if (count > MAX_SIGN_IN_ATTEMPTS) {
      this.logger.warn(`Sign-in refused: too many attempts (${key.slice(-12)})`);
      throw new HttpException('Too many sign-in attempts. Try again in 15 minutes, or reset your password.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  async clear(email: string): Promise<void> {
    try {
      await this.redis.del(this.key(email));
    } catch (err) {
      this.logger.warn(`Could not clear the sign-in attempt count: ${(err as Error).message}. It expires on its own.`);
    }
  }
}

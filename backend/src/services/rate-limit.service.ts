// Redis-backed, per-sender rate limiting shared by all worker processes.
// One Lua script reserves both the quota for the UTC hour and the minimum
// spacing between sends, including when several workers share a sender.

import { redis } from '../config/redis';

const RESERVE_SLOT_SCRIPT = `
local count = tonumber(redis.call('GET', KEYS[1])) or 0
local lastReserved = tonumber(redis.call('GET', KEYS[2]))
local now = tonumber(ARGV[1])
local delayMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local endOfHour = tonumber(ARGV[4])
local nextSlot = now
if lastReserved and (lastReserved + delayMs) > now then
  nextSlot = lastReserved + delayMs
end
if count >= limit or nextSlot >= endOfHour then
  return {count, 0}
end
redis.call('SET', KEYS[1], count + 1, 'EX', 7200)
redis.call('SET', KEYS[2], nextSlot, 'EX', 86400)
return {count + 1, nextSlot}
`;

const rateLimiter = redis as typeof redis & {
  reserveSendSlot(hourlyKey: string, lastSendKey: string, now: number, delayMs: number,
    limit: number, endOfHour: number): Promise<[number, number]>;
};
rateLimiter.defineCommand('reserveSendSlot', { numberOfKeys: 2, lua: RESERVE_SLOT_SCRIPT });

export interface SendSlotResult {
  allowed: boolean;
  retryAfterMs?: number;
  reason?: 'HOURLY_LIMIT_REACHED' | 'DELAY_SPACING';
  currentHourCount?: number;
}

export class RateLimitService {
  /**
   * Generates the Redis key for the hourly window of a sender
   */
  private static getHourlyKey(senderId: string, now = new Date()): string {
    const year = now.getUTCFullYear();
    const month = String(now.getUTCMonth() + 1).padStart(2, '0');
    const day = String(now.getUTCDate()).padStart(2, '0');
    const hour = String(now.getUTCHours()).padStart(2, '0');
    return `ratelimit:sender:${senderId}:hour:${year}${month}${day}${hour}`;
  }

  /**
   * Generates the Redis key for tracking the last send timestamp of a sender
   */
  private static getLastSendKey(senderId: string): string {
    return `ratelimit:sender:${senderId}:last_send`;
  }

  /**
   * Atomically acquires a send slot for a sender, checking both hourly limits and delay spacing
   */
  static async acquireSendSlot(
    senderId: string,
    hourlyLimit: number,
    delayMs: number
  ): Promise<SendSlotResult> {
    const now = Date.now();
    const hourMs = 3_600_000;
    const endOfHour = (Math.floor(now / hourMs) + 1) * hourMs;
    const [count, nextSlot] = await rateLimiter.reserveSendSlot(
      this.getHourlyKey(senderId, new Date(now)), this.getLastSendKey(senderId),
      now, delayMs, hourlyLimit, endOfHour,
    );
    if (nextSlot === 0) {
      return {
        allowed: false,
        retryAfterMs: Math.max(1000, endOfHour + 2000 - Date.now()),
        reason: 'HOURLY_LIMIT_REACHED',
        currentHourCount: count,
      };
    }

    const waitMs = Math.max(0, nextSlot - Date.now());
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }

    return {
      allowed: true,
      currentHourCount: count,
    };
  }

  /**
   * Inspects current rate limit usage for a sender
   */
  static async getUsage(senderId: string): Promise<{ currentHourCount: number; lastSendAt: number | null }> {
    const hourlyKey = this.getHourlyKey(senderId);
    const lastSendKey = this.getLastSendKey(senderId);

    const [countStr, lastSendStr] = await Promise.all([
      redis.get(hourlyKey),
      redis.get(lastSendKey),
    ]);

    return {
      currentHourCount: countStr ? parseInt(countStr, 10) : 0,
      lastSendAt: lastSendStr ? parseInt(lastSendStr, 10) : null,
    };
  }
}

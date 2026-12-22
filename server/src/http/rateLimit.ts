import type { IncomingMessage } from 'node:http';

export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  cleanupIntervalMs?: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSec: number;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

/**
 * Извлекает IP-адрес клиента с учётом прокси-заголовков Nginx.
 */
export function getClientIp(req: IncomingMessage): string {
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim().length > 0) {
    return realIp.trim();
  }

  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) {
      return first;
    }
  }

  return req.socket.remoteAddress ?? 'unknown';
}

/**
 * Лёгкий in-memory rate limiter по IP с периодической очисткой устаревших окон.
 */
export class RateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, RateBucket>();
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor(options: RateLimiterOptions) {
    this.maxRequests = Math.max(1, options.maxRequests);
    this.windowMs = Math.max(1000, options.windowMs);
    const cleanupIntervalMs = options.cleanupIntervalMs ?? this.windowMs;

    this.cleanupTimer = setInterval(() => {
      this.cleanup();
    }, cleanupIntervalMs);
    this.cleanupTimer.unref();
  }

  public check(key: string): RateLimitCheckResult {
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (!existing || now >= existing.resetAt) {
      this.buckets.set(key, {
        count: 1,
        resetAt: now + this.windowMs,
      });
      return { allowed: true, retryAfterSec: 0 };
    }

    if (existing.count >= this.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return { allowed: false, retryAfterSec };
    }

    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  public cleanup(): void {
    const now = Date.now();
    for (const [key, bucket] of this.buckets.entries()) {
      if (now >= bucket.resetAt) {
        this.buckets.delete(key);
      }
    }
  }

  public dispose(): void {
    clearInterval(this.cleanupTimer);
    this.buckets.clear();
  }
}

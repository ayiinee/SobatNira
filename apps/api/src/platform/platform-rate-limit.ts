import { Injectable } from '@nestjs/common';

// shortcut: per-instance memory, pindah ke Redis (ioredis sudah terpasang) saat API berjalan lebih dari satu instance.
@Injectable()
export class PlatformRateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(private readonly limit = 120, private readonly windowMs = 60_000, private readonly now: () => number = Date.now) {}

  take(key: string): boolean {
    const now = this.now();
    const w = this.windows.get(key);
    if (!w || now - w.start >= this.windowMs) {
      this.windows.set(key, { start: now, count: 1 });
      return true;
    }
    return ++w.count <= this.limit;
  }
}

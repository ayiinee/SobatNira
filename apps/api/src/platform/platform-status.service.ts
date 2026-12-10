import { Inject, Injectable } from '@nestjs/common';
import { BACKEND_CONFIG, BackendConfig } from '../config/backend.config';
import { checkConnections, ConnectionResult } from '../connections/connection-checks';
import { PlatformReadRepository } from './platform-read.repository';

const TTL_MS = 30_000;

export interface SystemStatus { checkedAt: string; services: ConnectionResult[]; queues: unknown }

@Injectable()
export class PlatformStatusService {
  private cached: { at: number; value: Promise<SystemStatus> } | null = null;

  constructor(
    @Inject(BACKEND_CONFIG) private readonly config: BackendConfig,
    private readonly repository: PlatformReadRepository,
  ) {}

  probe(): Promise<ConnectionResult[]> {
    return checkConnections(this.config);
  }

  // shortcut: cache per proses, ganti ke Redis bila API jalan lebih dari satu instance
  status(): Promise<SystemStatus> {
    const now = Date.now();
    if (this.cached && now - this.cached.at < TTL_MS) return this.cached.value;
    const value = (async () => {
      const [services, queues] = await Promise.all([this.probe(), this.repository.queues()]);
      return { checkedAt: new Date(now).toISOString(), services, queues };
    })();
    this.cached = { at: now, value };
    // A failed refresh must not be served for 30 seconds.
    value.catch(() => { if (this.cached?.value === value) this.cached = null; });
    return value;
  }
}

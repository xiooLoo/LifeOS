import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Pool } from 'pg';
import type { StoragePort } from '@lifeos/storage';

export const HEALTH_OPTIONS = Symbol('LIFEOS_HEALTH_OPTIONS');

export type HealthOptions = {
  pool: Pool;
  storage?: StoragePort;
};

type ReplyLike = {
  status(code: number): unknown;
};

export type ReadinessResponse = {
  status: 'ready' | 'not_ready';
  checks: {
    process: 'ok';
    database: 'ok' | 'unavailable';
    storage: 'ok' | 'unavailable';
  };
};

/** Probe key is never written; calling stat() verifies the vault root is usable. */
const STORAGE_PROBE_KEY = 'health/probe';

@Controller('health')
export class HealthController {
  constructor(@Inject(HEALTH_OPTIONS) private readonly options: HealthOptions) {}

  @Get('live')
  live(): { status: 'ok'; service: 'lifeos-api' } {
    return { status: 'ok', service: 'lifeos-api' };
  }

  /**
   * Readiness reflects real dependencies: the database must answer `select 1`
   * and the vault storage adapter must be reachable. Any failure answers 503
   * with `status: "not_ready"` so unavailable services are never reported ready.
   */
  @Get('ready')
  async ready(@Res({ passthrough: true }) reply: ReplyLike): Promise<ReadinessResponse> {
    const database = await this.checkDatabase();
    const storage = await this.checkStorage();
    const ok = database === 'ok' && storage === 'ok';
    reply.status(ok ? 200 : 503);
    return {
      status: ok ? 'ready' : 'not_ready',
      checks: { process: 'ok', database, storage },
    };
  }

  private async checkDatabase(): Promise<'ok' | 'unavailable'> {
    try {
      await this.options.pool.query('select 1');
      return 'ok';
    } catch {
      return 'unavailable';
    }
  }

  private async checkStorage(): Promise<'ok' | 'unavailable'> {
    if (this.options.storage === undefined) {
      return 'unavailable';
    }
    try {
      await this.options.storage.stat(STORAGE_PROBE_KEY);
      return 'ok';
    } catch {
      return 'unavailable';
    }
  }
}

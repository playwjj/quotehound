import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'kysely';
import { DB, type Db } from './db/database';

@Controller()
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('healthz')
  async healthz(): Promise<{ status: string; service: string }> {
    try {
      await sql`SELECT 1`.execute(this.db);
    } catch {
      throw new ServiceUnavailableException('Database is not reachable');
    }
    return { status: 'ok', service: 'quotehound-api' };
  }
}

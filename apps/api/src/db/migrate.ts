import '../env';
import { Migrator } from 'kysely';
import { createDb, type Db } from './database';
import * as initial from './migrations/001_initial';
import * as v1 from './migrations/002_v1';

export async function migrateToLatest(db: Db): Promise<void> {
  const migrator = new Migrator({
    db,
    provider: { getMigrations: async () => ({ '001_initial': initial, '002_v1': v1 }) },
  });
  const { error, results } = await migrator.migrateToLatest();
  for (const r of results ?? []) console.log(`${r.status}: ${r.migrationName}`);
  if (error) throw error;
}

async function main(): Promise<void> {
  const db = createDb();
  try {
    await migrateToLatest(db);
  } catch (error) {
    console.error('Migration failed:', error);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}

if (require.main === module) void main();

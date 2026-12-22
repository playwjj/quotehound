import { Migrator } from 'kysely';
import { createDb } from './database';
import * as initial from './migrations/001_initial';

async function main(): Promise<void> {
  const db = createDb();
  const migrator = new Migrator({
    db,
    provider: {
      async getMigrations() {
        return { '001_initial': initial };
      },
    },
  });
  const { error, results } = await migrator.migrateToLatest();
  for (const r of results ?? []) {
    console.log(`${r.status}: ${r.migrationName}`);
  }
  await db.destroy();
  if (error) {
    console.error('Migration failed:', error);
    process.exit(1);
  }
}

void main();

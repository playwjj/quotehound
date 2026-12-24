import '../env';
import { Migrator } from 'kysely';
import { createDb, type Db } from './database';
import * as initial from './migrations/001_initial';
import * as v1 from './migrations/002_v1';
import * as v1x from './migrations/003_v1x';
import * as v2 from './migrations/004_v2';
import * as accounts from './migrations/005_accounts';
import * as negotiation from './migrations/006_negotiation';
import * as orders from './migrations/007_orders';
import * as customerHistory from './migrations/008_customer_history';
import * as followUps from './migrations/009_follow_ups';
import * as lostReason from './migrations/010_lost_reason';
import * as customerCare from './migrations/011_customer_care';
import * as chatConversations from './migrations/012_chat_conversations';

export async function migrateToLatest(db: Db): Promise<void> {
  const migrator = new Migrator({
    db,
    provider: { getMigrations: async () => ({ '001_initial': initial, '002_v1': v1, '003_v1x': v1x, '004_v2': v2, '005_accounts': accounts, '006_negotiation': negotiation, '007_orders': orders, '008_customer_history': customerHistory, '009_follow_ups': followUps, '010_lost_reason': lostReason, '011_customer_care': customerCare, '012_chat_conversations': chatConversations }) },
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

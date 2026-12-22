import '../env';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '../auth/password';
import { createDb } from '../db/database';

/** Usage: pnpm admin:reset you@example.com — prints a new random password and turns two-step sign-in off. */
async function main(): Promise<void> {
  const email = process.argv[2]?.trim().toLowerCase();
  const db = createDb();
  try {
    const admin = email && (await db.selectFrom('admins').select('id').where('email', '=', email).executeTakeFirst());
    if (!admin) {
      console.error(email ? `No admin with email ${email}` : 'Usage: admin:reset <email>');
      process.exitCode = 1;
      return;
    }
    const password = randomBytes(12).toString('base64url');
    await db.updateTable('admins').set({ password_hash: await hashPassword(password), totp_secret: null, totp_step: null }).where('id', '=', admin.id).execute();
    await db.deleteFrom('sessions').where('kind', '=', 'admin').where('user_id', '=', admin.id).execute();
    console.log(`New password for ${email}: ${password}`);
    console.log('Two-factor authentication is off for this account; set it up again after signing in.');
  } finally {
    await db.destroy();
  }
}

void main();

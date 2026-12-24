import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConnection, type Connection } from 'mysql2/promise';

/**
 * Each test file gets its own throwaway database `qh_test_<name>` on the
 * server in TEST_DATABASE_URL (an account that may create databases).
 */
export async function startApp(name: string, extraEnv: Record<string, string> = {}) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'mysql://root:change-me-too@127.0.0.1:3306');
  const database = `qh_test_${name}`;
  const conn = await createConnection({ host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) });
  try {
    return await boot(url, database, conn, extraEnv);
  } catch (e) {
    await conn.end(); // an open socket would keep a failed run alive
    throw e;
  }
}

async function boot(url: URL, database: string, conn: Connection, extraEnv: Record<string, string>) {
  await conn.query(`DROP DATABASE IF EXISTS ${database}`);
  await conn.query(`CREATE DATABASE ${database} CHARACTER SET utf8mb4`);
  url.pathname = `/${database}`;
  Object.assign(process.env, {
    DATABASE_URL: url.toString(), DATA_DIR: mkdtempSync(join(tmpdir(), 'qh-')), JOBS: 'off', RATE_LIMIT: 'off', APP_URL: 'http://shop.test',
    MAIL_FROM: '', CATALOGHOUND_URL: '', ANTHROPIC_API_KEY: '', IMAP_URL: '', CHATHOUND_IDENTITY_SECRET: '', CHATHOUND_TOKEN: '', ...extraEnv,
  });

  const { createDb, DB } = await import('../src/db/database');
  const { migrateToLatest } = await import('../src/db/migrate');
  const { createApp } = await import('../src/app');
  const migrating = createDb();
  try {
    await migrateToLatest(migrating);
  } finally {
    await migrating.destroy(); // or the pool keeps a failed run alive
  }
  const app = await createApp();
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  return {
    app,
    base,
    db: app.get(DB) as ReturnType<typeof createDb>,
    client: () => new Client(base),
    async stop() {
      await app.close();
      await conn.query(`DROP DATABASE ${database}`);
      await conn.end();
    },
  };
}

export interface Reply { status: number; body: any; headers: Headers; bytes: Buffer }

/** Minimal browser: keeps cookies. */
export class Client {
  private readonly cookies = new Map<string, string>();
  constructor(private readonly base: string) {}

  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const form = body instanceof FormData;
    const res = await fetch(this.base + path, {
      method,
      headers: {
        ...(body !== undefined && !form ? { 'Content-Type': 'application/json' } : {}),
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...headers,
      },
      body: form ? body : body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(';')[0]!.split('=') as [string, string];
      if (v) this.cookies.set(k, v);
      else this.cookies.delete(k);
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(bytes.toString());
    } catch { /* not JSON */ }
    return { status: res.status, body: parsed, headers: res.headers, bytes };
  }

  /** Request that must succeed; returns the body. */
  async ok(method: string, path: string, body?: unknown): Promise<any> {
    const r = await this.req(method, path, body);
    if (r.status >= 300) throw new Error(`${method} ${path} -> ${r.status}: ${r.bytes.toString().slice(0, 400)}`);
    return r.body;
  }
}

export async function setupAdmin(c: Client): Promise<Client> {
  await c.ok('POST', '/api/admin/auth/setup', {
    email: 'boss@shop.test', name: 'Boss', password: 'correct horse 9', siteName: 'Test Shop', currency: 'USD', defaultLocale: 'en', timezone: 'Asia/Shanghai',
  });
  return c;
}

export const product = (over: Record<string, unknown> = {}) => ({
  name: 'Steel Bolt', sku: 'BOLT', moq: 100, unit: 'pcs', basePrice: '2.50', priceVisibility: 'public', visibility: 'public', status: 'published', ...over,
});

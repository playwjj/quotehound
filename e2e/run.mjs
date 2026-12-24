// Browser tests against the built apps: `pnpm build && pnpm e2e [flow …]`.
// Every flow gets its own database, API and storefront, so they run side by side.
// Needs Google Chrome and TEST_DATABASE_URL (an account that may create databases).
// Screenshots, PDFs and server logs: e2e/output/<flow>/.
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConnection } from 'mysql2/promise';
import { startAiStub } from './ai-stub.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const all = ['orders', 'samples', 'staff', 'accounts', 'negotiation', 'progress', 'customers'];
const flows = process.argv.length > 2 ? process.argv.slice(2) : all;
const unknown = flows.filter((f) => !all.includes(f));
if (unknown.length) throw new Error(`Unknown flow: ${unknown.join(', ')}. There are: ${all.join(', ')}`);

const server = new URL(process.env.TEST_DATABASE_URL ?? 'mysql://root:change-me-too@127.0.0.1:3306');
const AI_PORT = 18999;
const children = new Set();
const stopAll = () => children.forEach((c) => c.kill('SIGTERM'));
process.on('exit', stopAll);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1));

function start(args, env, log) {
  const child = spawn('node', args, { cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.done = new Promise((r) => child.on('exit', (code) => { children.delete(child); r(code); }));
  return child;
}

async function up(url) {
  for (let i = 0; i < 120; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${url} did not start`);
}

async function run(flow) {
  const index = all.indexOf(flow);
  const [port, web] = [18100 + index * 2, 18101 + index * 2];
  const out = join(here, 'output', flow);
  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, 'data'), { recursive: true });
  const log = createWriteStream(join(out, 'server.log'));
  const database = `qh_e2e_${flow}`;
  const db = await createConnection(server.toString());
  const url = new URL(server);
  url.pathname = `/${database}`;
  const shop = `http://127.0.0.1:${port}`;
  const env = {
    DATABASE_URL: url.toString(), DATA_DIR: join(out, 'data'), APP_URL: shop, API_PORT: String(port), ADMIN_DIR: join(root, 'apps/admin/dist'), STOREFRONT_URL: `http://127.0.0.1:${web}`,
    // Mail counts as configured but is never delivered: background jobs are off.
    JOBS: 'off', MAIL_FROM: 'shop@example.com', SMTP_URL: 'smtp://127.0.0.1:1', RESEND_API_KEY: '', IMAP_URL: '', CATALOGHOUND_URL: '', CHATHOUND_IDENTITY_SECRET: '', CHATHOUND_TOKEN: 'e2e-token-e2e-token-e2e-token-e2e',
    ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://127.0.0.1:${AI_PORT}`,
  };
  const servers = [];
  let output = '';
  try {
    await db.query(`DROP DATABASE IF EXISTS ${database}`);
    await db.query(`CREATE DATABASE ${database} CHARACTER SET utf8mb4`);
    for (const script of ['migrate', 'seed']) if (await start([`apps/api/dist/db/${script}.js`], env, log).done) throw new Error(`${script} failed`);
    servers.push(start(['apps/api/dist/main.js'], env, log));
    servers.push(start(['apps/storefront/.output/server/index.mjs'], { ...env, HOST: '127.0.0.1', PORT: String(web), NUXT_API_INTERNAL: shop, NUXT_PUBLIC_APP_URL: shop }, log));
    await up(`${shop}/healthz`);
    await up(`${shop}/en`);
    const test = start([join(here, `${flow}.mjs`)], { ...env, SHOP: shop, OUT: out }, log);
    test.stdout.on('data', (d) => (output += d));
    test.stderr.on('data', (d) => (output += d));
    const code = await test.done;
    return { flow, ok: code === 0, output };
  } catch (e) {
    return { flow, ok: false, output: `${output}\n  ${e.message}; see ${join(out, 'server.log')}` };
  } finally {
    servers.forEach((c) => c.kill('SIGTERM'));
    await Promise.all(servers.map((c) => c.done));
    await db.query(`DROP DATABASE IF EXISTS ${database}`);
    await db.end();
  }
}

await startAiStub(AI_PORT);
const results = await Promise.all(flows.map(run));
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.flow}\n${r.output}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);

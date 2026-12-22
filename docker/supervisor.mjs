// Runs the container: migrate, then the API (public port, also serves /admin
// and /media) and the Nuxt server behind it. If either stops, the container
// stops, so the orchestrator restarts both.
import { spawn, spawnSync } from 'node:child_process';

const port = process.env.PORT ?? '8080';
const appUrl = (process.env.APP_URL ?? `http://localhost:${port}`).replace(/\/+$/, '');
const env = { ...process.env, APP_URL: appUrl };

// The database may still be starting: retry for about a minute.
for (let attempt = 1; ; attempt++) {
  if (spawnSync('node', ['api/dist/db/migrate.js'], { stdio: 'inherit', env }).status === 0) break;
  if (attempt === 20) process.exit(1);
  console.log(`Database not ready or migration failed; retry ${attempt}/20`);
  await new Promise((r) => setTimeout(r, 3000));
}

const children = [
  spawn('node', ['api/dist/main.js'], { stdio: 'inherit', env: { ...env, API_PORT: port, ADMIN_DIR: '/app/admin', STOREFRONT_URL: 'http://127.0.0.1:3000' } }),
  spawn('node', ['storefront/server/index.mjs'], {
    stdio: 'inherit',
    env: { ...env, HOST: '127.0.0.1', PORT: '3000', NUXT_API_INTERNAL: `http://127.0.0.1:${port}`, NUXT_PUBLIC_APP_URL: appUrl },
  }),
];
let stopping = false;
const stop = (code) => {
  if (stopping) return;
  stopping = true;
  children.forEach((c) => c.kill('SIGTERM'));
  setTimeout(() => process.exit(code), 8000).unref();
  process.exitCode = code;
};
children.forEach((c) => c.on('exit', (code) => stop(code || 1)));
process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));

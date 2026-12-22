import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Load the repo-root .env in development; real environment variables win.
for (const dir of [process.cwd(), resolve(process.cwd(), '../..')]) {
  const file = resolve(dir, '.env');
  if (existsSync(file)) {
    process.loadEnvFile(file);
    break;
  }
}

export const env = {
  get appUrl() {
    return (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  },
  get dataDir() {
    return resolve(process.env.DATA_DIR ?? resolve(__dirname, '../../../uploads'));
  },
  get secureCookies() {
    return this.appUrl.startsWith('https://');
  },
};

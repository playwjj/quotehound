import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('../..', import.meta.url)), '');
  const api = `http://127.0.0.1:${env.API_PORT || 3001}`;
  return {
    // Served under /admin by the API in production; at the root of :5173 in development.
    base: command === 'build' ? '/admin/' : '/',
    plugins: [vue()],
    resolve: { alias: { '@quotehound/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) } },
    server: { port: 5173, proxy: { '/api': api, '/media': api } },
    build: { chunkSizeWarningLimit: 1200 },
  };
});

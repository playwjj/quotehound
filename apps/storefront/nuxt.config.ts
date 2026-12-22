import { fileURLToPath } from 'node:url';

// QuoteHound storefront: Nuxt SSR + Tailwind CSS.
// Merchant theme colors are injected as CSS variables (see app.vue),
// so branding changes never need a rebuild.
// The browser always calls /api and /media on its own origin: the dev server
// proxies them here, the API gateway does in production.
const api = `http://127.0.0.1:${process.env.API_PORT ?? 3001}`;

export default defineNuxtConfig({
  compatibilityDate: '2024-12-22',
  modules: ['@nuxtjs/tailwindcss', '@nuxtjs/i18n'],
  devtools: { enabled: false },
  alias: { '@quotehound/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) },
  runtimeConfig: {
    apiInternal: api, // NUXT_API_INTERNAL
    public: { appUrl: process.env.APP_URL ?? 'http://localhost:3000' }, // NUXT_PUBLIC_APP_URL
  },
  i18n: {
    strategy: 'prefix',
    defaultLocale: 'en',
    locales: [
      { code: 'en', language: 'en', name: 'English', file: 'en.json' },
      { code: 'zh', language: 'zh-CN', name: '中文', file: 'zh.json' },
    ],
    detectBrowserLanguage: { useCookie: true, cookieKey: 'qh_locale', redirectOn: 'root' },
    bundle: { optimizeTranslationDirective: false },
  },
  nitro: {
    devProxy: { '/api': { target: `${api}/api` }, '/media': { target: `${api}/media` } },
    compressPublicAssets: true,
  },
});

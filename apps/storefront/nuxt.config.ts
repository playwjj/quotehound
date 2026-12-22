// QuoteHound storefront: Nuxt SSR + Tailwind CSS.
// Merchant theme colors are injected as CSS variables (see assets/css/tailwind.css),
// so branding changes never need a rebuild.
export default defineNuxtConfig({
  compatibilityDate: '2024-12-22',
  modules: ['@nuxtjs/tailwindcss'],
  runtimeConfig: {
    public: {
      apiBase: process.env.NUXT_PUBLIC_API_BASE ?? 'http://localhost:3001',
    },
  },
  app: {
    head: {
      title: 'QuoteHound',
      meta: [
        { name: 'description', content: 'B2B product catalog — browse and request a quote.' },
      ],
    },
  },
});

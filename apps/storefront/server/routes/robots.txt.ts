export default defineEventHandler((event) => {
  setHeader(event, 'Content-Type', 'text/plain; charset=utf-8');
  const locales = ['en', 'zh'];
  return [
    'User-agent: *',
    'Disallow: /admin',
    'Disallow: /api/',
    ...locales.flatMap((l) => [`Disallow: /${l}/quotes/`, `Disallow: /${l}/account`, `Disallow: /${l}/inquiry`]),
    `Sitemap: ${useRuntimeConfig(event).public.appUrl}/sitemap.xml`,
    '',
  ].join('\n');
});

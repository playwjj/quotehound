const LANG: Record<string, string> = { en: 'en', zh: 'zh-CN' };
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig(event);
  const { locales, entries } = await $fetch<{ locales: string[]; entries: Array<{ path: string; updatedAt?: string }> }>('/api/sitemap', { baseURL: config.apiInternal });
  const url = (locale: string, path: string) => xml(`${config.public.appUrl}/${locale}${path}`);
  const items = entries.flatMap((e) =>
    locales.map((l) =>
      [
        `<url><loc>${url(l, e.path)}</loc>`,
        e.updatedAt ? `<lastmod>${e.updatedAt.slice(0, 10)}</lastmod>` : '',
        ...(locales.length > 1 ? locales.map((a) => `<xhtml:link rel="alternate" hreflang="${LANG[a]}" href="${url(a, e.path)}"/>`) : []),
        '</url>',
      ].join(''),
    ),
  );
  setHeader(event, 'Content-Type', 'application/xml; charset=utf-8');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${items.join('\n')}\n</urlset>\n`;
});

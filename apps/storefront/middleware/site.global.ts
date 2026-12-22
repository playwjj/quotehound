import type { PublicSite } from '@quotehound/shared';

/** Site settings and the signed-in customer are needed by every page. */
export default defineNuxtRouteMiddleware(async (to) => {
  const site = useSite();
  const loadedFor = useState('site-locale', () => '');
  const locale = /^\/(en|zh)(\/|$)/.exec(to.path)?.[1];
  if (!locale) return; // "/" is redirected by the i18n module
  const api = useApi();
  if (!site.value || loadedFor.value !== locale) {
    site.value = await api<PublicSite>('/api/site', { query: { locale } });
    loadedFor.value = locale;
  }
  if (useMe().value === undefined) await refreshMe();
  // The merchant can switch a language off without a rebuild.
  if (!site.value.locales.includes(locale as 'en')) {
    return navigateTo(to.fullPath.replace(/^\/(en|zh)/, `/${site.value.defaultLocale}`), { redirectCode: 302 });
  }
});

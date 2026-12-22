<script setup lang="ts">
import { whatsappUrl } from '@quotehound/shared';
const { t, locale, locales } = useI18n();
const localePath = useLocalePath();
const switchLocalePath = useSwitchLocalePath();
const route = useRoute();
const config = useRuntimeConfig();
const site = useSite();
const me = useMe();
const { items } = useBasket();
const menuOpen = ref(false);
watch(() => route.fullPath, () => (menuOpen.value = false));

const languages = computed(() => locales.value.filter((l) => site.value?.locales.includes(l.code)));
const rgb = computed(() => {
  const hex = site.value?.themeColor ?? '#0f4c81';
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');
});
/** Keep only the query that names a distinct page. */
const canonical = (path: string) => {
  const category = typeof route.query.category === 'string' ? `?category=${encodeURIComponent(route.query.category)}` : '';
  return `${config.public.appUrl}${path.split('?')[0]}${category}`;
};
useHead(() => ({
  htmlAttrs: { lang: locale.value === 'zh' ? 'zh-CN' : 'en' },
  titleTemplate: (title) => (title && title !== site.value?.siteName ? `${title} — ${site.value?.siteName ?? ''}` : (site.value?.siteName ?? '')),
  style: [{ innerHTML: `:root{--brand-rgb:${rgb.value}}`, tagPosition: 'bodyClose' }],
  link: [
    { rel: 'canonical', href: canonical(route.path) },
    ...(languages.value.length > 1
      ? [
          ...languages.value.map((l) => ({ rel: 'alternate' as const, hreflang: l.language, href: canonical(switchLocalePath(l.code)) })),
          { rel: 'alternate' as const, hreflang: 'x-default', href: canonical(switchLocalePath(site.value!.defaultLocale)) },
        ]
      : []),
  ],
}));
useSeoMeta({
  description: () => site.value?.seoDescription || site.value?.tagline || t('home.text'),
  ogSiteName: () => site.value?.siteName,
  ogType: 'website',
});

const isExternal = (url: string) => /^(https?:|mailto:|tel:|#)/.test(url);
const nav = computed(() => [
  { label: t('nav.products'), url: '/products' },
  ...(site.value?.nav ?? []),
  { label: t('nav.blog'), url: '/blog' },
  ...(site.value?.certificates.length ? [{ label: t('nav.certificates'), url: '/certificates' }] : []),
]);
</script>

<template>
  <div class="flex min-h-screen flex-col bg-slate-50 text-slate-900">
    <a href="#main" class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10 focus:bg-white focus:p-2">{{ t('nav.skip') }}</a>
    <header class="border-b border-slate-200 bg-white">
      <div class="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4">
        <NuxtLink :to="localePath('/')" class="mr-auto text-lg font-bold text-brand">
          <img v-if="site?.logo" :src="site.logo.url" :alt="site.siteName" class="h-9 w-auto" />
          <template v-else>{{ site?.siteName }}</template>
        </NuxtLink>
        <button class="btn-ghost px-3 py-1.5 text-sm md:hidden" :aria-expanded="menuOpen" aria-controls="menu" @click="menuOpen = !menuOpen">{{ t('nav.menu') }}</button>
        <NuxtLink :to="localePath('/inquiry')" class="btn order-none px-3 py-1.5 text-sm md:order-last">{{ t('nav.basket') }} ({{ items.length }})</NuxtLink>
        <nav id="menu" :class="[menuOpen ? 'flex' : 'hidden', 'w-full flex-col gap-3 text-sm md:flex md:w-auto md:flex-row md:items-center md:gap-6']">
          <template v-for="item in nav" :key="item.url + item.label">
            <a v-if="isExternal(item.url)" :href="item.url" class="hover:text-brand">{{ item.label }}</a>
            <NuxtLink v-else :to="localePath(item.url)" class="hover:text-brand">{{ item.label }}</NuxtLink>
          </template>
          <NuxtLink :to="localePath(me ? '/account' : '/account/login')" class="hover:text-brand">{{ me ? t('nav.account') : t('nav.signIn') }}</NuxtLink>
          <template v-if="languages.length > 1">
            <NuxtLink v-for="l in languages.filter((x) => x.code !== locale)" :key="l.code" :to="switchLocalePath(l.code)" class="text-slate-500 hover:text-brand" :lang="l.language">{{ l.name }}</NuxtLink>
          </template>
        </nav>
      </div>
    </header>
    <main id="main" class="mx-auto w-full max-w-6xl flex-1 px-4 py-8"><NuxtPage /></main>
    <footer class="border-t border-slate-200 bg-white py-8 text-sm text-slate-600">
      <div class="mx-auto flex max-w-6xl flex-wrap justify-between gap-4 px-4">
        <div>
          <p class="font-medium text-slate-900">{{ site?.companyName }}</p>
          <p v-if="site?.companyAddress" class="whitespace-pre-line">{{ site.companyAddress }}</p>
        </div>
        <div class="space-y-1">
          <p v-if="site?.contactEmail"><a :href="`mailto:${site.contactEmail}`" class="hover:text-brand">{{ site.contactEmail }}</a></p>
          <p v-if="whatsappUrl(site?.whatsapp, '')"><a :href="whatsappUrl(site?.whatsapp, '')!" target="_blank" rel="noopener" class="hover:text-brand">WhatsApp: {{ site?.whatsapp }}</a></p>
          <p v-if="site?.contactPhone"><a :href="`tel:${site.contactPhone}`" class="hover:text-brand">{{ site.contactPhone }}</a></p>
        </div>
      </div>
    </footer>
  </div>
</template>

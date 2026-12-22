<script setup lang="ts">
import type { CategoryNode, ProductListing } from '@quotehound/shared';
const { t, locale } = useI18n();
const localePath = useLocalePath();
const config = useRuntimeConfig();
const site = useSite();
const api = useApi();
const data = await usePage(`home-${locale.value}`, async () => {
  const [products, categories] = await Promise.all([
    api<ProductListing>('/api/products', { query: { locale: locale.value, pageSize: 8 } }),
    api<CategoryNode[]>('/api/categories', { query: { locale: locale.value } }),
  ]);
  return { products: products.data, categories };
});
const hero = computed(() => site.value?.banners[0] ?? null);
const others = computed(() => site.value?.banners.slice(1) ?? []);
const link = (url: string) => (/^(https?:|mailto:|tel:|#)/.test(url) ? url : localePath(url));
useHead(() => ({
  title: site.value?.siteName,
  script: [{
    type: 'application/ld+json',
    innerHTML: JSON.stringify({
      '@context': 'https://schema.org', '@type': 'Organization', name: site.value?.companyName, url: config.public.appUrl,
      ...(site.value?.logo ? { logo: config.public.appUrl + site.value.logo.url } : {}),
      ...(site.value?.contactEmail ? { email: site.value.contactEmail } : {}),
      ...(site.value?.contactPhone ? { telephone: site.value.contactPhone } : {}),
      ...(site.value?.companyAddress ? { address: site.value.companyAddress } : {}),
    }).replace(/</g, '\\u003c'),
  }],
}));
</script>

<template>
  <div v-if="data" class="space-y-12">
    <section :class="['card overflow-hidden', hero?.image && 'md:grid md:grid-cols-2']">
      <div class="flex flex-col items-start justify-center p-8 md:p-12">
        <h1 class="text-3xl font-bold leading-tight md:text-4xl">{{ hero?.title || site?.tagline || t('home.title') }}</h1>
        <p class="mt-4 max-w-xl text-slate-600">{{ hero?.text || t('home.text') }}</p>
        <NuxtLink :to="link(hero?.url || '/products')" class="btn mt-6">{{ t('home.browse') }}</NuxtLink>
      </div>
      <MediaImage v-if="hero?.image" :image="hero.image" sizes="(min-width: 768px) 576px, 100vw" eager class="h-full max-h-96 w-full object-cover" />
    </section>

    <section v-if="data.categories.length">
      <h2 class="text-xl font-semibold">{{ t('home.categories') }}</h2>
      <ul class="mt-4 flex flex-wrap gap-3">
        <li v-for="c in data.categories" :key="c.id"><NuxtLink :to="localePath({ path: '/products', query: { category: c.slug } })" class="btn-ghost bg-white px-4 py-2 text-sm">{{ c.name }}</NuxtLink></li>
      </ul>
    </section>

    <section v-if="data.products.length">
      <div class="flex items-baseline justify-between gap-4">
        <h2 class="text-xl font-semibold">{{ t('home.featured') }}</h2>
        <NuxtLink :to="localePath('/products')" class="text-sm text-brand hover:underline">{{ t('home.all') }}</NuxtLink>
      </div>
      <div class="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4"><ProductCard v-for="p in data.products" :key="p.id" :product="p" /></div>
    </section>

    <section v-for="(b, i) in others" :key="i" class="card overflow-hidden md:grid md:grid-cols-2">
      <MediaImage v-if="b.image" :image="b.image" sizes="(min-width: 768px) 576px, 100vw" class="h-full max-h-80 w-full object-cover" />
      <div class="p-8">
        <h2 class="text-xl font-semibold"><NuxtLink v-if="b.url" :to="link(b.url)" class="hover:text-brand">{{ b.title }}</NuxtLink><template v-else>{{ b.title }}</template></h2>
        <p class="mt-3 text-slate-600">{{ b.text }}</p>
      </div>
    </section>
  </div>
</template>

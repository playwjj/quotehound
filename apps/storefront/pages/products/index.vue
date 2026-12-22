<script setup lang="ts">
import type { CategoryNode, ProductListing } from '@quotehound/shared';
const { t, locale } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const router = useRouter();
const api = useApi();

const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as string | undefined;
const attrs = computed(() => ([] as unknown[]).concat(route.query.attr ?? []).filter((v): v is string => typeof v === 'string'));
const filters = computed(() => ({
  q: one(route.query.q), category: one(route.query.category), sort: one(route.query.sort), priceMin: one(route.query.priceMin), priceMax: one(route.query.priceMax),
  page: one(route.query.page), attr: attrs.value,
}));
const { data: categories } = await useAsyncData(`categories-${locale.value}`, () => api<CategoryNode[]>('/api/categories', { query: { locale: locale.value } }));
const { data: listing, error, status } = await useAsyncData(
  `products-${locale.value}`,
  () => api<ProductListing>('/api/products', { query: { ...filters.value, locale: locale.value } }),
  { watch: [filters] },
);
if (error.value) throw createError({ statusCode: error.value.statusCode === 404 ? 404 : 500, fatal: true });

const flat = computed(() => {
  const out: Array<{ slug: string; name: string; depth: number }> = [];
  const walk = (nodes: CategoryNode[], depth: number) => nodes.forEach((n) => { out.push({ slug: n.slug, name: n.name, depth }); walk(n.children, depth + 1); });
  walk(categories.value ?? [], 0);
  return out;
});
const current = computed(() => flat.value.find((c) => c.slug === filters.value.category));

const form = reactive({ q: filters.value.q ?? '', priceMin: filters.value.priceMin ?? '', priceMax: filters.value.priceMax ?? '' });
const go = (patch: Record<string, unknown>) => router.push({ query: { ...route.query, page: undefined, ...patch } });
const amount = (v: string | number) => (/^\d{1,12}(\.\d{1,4})?$/.test(String(v)) ? String(v) : undefined);
const apply = () => go({ q: form.q.trim() || undefined, priceMin: amount(form.priceMin), priceMax: amount(form.priceMax) });
const toggle = (code: string, value: string) => {
  const key = `${code}:${value}`;
  void go({ attr: attrs.value.includes(key) ? attrs.value.filter((a) => a !== key) : [...attrs.value, key] });
};
const active = computed(() => !!(filters.value.q || filters.value.priceMin || filters.value.priceMax || attrs.value.length));
const clear = () => {
  Object.assign(form, { q: '', priceMin: '', priceMax: '' });
  void router.push({ query: { category: filters.value.category } });
};
useHead(() => ({
  title: current.value?.name ?? t('catalog.title'),
  // Filtered views repeat the same products; only categories are indexed.
  meta: active.value ? [{ name: 'robots', content: 'noindex, follow' }] : [],
}));
</script>

<template>
  <div class="lg:grid lg:grid-cols-[220px_1fr] lg:gap-8">
    <aside class="mb-6 space-y-6 text-sm">
      <nav :aria-label="t('home.categories')">
        <ul class="flex flex-wrap gap-x-4 gap-y-2 lg:block lg:space-y-2">
          <li><NuxtLink :to="localePath('/products')" :class="[!current ? 'font-semibold text-brand' : 'hover:text-brand']">{{ t('catalog.allCategories') }}</NuxtLink></li>
          <li v-for="c in flat" :key="c.slug" :style="{ paddingLeft: `${c.depth * 12}px` }">
            <NuxtLink :to="localePath({ path: '/products', query: { category: c.slug } })" :class="[current?.slug === c.slug ? 'font-semibold text-brand' : 'hover:text-brand']">{{ c.name }}</NuxtLink>
          </li>
        </ul>
      </nav>
      <details class="card p-4 lg:border-0 lg:bg-transparent lg:p-0" :open="active">
        <summary class="cursor-pointer font-semibold">{{ t('catalog.filters') }}</summary>
        <div class="mt-4 space-y-5">
          <fieldset v-for="f in listing?.facets" :key="f.code">
            <legend class="font-medium">{{ f.name }}</legend>
            <label v-for="v in f.values" :key="v.value" class="mt-1.5 flex items-center gap-2">
              <input type="checkbox" :checked="attrs.includes(`${f.code}:${v.value}`)" class="accent-brand" @change="toggle(f.code, v.value)" />
              {{ v.label }} <span class="text-slate-500">({{ v.count }})</span>
            </label>
          </fieldset>
          <form @submit.prevent="apply">
            <span class="font-medium">{{ t('catalog.price') }}</span>
            <div class="mt-1.5 flex gap-2">
              <input v-model="form.priceMin" inputmode="decimal" :placeholder="t('catalog.min')" :aria-label="t('catalog.min')" class="field px-2 py-1" />
              <input v-model="form.priceMax" inputmode="decimal" :placeholder="t('catalog.max')" :aria-label="t('catalog.max')" class="field px-2 py-1" />
            </div>
            <button class="btn-ghost mt-2 px-3 py-1">{{ t('catalog.apply') }}</button>
          </form>
        </div>
      </details>
    </aside>

    <section>
      <h1 class="text-2xl font-bold">{{ current?.name ?? t('catalog.title') }}</h1>
      <form role="search" class="mt-4 flex gap-2" @submit.prevent="apply">
        <input v-model="form.q" type="search" :placeholder="t('catalog.search')" :aria-label="t('catalog.search')" class="field" />
        <button class="btn">{{ t('catalog.searchButton') }}</button>
      </form>
      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
        <p aria-live="polite">{{ t('catalog.results', { n: listing?.total ?? 0 }) }} <button v-if="active" class="ml-2 text-brand underline" @click="clear">{{ t('catalog.clear') }}</button></p>
        <label>{{ t('catalog.sort') }}
          <select :value="filters.sort ?? 'default'" class="ml-1 rounded border border-slate-300 bg-white px-2 py-1" @change="go({ sort: ($event.target as HTMLSelectElement).value })">
            <option value="default">{{ t('catalog.sortDefault') }}</option>
            <option value="newest">{{ t('catalog.sortNewest') }}</option>
            <option value="name">{{ t('catalog.sortName') }}</option>
          </select>
        </label>
      </div>
      <div v-if="listing?.data.length" :class="['mt-4 grid grid-cols-2 gap-4 md:grid-cols-3', status === 'pending' && 'opacity-60']">
        <ProductCard v-for="(p, i) in listing.data" :key="p.id" :product="p" :eager="i < 4" />
      </div>
      <p v-else class="card mt-4 p-8 text-center text-slate-600">{{ t('catalog.empty') }}</p>
      <Pager v-if="listing" :page="listing.page" :page-size="listing.pageSize" :total="listing.total" />
    </section>
  </div>
</template>

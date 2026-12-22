<script setup lang="ts">
import { compareMoney, toUnits, whatsappUrl, type PriceBreak, type ProductDetail } from '@quotehound/shared';
const { t, locale } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const config = useRuntimeConfig();
const api = useApi();
const { money, qty: number } = useFormat();
const slug = String(route.params.slug);
const product = await usePage(`product-${slug}-${locale.value}`, () => api<ProductDetail>(`/api/products/${encodeURIComponent(slug)}`, { query: { locale: locale.value } }));

const p = computed(() => product.value!);
const variantId = ref<number | null>(null);
const variant = computed(() => p.value.variants.find((v) => v.id === variantId.value) ?? null);
const breaks = computed<PriceBreak[] | null>(() => (variant.value ? variant.value.priceBreaks : p.value.priceBreaks));
const quantity = ref(p.value.moq);
const active = computed(() => [...(breaks.value ?? [])].reverse().find((b) => b.minQty <= quantity.value));
const shown = ref(0);
const problem = ref('');
const added = ref(false);
const basket = useBasket();
watch([variantId, quantity], () => { problem.value = ''; added.value = false; });

function add() {
  if (p.value.variants.length && !variant.value) problem.value = t('product.chooseOption');
  else if (!Number.isInteger(quantity.value) || quantity.value < p.value.moq) problem.value = t('product.belowMoq', { n: number(p.value.moq), unit: p.value.unit });
  else {
    basket.add({ slug: p.value.slug, variantId: variantId.value, qty: quantity.value });
    added.value = true;
  }
}

const me = useMe();
const site = useSite();
const whatsapp = computed(() => whatsappUrl(site.value?.whatsapp, t('product.whatsappText', {
  name: [p.value.name, variant.value?.name].filter(Boolean).join(' / '), sku: variant.value?.sku ?? p.value.sku ?? '-', qty: `${quantity.value || p.value.moq} ${p.value.unit}`, url: config.public.appUrl + route.path,
})));
const samplePrice = computed(() => {
  const price = p.value.sample?.price;
  return !price ? t('product.sampleOnRequest') : toUnits(price) === 0n ? t('product.sampleFree') : money(price, p.value.currency);
});

const description = computed(() => p.value.seoDescription || p.value.summary || undefined);
useSeoMeta({
  title: () => p.value.seoTitle || p.value.name, description, ogTitle: () => p.value.name, ogDescription: description,
  ogImage: () => (p.value.image ? config.public.appUrl + p.value.image.url : undefined),
});
useHead(() => {
  // Google wants offers only where a price is really published.
  const prices = p.value.priceVisibility === 'public' ? (p.value.priceBreaks ?? []).map((b) => b.unitPrice).sort(compareMoney) : [];
  const url = config.public.appUrl + route.path;
  const crumbs = [{ name: t('nav.products'), item: config.public.appUrl + localePath('/products') }, ...(p.value.category ? [{ name: p.value.category.name, item: config.public.appUrl + localePath({ path: '/products', query: { category: p.value.category.slug } }) }] : []), { name: p.value.name, item: url }];
  const data = [
    {
      '@context': 'https://schema.org', '@type': 'Product', name: p.value.name, sku: p.value.sku ?? undefined, description: description.value, url,
      image: p.value.images.map((i) => config.public.appUrl + i.url),
      ...(prices.length ? { offers: { '@type': 'AggregateOffer', priceCurrency: p.value.currency, lowPrice: prices[0], highPrice: prices.at(-1), offerCount: prices.length } } : {}),
    },
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, ...c })) },
  ];
  return { script: [{ type: 'application/ld+json', innerHTML: JSON.stringify(data).replace(/</g, '\\u003c') }] };
});
</script>

<template>
  <article>
    <nav class="text-sm text-slate-500" aria-label="Breadcrumb">
      <NuxtLink :to="localePath('/products')" class="hover:text-brand">{{ t('nav.products') }}</NuxtLink>
      <template v-if="p.category"> / <NuxtLink :to="localePath({ path: '/products', query: { category: p.category.slug } })" class="hover:text-brand">{{ p.category.name }}</NuxtLink></template>
    </nav>
    <div class="mt-4 grid gap-8 md:grid-cols-2">
      <div>
        <MediaImage :image="p.images[shown] ?? null" sizes="(min-width: 768px) 560px, 100vw" eager class="card aspect-square w-full object-contain" />
        <div v-if="p.images.length > 1" class="mt-3 flex flex-wrap gap-2">
          <button v-for="(img, i) in p.images" :key="img.id" :class="['h-16 w-16 overflow-hidden rounded border-2', i === shown ? 'border-brand' : 'border-transparent']" :aria-label="`${i + 1} / ${p.images.length}`" :aria-pressed="i === shown" @click="shown = i">
            <MediaImage :image="img" sizes="64px" class="h-full w-full object-cover" />
          </button>
        </div>
      </div>

      <div>
        <h1 class="text-3xl font-bold">{{ p.name }}</h1>
        <p class="mt-2 text-sm text-slate-500">
          <template v-if="variant?.sku ?? p.sku">{{ t('product.sku') }}: {{ variant?.sku ?? p.sku }} · </template>{{ t('product.moq') }}: {{ number(p.moq) }} {{ p.unit }}
        </p>

        <table v-if="breaks?.length" class="card mt-6 w-full border-collapse text-sm">
          <caption class="sr-only">{{ t('product.priceBreaks') }}</caption>
          <thead><tr class="text-left text-slate-500"><th class="px-4 py-2 font-medium">{{ t('product.quantity') }}</th><th class="px-4 py-2 text-right font-medium">{{ t('product.unitPrice') }}</th></tr></thead>
          <tbody>
            <tr v-for="b in breaks" :key="b.minQty" :class="['border-t border-slate-200', b === active && 'font-semibold text-brand']">
              <td class="px-4 py-2">≥ {{ number(Math.max(b.minQty, b === breaks[0] ? p.moq : 1)) }} {{ p.unit }}</td>
              <td class="px-4 py-2 text-right tabular-nums">{{ money(b.unitPrice, p.currency) }}</td>
            </tr>
          </tbody>
          <tfoot><tr class="border-t border-slate-200"><td colspan="2" class="px-4 py-2 text-xs text-slate-500">{{ t(breaks[0]!.taxInclusive ? 'product.taxIncluded' : 'product.taxExcluded') }}</td></tr></tfoot>
        </table>
        <p v-else class="mt-6 text-lg font-medium">
          <template v-if="p.priceVisibility === 'login' && me">{{ t('product.priceAfterApproval') }}</template>
          <NuxtLink v-else-if="p.priceVisibility === 'login'" :to="localePath({ path: '/account/login', query: { next: route.fullPath } })" class="text-brand underline">{{ t('product.signInForPrice') }}</NuxtLink>
          <template v-else>{{ t('product.onRequest') }}</template>
        </p>

        <form class="mt-6 space-y-4" novalidate @submit.prevent="add">
          <fieldset v-if="p.variants.length">
            <legend class="text-sm font-medium">{{ t('product.option') }}</legend>
            <div class="mt-2 flex flex-wrap gap-2">
              <label v-for="v in p.variants" :key="v.id" :class="['cursor-pointer rounded border px-3 py-1.5 text-sm focus-within:outline focus-within:outline-2 focus-within:outline-brand', variantId === v.id ? 'border-brand bg-brand text-white' : 'border-slate-300 bg-white']">
                <input v-model="variantId" type="radio" name="variant" :value="v.id" class="sr-only" />{{ v.name }}
              </label>
            </div>
          </fieldset>
          <div class="flex flex-wrap items-end gap-3">
            <label class="text-sm font-medium">{{ t('product.quantity') }} ({{ p.unit }})
              <input v-model.number="quantity" type="number" :min="p.moq" step="1" class="field mt-1 block w-32" />
            </label>
            <button class="btn">{{ t('product.add') }}</button>
            <a v-if="whatsapp" :href="whatsapp" target="_blank" rel="noopener" class="btn-ghost">{{ t('product.whatsapp') }}</a>
          </div>
          <p v-if="problem" role="alert" class="text-sm text-red-700">{{ problem }}</p>
          <p v-if="added" role="status" class="text-sm text-emerald-800">{{ t('product.added') }} <NuxtLink :to="localePath('/inquiry')" class="underline">{{ t('product.viewBasket') }}</NuxtLink></p>
        </form>
        <p v-if="p.sample" class="mt-6 border-t border-slate-200 pt-4 text-sm">
          {{ t('product.sample') }}: {{ samplePrice }} ·
          <NuxtLink :to="localePath({ path: '/inquiry', query: { sample: p.slug, ...(variantId ? { variant: variantId } : {}) } })" class="text-brand underline">{{ t('product.sampleRequest') }}</NuxtLink>
        </p>
      </div>
    </div>

    <section v-if="p.specs.length" class="mt-12">
      <h2 class="text-xl font-semibold">{{ t('product.specs') }}</h2>
      <dl class="card mt-4 divide-y divide-slate-200 text-sm">
        <div v-for="s in p.specs" :key="s.code" class="grid grid-cols-[minmax(110px,1fr)_3fr] gap-4 px-4 py-2.5"><dt class="text-slate-500">{{ s.name }}</dt><dd>{{ s.value }}</dd></div>
      </dl>
    </section>
    <section v-if="p.descriptionHtml" class="mt-12">
      <h2 class="text-xl font-semibold">{{ t('product.description') }}</h2>
      <!-- Sanitised by the API (common/render.ts). -->
      <div class="prose-content mt-4 max-w-3xl" v-html="p.descriptionHtml" />
    </section>
  </article>
</template>

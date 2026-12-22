<script setup lang="ts">
import { INCOTERMS, toUnits, type MediaRef, type PriceBreak, type ProductDetail } from '@quotehound/shared';
interface Line { slug: string; variantId: number | null; variantName: string | null; qty: number; name: string; sku: string | null; moq: number; unit: string; image: MediaRef | null; currency: string; price: PriceBreak | null }
const { t, locale } = useI18n();
const localePath = useLocalePath();
const api = useApi();
const errorText = useErrorText();
const { money, qty: number } = useFormat();
const me = useMe();
const basket = useBasket();
const route = useRoute();
// ?sample=<slug> asks for one sample and leaves the basket alone.
const sampleSlug = typeof route.query.sample === 'string' ? route.query.sample : null;
const sampleProduct = sampleSlug ? await usePage(`sample-${sampleSlug}-${locale.value}`, () => api<ProductDetail>(`/api/products/${encodeURIComponent(sampleSlug)}`, { query: { locale: locale.value } })) : null;
if (sampleProduct && !sampleProduct.value!.sample) throw createError({ statusCode: 404, statusMessage: 'Not available', fatal: true });
const sample = reactive({ variantId: Number(route.query.variant) || null, qty: 1 });
const samplePrice = computed(() => {
  const s = sampleProduct?.value?.sample?.price;
  return !s ? t('product.sampleOnRequest') : toUnits(s) === 0n ? t('product.sampleFree') : money(s, sampleProduct!.value!.currency);
});
const items = basket.items;

const lines = ref<Line[]>([]);
const loaded = ref(false);
const dropped = ref(false);
const sending = ref(false);
const error = ref('');
const form = reactive({
  email: me.value?.email ?? '', name: me.value?.contactName ?? '', company: me.value?.companyName ?? '', country: me.value?.country ?? '', phone: me.value?.phone ?? '',
  deliveryRequest: '', incoterm: '', destination: '', note: '', website: '',
});

let ticket = 0;
async function load() {
  if (sampleSlug) { loaded.value = true; return; }
  const mine = ++ticket;
  // Half-typed quantities still need a price lookup for the other lines.
  const ask = items.value.map(({ slug, variantId, qty }) => ({ slug, variantId, qty: Number.isInteger(qty) && qty > 0 ? qty : 1 }));
  try {
    const found = await api<Line[]>('/api/basket', { method: 'POST', body: { items: ask }, query: { locale: locale.value } });
    if (mine !== ticket) return;
    lines.value = found;
    for (const i of [...items.value]) if (!found.some((l) => l.slug === i.slug && l.variantId === i.variantId)) { basket.remove(i); dropped.value = true; }
  } catch (e) {
    error.value = errorText(e);
  } finally {
    loaded.value = true;
  }
}
onMounted(() => nextTick(load));
let timer: ReturnType<typeof setTimeout> | undefined;
watch(items, () => { clearTimeout(timer); timer = setTimeout(load, 300); }, { deep: true });

const rows = computed(() => items.value.flatMap((item) => {
  const line = lines.value.find((l) => l.slug === item.slug && l.variantId === item.variantId);
  return line ? [{ item, line, low: !Number.isInteger(item.qty) || item.qty < line.moq }] : [];
}));

async function submit() {
  if (sampleSlug && sampleProduct!.value!.variants.length && !sample.variantId) { error.value = t('product.chooseOption'); return; }
  if (!sampleSlug && rows.value.some((r) => r.low)) { error.value = t('errors.below_moq'); return; }
  sending.value = true;
  error.value = '';
  let visit = {};
  try { visit = JSON.parse(sessionStorage.getItem('qh_visit') ?? '{}'); } catch { /* optional */ }
  try {
    const { token } = await api<{ token: string }>('/api/inquiries', { method: 'POST', body: { ...form, ...visit, locale: locale.value, ...(sampleSlug ? { kind: 'sample', items: [{ slug: sampleSlug, ...sample }] } : { items: items.value }) } });
    if (!sampleSlug) basket.clear();
    await navigateTo(localePath({ path: `/quotes/${token}`, query: { sent: '1' } }));
  } catch (e) {
    error.value = errorText(e);
  } finally {
    sending.value = false;
  }
}
useHead({ title: () => t(sampleSlug ? 'inquiry.sampleTitle' : 'inquiry.title'), meta: [{ name: 'robots', content: 'noindex' }] });
</script>

<template>
  <div>
    <h1 class="text-2xl font-bold">{{ t(sampleSlug ? 'inquiry.sampleTitle' : 'inquiry.title') }}</h1>
    <p v-if="dropped" role="status" class="mt-4 rounded border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{{ t('inquiry.unavailable') }}</p>
    <div v-if="loaded && !sampleSlug && !items.length" class="card mt-6 p-10 text-center">
      <p class="text-slate-600">{{ t('inquiry.empty') }}</p>
      <NuxtLink :to="localePath('/products')" class="btn mt-5">{{ t('home.browse') }}</NuxtLink>
    </div>
    <form v-else-if="loaded" class="mt-6 grid items-start gap-8 lg:grid-cols-[1fr_380px]" @submit.prevent="submit">
      <div v-if="sampleProduct" class="card flex gap-4 p-4">
        <MediaImage :image="sampleProduct.image" sizes="80px" class="h-20 w-20 shrink-0 rounded object-cover" />
        <div class="min-w-0 flex-1 text-sm">
          <NuxtLink :to="localePath(`/products/${sampleProduct.slug}`)" class="text-base font-medium hover:text-brand">{{ sampleProduct.name }}</NuxtLink>
          <p class="text-slate-500">{{ sampleProduct.sku }}</p>
          <div class="mt-2 flex flex-wrap items-center gap-3">
            <label v-if="sampleProduct.variants.length">{{ t('product.option') }}
              <select v-model="sample.variantId" class="field ml-1 inline-block w-auto px-2 py-1"><option :value="null">{{ t('product.chooseOption') }}</option><option v-for="v in sampleProduct.variants" :key="v.id" :value="v.id">{{ v.name }}</option></select>
            </label>
            <label>{{ t('product.quantity') }} <input v-model.number="sample.qty" type="number" min="1" step="1" required class="field ml-1 inline-block w-24 px-2 py-1" /> {{ sampleProduct.unit }}</label>
            <span class="text-slate-600">{{ samplePrice }}</span>
          </div>
          <p class="mt-3 text-slate-500">{{ t('inquiry.sampleHint') }}</p>
        </div>
      </div>
      <ul v-else class="card divide-y divide-slate-200">
        <li v-for="{ item, line, low } in rows" :key="`${item.slug}:${item.variantId}`" class="flex gap-4 p-4">
          <MediaImage :image="line.image" sizes="80px" class="h-20 w-20 shrink-0 rounded object-cover" />
          <div class="min-w-0 flex-1">
            <NuxtLink :to="localePath(`/products/${line.slug}`)" class="font-medium hover:text-brand">{{ line.name }}</NuxtLink>
            <p class="text-sm text-slate-500">{{ [line.variantName, line.sku].filter(Boolean).join(' · ') }}</p>
            <div class="mt-2 flex flex-wrap items-center gap-3 text-sm">
              <label>{{ t('product.quantity') }}
                <input v-model.number="item.qty" type="number" :min="line.moq" step="1" class="field ml-1 inline-block w-28 px-2 py-1" :aria-invalid="low" @change="basket.update(item)" /> {{ line.unit }}
              </label>
              <span class="text-slate-600">{{ line.price ? `${t('inquiry.estimate')} ${money(line.price.unitPrice, line.currency)}` : t('inquiry.onRequest') }}</span>
              <button type="button" class="ml-auto text-slate-500 underline hover:text-red-700" @click="basket.remove(item)">{{ t('inquiry.remove') }}</button>
            </div>
            <p v-if="low" role="alert" class="mt-1 text-sm text-red-700">{{ t('product.belowMoq', { n: number(line.moq), unit: line.unit }) }}</p>
            <input v-model="item.note" maxlength="500" :placeholder="t('inquiry.lineNote')" :aria-label="t('inquiry.lineNote')" class="field mt-2 px-2 py-1 text-sm" @change="basket.update(item)" />
          </div>
        </li>
      </ul>

      <div class="card space-y-4 p-6">
        <div><h2 class="text-lg font-semibold">{{ t('inquiry.contact') }}</h2><p class="text-sm text-slate-500">{{ t('inquiry.contactHint') }}</p></div>
        <label class="block text-sm font-medium">{{ t('inquiry.email') }} *<input v-model="form.email" type="email" required maxlength="191" autocomplete="email" class="field mt-1" /></label>
        <label class="block text-sm font-medium">{{ t('inquiry.name') }}<input v-model="form.name" maxlength="128" autocomplete="name" class="field mt-1" /></label>
        <label class="block text-sm font-medium">{{ t('inquiry.company') }}<input v-model="form.company" maxlength="255" autocomplete="organization" class="field mt-1" /></label>
        <div class="grid grid-cols-2 gap-3">
          <label class="block text-sm font-medium">{{ t('inquiry.country') }}<input v-model="form.country" maxlength="64" autocomplete="country-name" class="field mt-1" /></label>
          <label class="block text-sm font-medium">{{ t('inquiry.phone') }}<input v-model="form.phone" type="tel" maxlength="64" autocomplete="tel" class="field mt-1" /></label>
          <label class="block text-sm font-medium">{{ t('inquiry.incoterm') }}
            <select v-model="form.incoterm" class="field mt-1"><option value="">{{ t('inquiry.noPreference') }}</option><option v-for="i in INCOTERMS" :key="i">{{ i }}</option></select>
          </label>
          <label class="block text-sm font-medium">{{ t('inquiry.delivery') }}<input v-model="form.deliveryRequest" maxlength="255" class="field mt-1" /></label>
        </div>
        <label class="block text-sm font-medium">{{ t('inquiry.destination') }}<input v-model="form.destination" maxlength="255" class="field mt-1" /></label>
        <label class="block text-sm font-medium">{{ t('inquiry.note') }}<textarea v-model="form.note" rows="3" maxlength="5000" class="field mt-1" /></label>
        <div class="absolute -left-[9999px]" aria-hidden="true"><label>Website<input v-model="form.website" tabindex="-1" autocomplete="off" /></label></div>
        <p v-if="error" role="alert" class="notice">{{ error }}</p>
        <button class="btn w-full" :disabled="sending || (!sampleSlug && !rows.length)">{{ t(sending ? 'inquiry.sending' : 'inquiry.submit') }}</button>
      </div>
    </form>
  </div>
</template>

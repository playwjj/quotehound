<script setup lang="ts">
import { toUnits, whatsappUrl, type BuyerQuote } from '@quotehound/shared';
const { t, locale } = useI18n();
const route = useRoute();
const api = useApi();
const errorText = useErrorText();
const { money, qty: number, date } = useFormat();
const token = encodeURIComponent(String(route.params.token));
const data = await usePage(`quote-${token}`, () => api<BuyerQuote>(`/api/quotes/${token}`));
const q = computed(() => data.value!);
const mode = ref<'view' | 'accept' | 'decline'>('view');
const reason = ref('');
const busy = ref(false);
const error = ref('');

const text = computed(() => (q.value.status === 'accepted' && q.value.invoices.length ? t('quote.acceptedInvoiced') : t(`quote.${q.value.status}Text`)));
const used = (v: string | undefined) => !!v && toUnits(v) > 0n;
const hasDiscount = computed(() => q.value.lines.some((l) => used(l.discount)));
const hasTax = computed(() => q.value.lines.some((l) => used(l.taxRate)));
const percent = (r: string) => `${r.replace(/\.?0+$/, '') || '0'}%`;
const sums = computed(() => {
  const s = q.value.totals;
  if (!s) return [];
  const m = (v: string) => money(v, q.value.currency);
  return [
    [t('quote.subtotal'), m(s.subtotal)],
    ...(used(s.discount) ? [[t('quote.orderDiscount'), `-${m(s.discount)}`]] : []),
    ...(used(s.tax) ? [[t(q.value.taxInclusive ? 'quote.taxIncluded' : 'quote.tax'), m(s.tax)]] : []),
    ...(used(s.freight) ? [[t('quote.freight'), m(s.freight)]] : []),
    ...(used(s.duty) ? [[t('quote.duty'), m(s.duty)]] : []),
    ...(s.credit ? [[t('quote.credit'), `-${m(s.credit)}`]] : []),
  ] as Array<[string, string]>;
});

const site = useSite();
const config = useRuntimeConfig();
/** Items and the private link, so the seller can match the chat to the quotation. */
const whatsapp = computed(() => whatsappUrl(site.value?.whatsapp, [
  t('quote.whatsappText', { n: q.value.number }),
  ...q.value.lines.slice(0, 15).map((l) => `- ${[l.productName, l.variantName].filter(Boolean).join(' / ')} × ${l.qty} ${l.unit}`),
  config.public.appUrl + route.path,
].join('\n')));

async function answer(action: 'accept' | 'decline') {
  busy.value = true;
  error.value = '';
  try {
    data.value = await api<BuyerQuote>(`/api/quotes/${token}/${action}`, { method: 'POST', body: { revision: q.value.revision, reason: reason.value } });
  } catch (e) {
    error.value = errorText(e);
    // Show whatever is current now, e.g. a newer revision.
    data.value = await api<BuyerQuote>(`/api/quotes/${token}`).catch(() => data.value);
  } finally {
    busy.value = false;
    mode.value = 'view';
  }
}
useHead({
  title: () => t('quote.title', { n: q.value.number }),
  // The link is the key: keep it out of search engines and referrers.
  meta: [{ name: 'robots', content: 'noindex, nofollow' }, { name: 'referrer', content: 'no-referrer' }],
});
</script>

<template>
  <div class="mx-auto max-w-4xl space-y-6">
    <p v-if="route.query.sent && q.status === 'pending'" role="status" class="rounded border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{{ t('inquiry.sent') }}</p>
    <header class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-2xl font-bold">{{ t('quote.title', { n: q.number }) }}</h1>
        <p class="mt-1 text-sm text-slate-500">{{ t('quote.sentOn', { date: date(q.createdAt) }) }}<template v-if="q.validUntil"> · {{ t('quote.validUntil', { date: date(q.validUntil) }) }}</template></p>
      </div>
      <div class="flex items-center gap-2"><span v-if="q.kind === 'sample'" class="rounded bg-slate-200 px-2 py-0.5 text-xs font-medium">{{ t('quote.sample') }}</span><StatusBadge :status="q.status" /></div>
    </header>
    <p class="text-slate-700">{{ text }}</p>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>

    <div class="card overflow-x-auto">
      <table class="w-full min-w-[560px] text-sm">
        <thead class="text-left text-slate-500"><tr>
          <th class="px-4 py-3 font-medium">{{ t('quote.item') }}</th><th class="px-4 py-3 text-right font-medium">{{ t('quote.qty') }}</th>
          <template v-if="q.totals">
            <th class="px-4 py-3 text-right font-medium">{{ t('quote.unitPrice') }}</th>
            <th v-if="hasDiscount" class="px-4 py-3 text-right font-medium">{{ t('quote.discount') }}</th>
            <th v-if="hasTax" class="px-4 py-3 text-right font-medium">{{ t('quote.taxRate') }}</th>
            <th class="px-4 py-3 text-right font-medium">{{ t('quote.amount') }}</th>
          </template>
        </tr></thead>
        <tbody class="tabular-nums">
          <tr v-for="l in q.lines" :key="l.id" class="border-t border-slate-200 align-top">
            <td class="px-4 py-3"><span class="font-medium">{{ l.productName }}</span><span class="block text-slate-500">{{ [l.variantName, l.sku].filter(Boolean).join(' · ') }}</span><span v-if="l.note" class="block text-slate-600">{{ l.note }}</span></td>
            <td class="whitespace-nowrap px-4 py-3 text-right">{{ number(l.qty) }} {{ l.unit }}</td>
            <template v-if="q.totals">
              <td class="whitespace-nowrap px-4 py-3 text-right">{{ money(l.quotedUnitPrice, q.currency) }}</td>
              <td v-if="hasDiscount" class="whitespace-nowrap px-4 py-3 text-right">{{ used(l.discount) ? `-${money(l.discount, q.currency)}` : '' }}</td>
              <td v-if="hasTax" class="px-4 py-3 text-right">{{ percent(l.taxRate) }}</td>
              <td class="whitespace-nowrap px-4 py-3 text-right">{{ money(l.amount, q.currency) }}</td>
            </template>
          </tr>
        </tbody>
      </table>
      <dl v-if="q.totals" class="ml-auto max-w-sm space-y-1.5 border-t border-slate-200 px-4 py-4 text-sm tabular-nums">
        <div v-for="[k, v] in sums" :key="k" class="flex justify-between gap-6"><dt class="text-slate-500">{{ k }}</dt><dd>{{ v }}</dd></div>
        <div class="flex justify-between gap-6 pt-1 text-lg font-bold"><dt>{{ t('quote.total') }}</dt><dd>{{ money(q.totals.total, q.currency) }}</dd></div>
      </dl>
    </div>

    <dl class="grid gap-4 text-sm sm:grid-cols-2">
      <div v-if="q.incoterm || q.destination"><dt class="text-slate-500">{{ t('quote.terms') }}</dt><dd>{{ [q.incoterm, q.destination].filter(Boolean).join(' ') }}</dd></div>
      <div v-if="q.deliveryRequest"><dt class="text-slate-500">{{ t('quote.delivery') }}</dt><dd>{{ q.deliveryRequest }}</dd></div>
      <div v-if="q.sellerNote"><dt class="text-slate-500">{{ t('quote.sellerNote') }}</dt><dd class="whitespace-pre-line">{{ q.sellerNote }}</dd></div>
      <div v-if="q.note"><dt class="text-slate-500">{{ t('quote.yourNote') }}</dt><dd class="whitespace-pre-line">{{ q.note }}</dd></div>
    </dl>

    <section v-if="q.status === 'quoted' && q.totals" class="card p-5">
      <div v-if="mode === 'view'" class="flex flex-wrap gap-3">
        <button class="btn" @click="mode = 'accept'">{{ t('quote.accept') }}</button>
        <button class="btn-ghost" @click="mode = 'decline'">{{ t('quote.decline') }}</button>
      </div>
      <div v-else-if="mode === 'accept'">
        <p class="font-medium">{{ t('quote.confirmAccept', { total: money(q.totals.total, q.currency) }) }}</p>
        <div class="mt-4 flex gap-3"><button class="btn" :disabled="busy" @click="answer('accept')">{{ t('quote.accept') }}</button><button class="btn-ghost" @click="mode = 'view'">{{ t('quote.back') }}</button></div>
      </div>
      <form v-else @submit.prevent="answer('decline')">
        <label class="block text-sm font-medium">{{ t('quote.declineReason') }}<textarea v-model="reason" rows="2" maxlength="1000" class="field mt-1" /></label>
        <div class="mt-4 flex gap-3"><button class="btn" :disabled="busy">{{ t('quote.confirmDecline') }}</button><button type="button" class="btn-ghost" @click="mode = 'view'">{{ t('quote.back') }}</button></div>
      </form>
    </section>
    <p v-if="q.totals || whatsapp" class="flex flex-wrap gap-6">
      <a v-if="q.totals" :href="`/api/quotes/${token}/pdf?lang=${locale}`" target="_blank" class="text-brand underline">{{ t('quote.pdf') }}</a>
      <a v-if="whatsapp" :href="whatsapp" target="_blank" rel="noopener noreferrer" class="text-brand underline">{{ t('quote.whatsapp') }}</a>
    </p>

    <section v-if="q.invoices.length">
      <h2 class="text-xl font-semibold">{{ t('quote.invoices') }}</h2>
      <div v-for="i in q.invoices" :key="i.id" class="card mt-4 p-5">
        <div class="flex flex-wrap items-baseline justify-between gap-3">
          <h3 class="font-semibold">{{ t(`quote.${i.type}`) }} {{ i.number }}</h3>
          <span class="tabular-nums">{{ money(i.total, i.currency) }}</span>
        </div>
        <ul v-if="i.terms.length" class="mt-3 divide-y divide-slate-200 text-sm tabular-nums">
          <li v-for="term in i.terms" :key="term.id" class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
            <span class="font-medium">{{ term.label }}</span><span>{{ money(term.amount, i.currency) }}</span>
            <span v-if="term.dueDate" class="text-slate-500">{{ t('quote.due', { date: date(term.dueDate) }) }}</span>
            <span v-if="term.status === 'partial'" class="text-slate-500">{{ t('quote.paidOf', { paid: money(term.paid, i.currency) }) }}</span>
            <span class="ml-auto flex gap-2"><span v-if="term.overdue" class="rounded bg-red-100 px-2 py-0.5 text-xs font-medium text-red-900">{{ t('quote.overdue') }}</span><StatusBadge :status="term.status" /></span>
          </li>
        </ul>
        <p class="mt-3 text-sm"><a :href="`/api/quotes/${token}/invoices/${i.id}/pdf?lang=${locale}`" target="_blank" class="text-brand underline">{{ t('quote.pdf') }}</a></p>
      </div>
    </section>
  </div>
</template>

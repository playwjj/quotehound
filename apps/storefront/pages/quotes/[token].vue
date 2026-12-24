<script setup lang="ts">
import { isMoney, toUnits, whatsappUrl, type BuyerQuote } from '@quotehound/shared';
const { t, locale } = useI18n();
const route = useRoute();
const api = useApi();
const errorText = useErrorText();
const { money, qty: number, date } = useFormat();
const token = encodeURIComponent(String(route.params.token));
const data = await usePage(`quote-${token}`, () => api<BuyerQuote>(`/api/quotes/${token}`));
const q = computed(() => data.value!);
const mode = ref<'view' | 'accept' | 'decline' | 'counter'>('view');
const reason = ref('');
const lostReason = ref('');
const busy = ref(false);
const error = ref('');

const text = computed(() => (q.value.status === 'quoted' && q.value.counter ? t(q.value.counter.answer ? 'quote.keptText' : 'quote.counteredText') : q.value.progress?.stage ? t(`quote.${q.value.progress.stage}Text`) : q.value.status === 'accepted' && q.value.invoices.length ? t('quote.acceptedInvoiced') : t(`quote.${q.value.status}Text`)));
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

const stages = ['accepted', 'production', 'shipped', 'completed'] as const;
const reached = computed(() => (q.value.progress?.stage ? stages.indexOf(q.value.progress.stage) : 0));
const facts = computed(() => {
  const p = q.value.progress;
  if (!p) return [];
  return ([
    [t(reached.value >= 2 ? 'quote.shippedOn' : 'quote.shipOn'), date(p.shipOn)],
    [t('quote.arriveOn'), p.stage === 'completed' ? '' : date(p.arriveOn)],
    [t('quote.carrier'), p.carrier ?? ''],
  ] as Array<[string, string]>).filter(([, v]) => v);
});

const site = useSite();
const config = useRuntimeConfig();
/** Items and the private link, so the seller can match the chat to the quotation. */
const whatsapp = computed(() => whatsappUrl(site.value?.whatsapp, [
  t('quote.whatsappText', { n: q.value.number }),
  ...q.value.lines.slice(0, 15).map((l) => `- ${[l.productName, l.variantName].filter(Boolean).join(' / ')} × ${l.qty} ${l.unit}`),
  config.public.appUrl + route.path,
].join('\n')));

const price = (v: string | null) => (v ?? '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
/** What was already proposed, else the quotation as it stands. */
const wish = reactive({ note: '', lines: [] as Array<{ lineId: number; name: string; unit: string; qty: number | ''; unitPrice: string }> });
function openCounter() {
  const old = q.value.counter;
  wish.note = old?.note ?? '';
  wish.lines = q.value.lines.map((l) => {
    const o = old?.lines.find((x) => x.lineId === l.id);
    return { lineId: l.id, name: [l.productName, l.variantName].filter(Boolean).join(' / '), unit: l.unit, qty: o?.qty ?? l.qty, unitPrice: price(o?.unitPrice ?? l.quotedUnitPrice) };
  });
  error.value = '';
  mode.value = 'counter';
}
const proposed = computed(() => (q.value.counter?.lines ?? []).flatMap((o) => {
  const l = q.value.lines.find((x) => x.id === o.lineId);
  return l && (l.qty !== o.qty || price(l.quotedUnitPrice) !== price(o.unitPrice)) ? [{ ...o, name: [l.productName, l.variantName].filter(Boolean).join(' / '), unit: l.unit }] : [];
}));
async function sendCounter() {
  if (wish.lines.some((l) => !isMoney(l.unitPrice.trim()) || toUnits(l.unitPrice.trim()) <= 0n)) return void (error.value = t('quote.badPrice'));
  busy.value = true;
  error.value = '';
  try {
    data.value = await api<BuyerQuote>(`/api/quotes/${token}/counter`, {
      method: 'POST', body: { revision: q.value.revision, note: wish.note, lines: wish.lines.map((l) => ({ lineId: l.lineId, qty: l.qty, unitPrice: l.unitPrice.trim() })) },
    });
    mode.value = 'view';
  } catch (e) {
    error.value = errorText(e);
    const code = (e as { data?: { code?: string } }).data?.code;
    // The quotation moved on; otherwise keep what was typed.
    if (code === 'revised' || code === 'not_open') {
      data.value = await api<BuyerQuote>(`/api/quotes/${token}`).catch(() => data.value);
      mode.value = 'view';
    }
  } finally {
    busy.value = false;
  }
}

// Tells the seller that the quotation was opened. Only from a browser, so mail scanners do not count unless they run scripts.
const seen = () => q.value.status === 'quoted' && void api(`/api/quotes/${token}/seen`, { method: 'POST', body: { revision: q.value.revision } }).catch(() => {});
onMounted(seen);
watch(() => q.value.revision, seen);

async function answer(action: 'accept' | 'decline') {
  busy.value = true;
  error.value = '';
  try {
    data.value = await api<BuyerQuote>(`/api/quotes/${token}/${action}`, { method: 'POST', body: { revision: q.value.revision, reason: reason.value, ...(action === 'decline' && lostReason.value ? { lostReason: lostReason.value } : {}) } });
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
      <div class="flex items-center gap-2"><span v-if="q.kind === 'sample'" class="rounded bg-slate-200 px-2 py-0.5 text-xs font-medium">{{ t('quote.sample') }}</span><StatusBadge :status="q.progress?.stage ?? q.status" /></div>
    </header>
    <p class="text-slate-700">{{ text }}</p>
    <p v-if="error && mode !== 'counter'" role="alert" class="notice">{{ error }}</p>

    <section v-if="q.progress" class="card p-5">
      <h2 class="font-semibold">{{ t('quote.progress') }}</h2>
      <ol class="mt-4 grid gap-3 sm:grid-cols-4">
        <li v-for="(s, i) in stages" :key="s" :aria-current="i === reached ? 'step' : undefined" :class="['flex items-center gap-2 border-l-4 py-1 pl-3 text-sm sm:border-l-0 sm:border-t-4 sm:pl-0 sm:pt-3', i <= reached ? 'border-emerald-600 font-medium text-slate-900' : 'border-slate-200 text-slate-500']">
          <span aria-hidden="true">{{ i <= reached ? '✓' : '○' }}</span>{{ t(`status.${s}`) }}
        </li>
      </ol>
      <dl v-if="facts.length || q.progress.trackingNumber || q.progress.trackingUrl" class="mt-4 grid gap-4 text-sm sm:grid-cols-4">
        <div v-for="[k, v] in facts" :key="k"><dt class="text-slate-500">{{ k }}</dt><dd>{{ v }}</dd></div>
        <div v-if="q.progress.trackingNumber || q.progress.trackingUrl"><dt class="text-slate-500">{{ t('quote.tracking') }}</dt><dd class="break-all">
          <a v-if="q.progress.trackingUrl" :href="q.progress.trackingUrl" target="_blank" rel="noopener noreferrer" class="text-brand underline">{{ q.progress.trackingNumber || t('quote.track') }}</a><template v-else>{{ q.progress.trackingNumber }}</template>
        </dd></div>
      </dl>
    </section>

    <div class="card overflow-x-auto">
      <ul class="divide-y divide-slate-200 text-sm tabular-nums sm:hidden">
        <li v-for="l in q.lines" :key="l.id" class="px-4 py-3">
          <div class="font-medium">{{ l.productName }}</div>
          <div class="text-slate-500">{{ [l.variantName, l.sku].filter(Boolean).join(' · ') }}</div>
          <div v-if="l.note" class="text-slate-600">{{ l.note }}</div>
          <div class="mt-1 flex flex-wrap justify-between gap-x-4">
            <span>{{ number(l.qty) }} {{ l.unit }}<template v-if="q.totals"> × {{ money(l.quotedUnitPrice, q.currency) }}</template></span>
            <span v-if="q.totals" class="ml-auto font-medium">{{ money(l.amount, q.currency) }}</span>
          </div>
          <div v-if="q.totals && (used(l.discount) || used(l.taxRate))" class="text-slate-500">
            {{ [used(l.discount) && `${t('quote.discount')} -${money(l.discount, q.currency)}`, used(l.taxRate) && `${t('quote.taxRate')} ${percent(l.taxRate)}`].filter(Boolean).join(' · ') }}
          </div>
        </li>
      </ul>
      <table class="hidden w-full min-w-[560px] text-sm sm:table">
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

    <section v-if="q.counter" class="card p-5">
      <h2 class="font-semibold">{{ t('quote.yourProposal') }} <span class="text-sm font-normal text-slate-500">{{ date(q.counter.at) }}</span></h2>
      <ul v-if="proposed.length" class="mt-2 space-y-1 text-sm tabular-nums">
        <li v-for="l in proposed" :key="l.lineId">{{ l.name }}: {{ number(l.qty) }} {{ l.unit }} × {{ money(l.unitPrice, q.currency) }}</li>
      </ul>
      <p v-if="q.counter.note" class="mt-2 whitespace-pre-line text-sm">{{ q.counter.note }}</p>
      <div v-if="q.counter.answer?.note" class="mt-3 border-t border-slate-200 pt-3 text-sm"><span class="text-slate-500">{{ t('quote.sellerAnswer') }}</span><p class="whitespace-pre-line">{{ q.counter.answer.note }}</p></div>
    </section>

    <section v-if="q.status === 'quoted' && q.totals" class="card p-5">
      <div v-if="mode === 'view'" class="flex flex-wrap gap-3">
        <button class="btn" @click="mode = 'accept'">{{ t('quote.accept') }}</button>
        <button class="btn-ghost" @click="openCounter">{{ t(q.counter ? 'quote.counterAgain' : 'quote.counter') }}</button>
        <button class="btn-ghost" @click="mode = 'decline'">{{ t('quote.decline') }}</button>
      </div>
      <form v-else-if="mode === 'counter'" @submit.prevent="sendCounter" @input="error = ''">
        <h2 class="font-semibold">{{ t('quote.counter') }}</h2>
        <p class="mt-1 text-sm text-slate-600">{{ t('quote.counterHelp') }}</p>
        <fieldset v-for="l in wish.lines" :key="l.lineId" class="mt-4 grid grid-cols-2 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-[1fr_9rem_9rem]">
          <legend class="sr-only">{{ l.name }}</legend>
          <span class="col-span-2 self-center font-medium sm:col-span-1" aria-hidden="true">{{ l.name }}</span>
          <label class="text-sm">{{ t('quote.qty') }} ({{ l.unit }})<input v-model.number="l.qty" type="number" min="1" step="1" required class="field mt-1 tabular-nums"></label>
          <label class="text-sm">{{ t('quote.targetPrice', { currency: q.currency }) }}<input v-model="l.unitPrice" inputmode="decimal" required maxlength="20" class="field mt-1 tabular-nums"></label>
        </fieldset>
        <label class="mt-4 block text-sm font-medium">{{ t('quote.counterNote') }}<textarea v-model="wish.note" rows="2" maxlength="1000" class="field mt-1" /></label>
        <p v-if="error" role="alert" class="notice mt-4">{{ error }}</p>
        <div class="mt-4 flex gap-3"><button class="btn" :disabled="busy">{{ t('quote.counterSend') }}</button><button type="button" class="btn-ghost" @click="mode = 'view'; error = ''">{{ t('quote.back') }}</button></div>
      </form>
      <div v-else-if="mode === 'accept'">
        <p class="font-medium">{{ t('quote.confirmAccept', { total: money(q.totals.total, q.currency) }) }}</p>
        <div class="mt-4 flex gap-3"><button class="btn" :disabled="busy" @click="answer('accept')">{{ t('quote.accept') }}</button><button class="btn-ghost" @click="mode = 'view'">{{ t('quote.back') }}</button></div>
      </div>
      <form v-else @submit.prevent="answer('decline')">
        <label class="block text-sm font-medium">{{ t('quote.declineReason') }}<select v-model="lostReason" class="field mt-1"><option value="">{{ t('quote.lost.none') }}</option><option v-for="r in ['price', 'lead_time', 'competitor', 'other']" :key="r" :value="r">{{ t(`quote.lost.${r}`) }}</option></select></label>
        <label class="mt-3 block text-sm font-medium">{{ t('quote.declineNote') }}<textarea v-model="reason" rows="2" maxlength="1000" class="field mt-1" /></label>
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

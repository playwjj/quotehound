<script setup lang="ts">
import {
  computeTotals, whatsappUrl, type Change, type SampleCredit, formatAmount, formatMoney, isMoney, splitTerms, type AdminQuote, type CustomsLine, type PriceBreak, type AiPrice, type PriceHistory, type SiteSettings, type TermInput,
} from '@quotehound/shared';
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, reactive, ref } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { api, attempt, can } from '../api';
import ChangeList from '../components/ChangeList.vue';
import { errorText } from '../errors';
import ProductSelect, { type ProductHit } from '../components/ProductSelect.vue';
import { ACTOR, currencies, EVENT, incoterms, INVOICE, PAYMENT, QUOTE, time, trim } from '../labels';

interface Line {
  id: number | null; productId: number | null; variantId: number | null; productName: string; variantName: string; sku: string; unit: string; qty: number;
  unitPrice: string; discount: string; taxRate: string; note: string; inquiryUnitPrice: string | null; hint: string;
}
const route = useRoute();
const router = useRouter();
const base = `/quotes/${route.params.id}`;
const quote = ref<AdminQuote | null>(null);
const site = ref<SiteSettings | null>(null);
const features = ref({ ai: false, mailProvider: null as string | null });
const busy = ref(false);
const editing = ref(false);
const form = reactive({
  currency: 'USD', incoterm: '', destination: '', taxInclusive: false, discount: '', freight: '', duty: '', sampleQuoteId: null as number | null, credit: '', validUntil: '', sellerNote: '', internalNote: '', lines: [] as Line[],
});
const followUp = reactive({ on: '', note: '' });
const samples = ref<SampleCredit[]>([]);
/** Zero is shown as an empty field. */
const amount = (v: string | null | undefined) => (Number(v) ? trim(v) : '');
let saved = '';
const dirty = computed(() => editing.value && JSON.stringify(form) !== saved);

function show(q: AdminQuote) {
  quote.value = q;
  Object.assign(form, {
    currency: q.currency, incoterm: q.incoterm ?? '', destination: q.destination ?? '', taxInclusive: q.taxInclusive, internalNote: q.internalNote ?? '', sellerNote: q.sellerNote ?? '',
    discount: amount(q.totals?.discount), freight: amount(q.totals?.freight), duty: amount(q.totals?.duty), sampleQuoteId: q.sampleQuote?.id ?? null, credit: amount(q.totals?.credit), validUntil: q.validUntil ?? '',
    lines: q.lines.map((l) => ({
      id: l.id, productId: l.productId, variantId: l.variantId, productName: l.productName, variantName: l.variantName ?? '', sku: l.sku ?? '', unit: l.unit, qty: l.qty,
      unitPrice: trim(l.quotedUnitPrice), discount: amount(l.discount), taxRate: trim(l.taxRate) || '0', note: l.note ?? '', inquiryUnitPrice: l.inquiryUnitPrice, hint: '',
    })),
  });
  Object.assign(followUp, { on: q.followUpOn ?? '', note: q.followUpNote ?? '' });
  editing.value = q.status === 'pending' && can('sales');
  saved = JSON.stringify(form);
}
void attempt(async () => {
  const cfg = await api.get<{ settings: SiteSettings; ai: boolean; mailProvider: string | null }>('/settings');
  site.value = cfg.settings;
  features.value = cfg;
  const q = await api.get<AdminQuote>(base);
  show(q);
  if (q.kind === 'bulk') samples.value = await api.get(`${base}/samples`);
  // A new inquiry starts from the price list and a two-week validity.
  if (editing.value && q.status === 'pending' && q.lines.every((l) => !l.quotedUnitPrice)) {
    form.validUntil = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    await suggest(true);
    saved = JSON.stringify(form);
  }
});

/** Fill prices from the customer's price list; `onlyEmpty` keeps what was typed. */
async function suggest(onlyEmpty: boolean) {
  const lines = form.lines.filter((l) => l.productId && l.qty > 0 && !(onlyEmpty && l.unitPrice));
  if (!lines.length) return;
  const prices = await api.post<Array<PriceBreak | null>>('/prices/suggest', {
    sample: quote.value!.kind === 'sample', tier: quote.value!.buyer.tier, currency: form.currency, lines: lines.map((l) => ({ productId: l.productId, variantId: l.variantId, qty: l.qty })),
  });
  lines.forEach((l, i) => {
    const p = prices[i];
    if (p) l.unitPrice = trim(p.unitPrice);
    l.hint = !p ? (quote.value!.kind === 'sample' ? '商品未设置样品价' : '价目表无此币种价格') : p.taxInclusive !== form.taxInclusive ? `价目表为${p.taxInclusive ? '含税' : '不含税'}价，请核对` : '';
  });
}

const totals = computed(() => {
  const bad = [form.discount, form.freight, form.duty, form.credit, ...form.lines.flatMap((l) => [l.unitPrice, l.discount, l.taxRate])].some((v) => v && !isMoney(v));
  if (bad) return { error: '金额最多 4 位小数，请检查输入' };
  try {
    return {
      value: computeTotals({
        currency: form.currency, taxInclusive: form.taxInclusive, discount: form.discount, freight: form.freight, duty: form.duty, credit: form.sampleQuoteId ? form.credit : '',
        lines: form.lines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice || '0', discount: l.unitPrice ? l.discount : '0', taxRate: l.taxRate })),
      }),
    };
  } catch (e) {
    return { error: errorText((e as Error).message) };
  }
});

async function save(send: boolean) {
  if (send) {
    if (form.lines.some((l) => !l.unitPrice)) return void ElMessage.warning('请先为每一行填写单价');
    const ok = await ElMessageBox.confirm(`将报价 ${formatMoney(totals.value.value?.total, form.currency)} 发送给 ${quote.value!.buyer.email}？`, '发送报价', { confirmButtonText: '发送' }).catch(() => false);
    if (!ok) return;
  }
  busy.value = true;
  await attempt(async () => show(await api.put<AdminQuote>(base, { ...form, send, revision: quote.value!.revision })), send ? '报价已发送' : '草稿已保存');
  busy.value = false;
}
async function requote() {
  editing.value = true;
  if (form.validUntil && form.validUntil < new Date().toISOString().slice(0, 10)) form.validUntil = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
}
const copy = async () => {
  busy.value = true;
  await attempt(async () => router.push(`/quotes/${(await api.post<{ id: number }>(`${base}/copy`)).id}`), '已复制为新报价单，核对后发送');
  busy.value = false;
};

/** The buyer's offer next to what was quoted; only the lines they want changed. */
const wishes = computed(() => (quote.value?.counter?.lines ?? []).flatMap((o) => {
  const l = quote.value!.lines.find((x) => x.id === o.lineId);
  return l && (l.qty !== o.qty || trim(l.quotedUnitPrice) !== trim(o.unitPrice)) ? [{ ...o, name: [l.productName, l.variantName].filter(Boolean).join(' / '), unit: l.unit, oldQty: l.qty, oldPrice: l.quotedUnitPrice }] : [];
}));
async function adoptOffer() {
  await requote();
  for (const w of wishes.value) {
    const l = lineOf(w.lineId);
    if (l) Object.assign(l, { qty: w.qty, unitPrice: trim(w.unitPrice) });
  }
  ElMessage.info('已填入客户的价格和数量，核对后发送新版本');
}
async function mark(answer: 'accepted' | 'declined') {
  const text = answer === 'accepted' ? '客户已通过电话或邮件确认接受？可填写备注。' : '标记为已拒绝？可填写原因。';
  const r = await ElMessageBox.prompt(text, answer === 'accepted' ? '代客户接受' : '标记拒绝').catch(() => null);
  if (r) await attempt(async () => show(await api.post<AdminQuote>(`${base}/mark`, { answer, reason: r.value })), '已更新');
}
function addProduct(p: ProductHit) {
  form.lines.push({ id: null, productId: p.id, variantId: null, productName: p.name, variantName: '', sku: p.sku ?? '', unit: p.unit, qty: p.moq, unitPrice: '', discount: '', taxRate: form.lines[0]?.taxRate ?? '0', note: '', inquiryUnitPrice: null, hint: '' });
  void attempt(() => suggest(true));
}
const addBlank = () => form.lines.push({ id: null, productId: null, variantId: null, productName: '', variantName: '', sku: '', unit: 'pcs', qty: 1, unitPrice: '', discount: '', taxRate: '0', note: '', inquiryUnitPrice: null, hint: '' });
const setTax = (rate: string) => form.lines.forEach((l) => (l.taxRate = rate));
/** Credit the goods value by default; freight was really spent. */
function pickSample(id: number | null | '') {
  form.sampleQuoteId = id || null;
  form.credit = trim(samples.value.find((s) => s.id === id)?.goods);
}
const saveFollowUp = (clear = false) => attempt(async () => {
  if (clear) Object.assign(followUp, { on: '', note: '' });
  await api.put(`${base}/follow-up`, followUp);
}, clear ? '已清除' : '到期会邮件提醒您');
const whatsapp = computed(() => {
  const q = quote.value;
  if (!q) return null;
  const text = q.locale === 'zh' ? `您好，关于您的询价单 ${q.number}：\n${q.buyerUrl}` : `Hello, about your inquiry ${q.number}:\n${q.buyerUrl}`;
  return whatsappUrl(q.buyer.phone, text);
});
const copyLink = () => attempt(() => navigator.clipboard.writeText(quote.value!.buyerUrl), '链接已复制');
const saveNote = () => attempt(() => api.put(`${base}/internal-note`, { note: form.internalNote }), '备注已保存');

// ---- history, AI, mail
const past = reactive({ open: false, history: [] as PriceHistory[], ideas: [] as AiPrice[], busy: false });
const openHistory = () => attempt(async () => {
  Object.assign(past, { history: await api.get(`${base}/price-history`), ideas: [], open: true });
});
async function askPrices() {
  past.busy = true;
  await attempt(async () => {
    past.ideas = await api.post<AiPrice[]>(`${base}/ai/prices`);
    if (!past.ideas.length) ElMessage.info('没有足够的数据给出建议');
  });
  past.busy = false;
}
const lineOf = (lineId: number) => form.lines.find((l) => l.id === lineId);
const adopt = (i: AiPrice) => {
  const l = lineOf(i.lineId);
  if (l) l.unitPrice = trim(i.unitPrice);
  ElMessage.success('已填入单价');
};
const letter = reactive({ open: false, instructions: '', subject: '', body: '', drafting: false });
async function draftReply() {
  letter.drafting = true;
  await attempt(async () => Object.assign(letter, await api.post<{ subject: string; body: string }>(`${base}/ai/reply`, { instructions: letter.instructions })));
  letter.drafting = false;
}
async function sendLetter() {
  busy.value = true;
  if (await attempt(async () => (quote.value = await api.post<AdminQuote>(`${base}/message`, { subject: letter.subject, body: letter.body })), '邮件已加入发送队列')) letter.open = false;
  busy.value = false;
}
const mailto = computed(() => `mailto:${quote.value?.buyer.email}?subject=${encodeURIComponent(letter.subject)}&body=${encodeURIComponent(letter.body)}`);

// ---- invoices
const activeOf = (type: string) => quote.value?.adminInvoices.find((i) => i.type === type && i.status === 'issued');
const pi = reactive({ open: false, bankAccounts: [] as number[], note: '', terms: [] as Array<{ label: string; kind: TermInput['kind']; value: string; dueDate: string }> });
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA');
function openProforma() {
  const zh = quote.value!.locale === 'zh';
  Object.assign(pi, {
    open: true, note: quote.value!.sellerNote ?? '',
    bankAccounts: (site.value?.bankAccounts ?? []).flatMap((b, i) => (b.currency === quote.value!.currency ? [i] : [])),
    terms: quote.value!.kind === 'sample' ? [{ label: zh ? '样品费' : 'Sample fee', kind: 'percent', value: '100', dueDate: inDays(7) }] : [{ label: zh ? '定金 30%' : 'Deposit 30%', kind: 'percent', value: '30', dueDate: inDays(7) }, { label: zh ? '发货前付清尾款' : 'Balance before shipment', kind: 'balance', value: '', dueDate: '' }],
  });
}
const termPreview = computed(() => {
  try {
    return { amounts: splitTerms(quote.value!.totals!.total, quote.value!.currency, pi.terms) };
  } catch (e) {
    return { error: errorText((e as Error).message) };
  }
});
const issue = async (type: 'proforma' | 'commercial', body: object) => {
  busy.value = true;
  await attempt(async () => {
    const { id } = await api.post<{ id: number }>(`/invoices/${type}`, { quoteId: quote.value!.id, ...body });
    await router.push(`/invoices/${id}`);
  }, '发票已开具');
  busy.value = false;
};
const ci = reactive({ open: false, note: '', customs: [] as Array<CustomsLine & { productName: string }> });
const openCommercial = () => attempt(async () => {
  ci.customs = await api.get(`${base}/customs-defaults`);
  ci.open = true;
});

onBeforeRouteLeave(async () => {
  if (!dirty.value) return true;
  return await ElMessageBox.confirm('报价有未保存的修改，确定离开？', '未保存').then(() => true, () => false);
});
</script>

<template>
  <div v-if="quote">
    <div class="page-head">
      <h1>{{ quote.number }} <el-tag v-if="quote.kind === 'sample'" type="info">样品单</el-tag> <el-tag :type="QUOTE[quote.status]![1]">{{ QUOTE[quote.status]![0] }}</el-tag> <span v-if="quote.revision > 1" class="muted">第 {{ quote.revision }} 版</span></h1>
      <el-button @click="copyLink">复制客户链接</el-button>
      <el-button v-if="whatsapp" tag="a" :href="whatsapp" target="_blank" rel="noopener noreferrer">WhatsApp 联系</el-button>
      <el-button v-if="quote.totals" tag="a" :href="`/api/admin/quotes/${quote.id}/pdf`" target="_blank">PDF</el-button>
      <el-button v-if="can('sales', 'finance')" @click="letter.open = true">写邮件</el-button>
      <template v-if="quote.status === 'quoted' && !editing && can('sales')">
        <el-button @click="mark('declined')">标记拒绝</el-button>
        <el-button @click="mark('accepted')">代客户接受</el-button>
      </template>
      <el-button v-if="quote.status === 'pending' && can('sales')" @click="mark('declined')">不予报价</el-button>
      <el-button v-if="!editing && can('sales') && !quote.adminInvoices.some((i) => i.status === 'issued')" @click="requote">修改并重新报价</el-button>
      <el-button v-if="!editing && can('sales')" :loading="busy" @click="copy">复制为新报价</el-button>
      <el-button v-if="quote.status === 'accepted' && !activeOf('proforma') && !editing" type="primary" @click="openProforma">开形式发票</el-button>
      <el-button v-if="quote.status === 'accepted' && !activeOf('commercial') && !editing" :type="activeOf('proforma') ? 'primary' : 'default'" @click="openCommercial">开商业发票</el-button>
    </div>

    <section class="panel">
      <el-descriptions :column="3" size="small">
        <el-descriptions-item label="邮箱"><a :href="`mailto:${quote.buyer.email}`">{{ quote.buyer.email }}</a></el-descriptions-item>
        <el-descriptions-item label="公司">{{ quote.buyer.company || '—' }}</el-descriptions-item>
        <el-descriptions-item label="联系人">{{ quote.buyer.name || '—' }}</el-descriptions-item>
        <el-descriptions-item label="国家/地区">{{ quote.buyer.country || '—' }}</el-descriptions-item>
        <el-descriptions-item label="电话">{{ quote.buyer.phone || '—' }}</el-descriptions-item>
        <el-descriptions-item label="客户等级">{{ quote.buyer.customerId ? quote.buyer.tier : '游客' }} <el-tag v-if="quote.buyer.taxExempt" size="small">免税</el-tag></el-descriptions-item>
        <el-descriptions-item label="期望交期">{{ quote.deliveryRequest || '—' }}</el-descriptions-item>
        <el-descriptions-item label="来源">{{ [quote.sourcePage, quote.referrer].filter(Boolean).join(' ← ') || '—' }}</el-descriptions-item>
        <el-descriptions-item label="UTM">{{ quote.utm ? Object.entries(quote.utm).map(([k, v]) => `${k}=${v}`).join(' ') : '—' }}</el-descriptions-item>
      </el-descriptions>
      <p v-if="quote.revision > 0" style="margin: 8px 0 0"><span class="muted">客户查看：</span>{{ quote.views.count ? `本版已查看 ${quote.views.count} 次，首次 ${time(quote.views.firstAt)}，最近 ${time(quote.views.lastAt)}` : '本版暂无查看记录' }}</p>
      <p v-if="quote.copiedFrom" style="margin: 8px 0 0"><span class="muted">复制自：</span><router-link :to="`/quotes/${quote.copiedFrom.id}`">{{ quote.copiedFrom.number }}</router-link></p>
      <p v-if="quote.note" class="pre" style="margin: 8px 0 0"><span class="muted">客户备注：</span>{{ quote.note }}</p>
    </section>

    <section v-if="quote.counter" class="panel" style="border-left: 3px solid #d97706">
      <h2>客户还价 <span class="muted">{{ time(quote.counter.at) }}</span></h2>
      <el-table v-if="wishes.length" :data="wishes" size="small">
        <el-table-column prop="name" label="商品" min-width="230" />
        <el-table-column label="数量" width="220" align="right"><template #default="{ row }"><template v-if="row.qty !== row.oldQty"><span class="muted">{{ row.oldQty }} →</span> <b>{{ row.qty }}</b></template><template v-else>{{ row.qty }}</template> {{ row.unit }}</template></el-table-column>
        <el-table-column label="单价" width="240" align="right"><template #default="{ row }"><template v-if="trim(row.unitPrice) !== trim(row.oldPrice)"><span class="muted">{{ formatAmount(row.oldPrice, quote!.currency) }} →</span> <b>{{ formatAmount(row.unitPrice, quote!.currency) }}</b></template><template v-else>{{ formatAmount(row.unitPrice, quote!.currency) }}</template></template></el-table-column>
      </el-table>
      <p v-if="quote.counter.note" class="pre" style="margin: 12px 0 0">{{ quote.counter.note }}</p>
      <p class="muted" style="margin: 12px 0">发送新版本后，客户会收到邮件。在此之前，客户仍可按原报价接受。</p>
      <el-button v-if="wishes.length && !editing && can('sales')" type="primary" @click="adoptOffer">按还价填写新报价</el-button>
    </section>

    <section class="panel">
      <div class="toolbar" style="align-items: center">
        <h2 style="margin: 0 auto 0 0">报价明细</h2>
        <template v-if="editing">
          <el-select v-model="form.currency" style="width: 90px" aria-label="币种"><el-option v-for="c in currencies" :key="c" :value="c" /></el-select>
          <el-radio-group v-model="form.taxInclusive"><el-radio-button :value="false">不含税价</el-radio-button><el-radio-button :value="true">含税价</el-radio-button></el-radio-group>
          <el-dropdown @command="setTax"><el-button>整单税率</el-button><template #dropdown><el-dropdown-menu><el-dropdown-item v-for="t in site?.taxPresets" :key="t.label" :command="t.rate">{{ t.label }}</el-dropdown-item></el-dropdown-menu></template></el-dropdown>
          <el-button @click="attempt(() => suggest(false))">按价目表重新取价</el-button>
          <el-button @click="openHistory">历史价格</el-button>
        </template>
        <span v-else class="muted">{{ quote.currency }} · {{ quote.taxInclusive ? '含税价' : '不含税价' }}</span>
      </div>
      <el-table :data="form.lines" size="small">
        <el-table-column label="商品" min-width="230">
          <template #default="{ row }">
            <template v-if="editing"><el-input v-model="row.productName" size="small" placeholder="品名" /><el-input v-model="row.note" size="small" placeholder="行备注（客户可见）" style="margin-top: 4px" /></template>
            <template v-else>{{ row.productName }}<div v-if="row.note" class="muted">{{ row.note }}</div></template>
            <div class="muted">{{ [row.variantName, row.sku].filter(Boolean).join(' · ') }}</div>
          </template>
        </el-table-column>
        <el-table-column label="数量" width="150"><template #default="{ row }"><el-input-number v-if="editing" v-model="row.qty" size="small" :min="1" :precision="0" :controls="false" style="width: 80px" /><template v-else>{{ row.qty }}</template> {{ row.unit }}</template></el-table-column>
        <el-table-column label="询价时价格" width="100" align="right"><template #default="{ row }">{{ row.inquiryUnitPrice ? formatAmount(row.inquiryUnitPrice, form.currency) : '—' }}</template></el-table-column>
        <el-table-column label="报价单价" width="130" align="right"><template #default="{ row }"><template v-if="editing"><el-input v-model="row.unitPrice" size="small" inputmode="decimal" aria-label="单价" /><div v-if="row.hint" style="color: #b45309; font-size: 12px; line-height: 1.3">{{ row.hint }}</div></template><template v-else>{{ row.unitPrice ? formatAmount(row.unitPrice, form.currency) : '—' }}</template></template></el-table-column>
        <el-table-column label="行折扣" width="100" align="right"><template #default="{ row }"><el-input v-if="editing" v-model="row.discount" size="small" inputmode="decimal" placeholder="0" aria-label="行折扣金额" /><template v-else>{{ row.discount || '—' }}</template></template></el-table-column>
        <el-table-column label="税率 %" width="80" align="right"><template #default="{ row }"><el-input v-if="editing" v-model="row.taxRate" size="small" inputmode="decimal" aria-label="税率" /><template v-else>{{ row.taxRate }}</template></template></el-table-column>
        <el-table-column label="金额" width="120" align="right"><template #default="{ row, $index }">{{ row.unitPrice && totals.value ? formatAmount(totals.value.lines[$index]?.amount, form.currency) : '—' }}</template></el-table-column>
        <el-table-column v-if="editing" width="60"><template #default="{ $index }"><el-button link type="danger" :disabled="form.lines.length === 1" @click="form.lines.splice($index, 1)">删除</el-button></template></el-table-column>
      </el-table>
      <div v-if="editing" class="toolbar" style="margin-top: 12px"><ProductSelect @pick="addProduct" /><el-button @click="addBlank">添加自定义行</el-button></div>

      <div style="display: grid; grid-template-columns: 1fr 300px; gap: 32px; margin-top: 16px">
        <el-form v-if="editing" label-position="top" size="small">
          <div class="grid2">
            <el-form-item label="贸易术语"><el-select v-model="form.incoterm" clearable><el-option v-for="i in incoterms" :key="i" :value="i" /></el-select></el-form-item>
            <el-form-item label="目的港/城市"><el-input v-model="form.destination" /></el-form-item>
            <el-form-item label="报价有效期至"><el-date-picker v-model="form.validUntil" value-format="YYYY-MM-DD" style="width: 100%" /></el-form-item>
            <el-form-item label="整单折扣金额"><el-input v-model="form.discount" inputmode="decimal" placeholder="0" /></el-form-item>
            <el-form-item label="运费"><el-input v-model="form.freight" inputmode="decimal" placeholder="0" /></el-form-item>
            <el-form-item label="进口关税预估（DDP）"><el-input v-model="form.duty" inputmode="decimal" placeholder="0" /></el-form-item>
            <template v-if="samples.length || form.sampleQuoteId">
              <el-form-item label="抵扣样品单"><el-select :model-value="form.sampleQuoteId ?? ''" clearable placeholder="不抵扣" @update:model-value="pickSample">
                <el-option v-for="s in samples" :key="s.id" :value="s.id" :disabled="s.currency !== form.currency" :label="`${s.number} · ${formatMoney(s.total, s.currency)} · ${s.paymentStatus === 'paid' ? '已付清' : '未登记收齐'}`" />
              </el-select></el-form-item>
              <el-form-item v-if="form.sampleQuoteId" label="抵扣金额"><el-input v-model="form.credit" inputmode="decimal" /></el-form-item>
            </template>
          </div>
          <el-form-item label="给客户的备注（付款方式、交期、参考汇率等，会打印在报价单上）"><el-input v-model="form.sellerNote" type="textarea" :rows="3" /></el-form-item>
        </el-form>
        <div v-else>
          <p>{{ [[quote.incoterm, quote.destination].filter(Boolean).join(' '), quote.validUntil && `有效期至 ${quote.validUntil}`].filter(Boolean).join(' · ') }}</p>
          <p v-if="quote.sellerNote" class="pre">{{ quote.sellerNote }}</p>
        </div>
        <div>
          <el-alert v-if="totals.error" type="error" :title="totals.error" :closable="false" />
          <table v-else-if="totals.value" class="num" style="width: 100%; line-height: 1.9">
            <tbody>
              <tr><td class="muted">小计</td><td>{{ formatAmount(totals.value.subtotal, form.currency) }}</td></tr>
              <tr v-if="form.discount"><td class="muted">整单折扣</td><td>-{{ formatAmount(totals.value.discount, form.currency) }}</td></tr>
              <tr><td class="muted">{{ form.taxInclusive ? '其中税额' : '税额' }}</td><td>{{ formatAmount(totals.value.tax, form.currency) }}</td></tr>
              <tr v-if="form.freight"><td class="muted">运费</td><td>{{ formatAmount(totals.value.freight, form.currency) }}</td></tr>
              <tr v-if="form.duty"><td class="muted">关税预估</td><td>{{ formatAmount(totals.value.duty, form.currency) }}</td></tr>
              <tr v-if="totals.value.credit"><td class="muted">样品费抵扣 {{ quote.sampleQuote?.number }}</td><td>-{{ formatAmount(totals.value.credit, form.currency) }}</td></tr>
              <tr style="font-size: 17px; font-weight: 700"><td>合计</td><td>{{ formatMoney(totals.value.total, form.currency) }}</td></tr>
            </tbody>
          </table>
          <div v-if="editing" style="margin-top: 16px; display: flex; justify-content: flex-end; gap: 4px">
            <el-button v-if="quote.status === 'pending'" :loading="busy" @click="save(false)">保存草稿</el-button>
            <el-button v-else @click="show(quote)">取消</el-button>
            <el-button type="primary" :loading="busy" :disabled="!!totals.error" @click="save(true)">发送报价</el-button>
          </div>
        </div>
      </div>
    </section>

    <section v-if="quote.adminInvoices.length" class="panel">
      <h2>发票</h2>
      <el-table :data="quote.adminInvoices" size="small">
        <el-table-column label="编号"><template #default="{ row }"><router-link :to="`/invoices/${row.id}`">{{ row.number }}</router-link></template></el-table-column>
        <el-table-column label="类型"><template #default="{ row }">{{ INVOICE[row.type] }}</template></el-table-column>
        <el-table-column label="金额" align="right"><template #default="{ row }">{{ formatMoney(row.total, row.currency) }}</template></el-table-column>
        <el-table-column label="状态"><template #default="{ row }"><el-tag v-if="row.status === 'void'" type="info">已作废</el-tag><el-tag v-else-if="row.paymentStatus" :type="PAYMENT[row.paymentStatus]![1]">{{ PAYMENT[row.paymentStatus]![0] }}</el-tag> <el-tag v-if="row.overdue" type="danger">逾期</el-tag></template></el-table-column>
      </el-table>
    </section>

    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px">
      <section class="panel">
        <h2>内部备注 <span class="muted">客户不可见</span></h2>
        <el-input v-model="form.internalNote" type="textarea" :rows="4" />
        <el-button size="small" style="margin-top: 8px" @click="saveNote">保存备注</el-button>
        <h2 style="margin-top: 20px">下次跟进</h2>
        <div class="toolbar">
          <el-date-picker v-model="followUp.on" value-format="YYYY-MM-DD" placeholder="日期" style="width: 150px" /><el-input v-model="followUp.note" placeholder="跟进事项" maxlength="512" style="width: 220px" />
          <el-button :disabled="!followUp.on" @click="saveFollowUp()">保存</el-button><el-button v-if="followUp.on" @click="saveFollowUp(true)">完成 / 清除</el-button>
        </div>
      </section>
      <section class="panel">
        <h2>记录</h2>
        <div v-for="e in [...quote.events].reverse()" :key="e.id" style="margin-bottom: 8px; font-size: 13px">
          <span class="muted">{{ time(e.createdAt) }}</span> {{ e.admin ?? ACTOR[e.actor] }} {{ EVENT[e.type] ?? e.type }}
          <span class="muted">{{ [e.data?.number, e.data?.term, e.data?.amount ?? e.data?.total, e.data?.reason, e.data?.subject].filter(Boolean).join(' · ') }}</span>
          <details v-if="e.data?.changes || e.data?.body"><summary class="muted" style="cursor: pointer">{{ e.data.body ? '查看内容' : `${(e.data.changes as Change[]).length} 处改动` }}</summary>
            <p v-if="e.data.body" class="pre muted" style="margin: 4px 0">{{ e.data.body }}</p><ChangeList v-else :changes="(e.data.changes as Change[])" />
          </details>
        </div>
      </section>
    </div>

    <el-dialog v-model="past.open" title="历史价格" width="760px">
      <p class="muted">同一商品、同币种和含税口径的已答复报价，单价已扣除行折扣。</p>
      <div v-for="h in past.history" :key="h.lineId" style="margin-bottom: 20px">
        <h2>{{ lineOf(h.lineId)?.productName }} <span class="muted">本单 {{ lineOf(h.lineId)?.qty }} {{ lineOf(h.lineId)?.unit }}</span></h2>
        <el-table :data="h.entries" size="small" empty-text="没有历史报价">
          <el-table-column prop="date" label="日期" width="110" /><el-table-column prop="number" label="单号" width="130" />
          <el-table-column label="客户"><template #default="{ row }">{{ row.company }} <el-tag v-if="row.sameBuyer" size="small">同一客户</el-tag></template></el-table-column>
          <el-table-column prop="qty" label="数量" width="90" align="right" /><el-table-column label="单价" width="110" align="right"><template #default="{ row }">{{ trim(row.unitPrice) }}</template></el-table-column>
          <el-table-column label="结果" width="90"><template #default="{ row }"><el-tag size="small" :type="row.accepted ? 'success' : 'info'">{{ row.accepted ? '已接受' : '已拒绝' }}</el-tag></template></el-table-column>
        </el-table>
        <p v-for="i in past.ideas.filter((x) => x.lineId === h.lineId)" :key="i.lineId" style="margin: 8px 0">AI 建议 <b>{{ quote.currency }} {{ trim(i.unitPrice) }}</b>：{{ i.reason }} <el-button size="small" @click="adopt(i)">采用</el-button></p>
      </div>
      <p v-if="!past.history.length">先保存含商品的明细行，才能查询历史价格。</p>
      <template #footer><el-button v-if="features.ai && past.history.length" :loading="past.busy" @click="askPrices">AI 建议价格</el-button><el-button type="primary" @click="past.open = false">关闭</el-button></template>
    </el-dialog>

    <el-dialog v-model="letter.open" :title="`写给 ${quote.buyer.email}`" width="640px">
      <form v-if="features.ai && can('sales')" class="toolbar" @submit.prevent="draftReply"><el-input v-model="letter.instructions" placeholder="想说什么？例如：询问包装要求，三天内报价（可不填）" style="flex: 1" /><el-button native-type="submit" :loading="letter.drafting">AI 起草</el-button></form>
      <el-form label-position="top"><el-form-item label="主题"><el-input v-model="letter.subject" maxlength="200" /></el-form-item><el-form-item label="正文（末尾自动附上报价单链接）"><el-input v-model="letter.body" type="textarea" :rows="12" /></el-form-item></el-form>
      <p v-if="!features.mailProvider" class="muted">系统未配置邮件，可用自己的邮箱发送。</p>
      <template #footer>
        <el-button @click="letter.open = false">取消</el-button>
        <el-button v-if="features.mailProvider" type="primary" :loading="busy" :disabled="!letter.subject || !letter.body" @click="sendLetter">发送</el-button>
        <el-button v-else tag="a" type="primary" :href="mailto">用邮箱打开</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="pi.open" title="开形式发票（PI）" width="760px">
      <p>金额 <strong>{{ formatMoney(quote.totals?.total, quote.currency) }}</strong>，开具后内容锁定，并邮件通知客户。</p>
      <h2>付款计划</h2>
      <el-table :data="pi.terms" size="small">
        <el-table-column label="名称"><template #default="{ row }"><el-input v-model="row.label" size="small" /></template></el-table-column>
        <el-table-column label="方式" width="120"><template #default="{ row }"><el-select v-model="row.kind" size="small"><el-option value="percent" label="百分比" /><el-option value="amount" label="固定金额" /><el-option value="balance" label="余额" /></el-select></template></el-table-column>
        <el-table-column label="数值" width="110"><template #default="{ row }"><el-input v-if="row.kind !== 'balance'" v-model="row.value" size="small" inputmode="decimal" /></template></el-table-column>
        <el-table-column label="到期日" width="160"><template #default="{ row }"><el-date-picker v-model="row.dueDate" size="small" value-format="YYYY-MM-DD" placeholder="可不填" style="width: 100%" /></template></el-table-column>
        <el-table-column label="应付" width="110" align="right"><template #default="{ $index }">{{ termPreview.amounts ? formatAmount(termPreview.amounts[$index], quote!.currency) : '—' }}</template></el-table-column>
        <el-table-column width="60"><template #default="{ $index }"><el-button link type="danger" :disabled="pi.terms.length === 1" @click="pi.terms.splice($index, 1)">删除</el-button></template></el-table-column>
      </el-table>
      <el-button size="small" style="margin: 8px 0" @click="pi.terms.push({ label: '', kind: 'percent', value: '', dueDate: '' })">添加一期</el-button>
      <p v-if="pi.terms.some((t) => !t.dueDate)" class="muted" style="margin: 4px 0">没有到期日的款项不会发送到期和逾期提醒。</p>
      <el-alert v-if="termPreview.error" type="warning" :title="termPreview.error" :closable="false" />
      <h2 style="margin-top: 16px">收款账户</h2>
      <el-checkbox-group v-if="site?.bankAccounts.length" v-model="pi.bankAccounts"><el-checkbox v-for="(b, i) in site.bankAccounts" :key="i" :value="i">{{ b.label }}（{{ b.currency }}）</el-checkbox></el-checkbox-group>
      <p v-else>还没有收款账户，请先在<router-link to="/settings?tab=bank">设置</router-link>中添加。</p>
      <h2 style="margin-top: 16px">备注</h2>
      <el-input v-model="pi.note" type="textarea" :rows="3" />
      <template #footer><el-button @click="pi.open = false">取消</el-button><el-button type="primary" :loading="busy" :disabled="!!termPreview.error || !pi.bankAccounts.length" @click="issue('proforma', { terms: pi.terms, bankAccounts: pi.bankAccounts, note: pi.note })">开具并通知客户</el-button></template>
    </el-dialog>

    <el-dialog v-model="ci.open" title="开商业发票（CI）" width="820px">
      <p>金额与{{ activeOf('proforma') ? `形式发票 ${activeOf('proforma')!.number}` : '报价单' }}一致。报关信息均可不填，重量为整行合计（kg）。</p>
      <el-table :data="ci.customs" size="small">
        <el-table-column prop="productName" label="商品" />
        <el-table-column v-for="c in ([['hsCode', 'HS 编码'], ['origin', '原产地'], ['netWeightKg', '净重'], ['grossWeightKg', '毛重']] as const)" :key="c[0]" :label="c[1]" width="130"><template #default="{ row }"><el-input v-model="row[c[0]]" size="small" /></template></el-table-column>
      </el-table>
      <el-input v-model="ci.note" type="textarea" :rows="2" placeholder="备注" style="margin-top: 12px" />
      <template #footer><el-button @click="ci.open = false">取消</el-button><el-button type="primary" :loading="busy" @click="issue('commercial', { customs: ci.customs, note: ci.note })">开具并通知客户</el-button></template>
    </el-dialog>
  </div>
</template>

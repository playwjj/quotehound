<script setup lang="ts">
import {
  computeTotals, formatAmount, formatMoney, isMoney, splitTerms, type AdminQuote, type CustomsLine, type PriceBreak, type SiteSettings, type TermInput,
} from '@quotehound/shared';
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, reactive, ref } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { api, attempt } from '../api';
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
const busy = ref(false);
const editing = ref(false);
const form = reactive({
  currency: 'USD', incoterm: '', destination: '', taxInclusive: false, discount: '', freight: '', duty: '', validUntil: '', sellerNote: '', internalNote: '', lines: [] as Line[],
});
/** Zero is shown as an empty field. */
const amount = (v: string | null | undefined) => (Number(v) ? trim(v) : '');
let saved = '';
const dirty = computed(() => editing.value && JSON.stringify(form) !== saved);

function show(q: AdminQuote) {
  quote.value = q;
  Object.assign(form, {
    currency: q.currency, incoterm: q.incoterm ?? '', destination: q.destination ?? '', taxInclusive: q.taxInclusive, internalNote: q.internalNote ?? '', sellerNote: q.sellerNote ?? '',
    discount: amount(q.totals?.discount), freight: amount(q.totals?.freight), duty: amount(q.totals?.duty), validUntil: q.validUntil ?? '',
    lines: q.lines.map((l) => ({
      id: l.id, productId: l.productId, variantId: l.variantId, productName: l.productName, variantName: l.variantName ?? '', sku: l.sku ?? '', unit: l.unit, qty: l.qty,
      unitPrice: trim(l.quotedUnitPrice), discount: amount(l.discount), taxRate: trim(l.taxRate) || '0', note: l.note ?? '', inquiryUnitPrice: l.inquiryUnitPrice, hint: '',
    })),
  });
  editing.value = q.status === 'pending';
  saved = JSON.stringify(form);
}
void attempt(async () => {
  site.value = (await api.get<{ settings: SiteSettings }>('/settings')).settings;
  const q = await api.get<AdminQuote>(base);
  show(q);
  // A new inquiry starts from the price list and a two-week validity.
  if (q.status === 'pending' && q.lines.every((l) => !l.quotedUnitPrice)) {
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
    tier: quote.value!.buyer.tier, currency: form.currency, lines: lines.map((l) => ({ productId: l.productId, variantId: l.variantId, qty: l.qty })),
  });
  lines.forEach((l, i) => {
    const p = prices[i];
    if (p) l.unitPrice = trim(p.unitPrice);
    l.hint = !p ? '价目表无此币种价格' : p.taxInclusive !== form.taxInclusive ? `价目表为${p.taxInclusive ? '含税' : '不含税'}价，请核对` : '';
  });
}

const totals = computed(() => {
  const bad = [form.discount, form.freight, form.duty, ...form.lines.flatMap((l) => [l.unitPrice, l.discount, l.taxRate])].some((v) => v && !isMoney(v));
  if (bad) return { error: '金额最多 4 位小数，请检查输入' };
  try {
    return {
      value: computeTotals({
        currency: form.currency, taxInclusive: form.taxInclusive, discount: form.discount, freight: form.freight, duty: form.duty,
        lines: form.lines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice || '0', discount: l.unitPrice ? l.discount : '0', taxRate: l.taxRate })),
      }),
    };
  } catch (e) {
    return { error: (e as Error).message };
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
const copyLink = () => attempt(() => navigator.clipboard.writeText(quote.value!.buyerUrl), '链接已复制');
const saveNote = () => attempt(() => api.put(`${base}/internal-note`, { note: form.internalNote }), '备注已保存');

// ---- invoices
const activeOf = (type: string) => quote.value?.adminInvoices.find((i) => i.type === type && i.status === 'issued');
const pi = reactive({ open: false, bankAccounts: [] as number[], note: '', terms: [] as Array<{ label: string; kind: TermInput['kind']; value: string; dueDate: string }> });
function openProforma() {
  const zh = quote.value!.locale === 'zh';
  Object.assign(pi, {
    open: true, note: quote.value!.sellerNote ?? '',
    bankAccounts: (site.value?.bankAccounts ?? []).flatMap((b, i) => (b.currency === quote.value!.currency ? [i] : [])),
    terms: [{ label: zh ? '定金 30%' : 'Deposit 30%', kind: 'percent', value: '30', dueDate: '' }, { label: zh ? '发货前付清尾款' : 'Balance before shipment', kind: 'balance', value: '', dueDate: '' }],
  });
}
const termPreview = computed(() => {
  try {
    return { amounts: splitTerms(quote.value!.totals!.total, quote.value!.currency, pi.terms) };
  } catch (e) {
    return { error: (e as Error).message };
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
      <h1>{{ quote.number }} <el-tag :type="QUOTE[quote.status]![1]">{{ QUOTE[quote.status]![0] }}</el-tag> <span v-if="quote.revision > 1" class="muted">第 {{ quote.revision }} 版</span></h1>
      <el-button @click="copyLink">复制客户链接</el-button>
      <el-button v-if="quote.totals" tag="a" :href="`/api/admin/quotes/${quote.id}/pdf`" target="_blank">PDF</el-button>
      <template v-if="quote.status === 'quoted' && !editing">
        <el-button @click="mark('declined')">标记拒绝</el-button>
        <el-button @click="mark('accepted')">代客户接受</el-button>
      </template>
      <el-button v-if="quote.status === 'pending'" @click="mark('declined')">不予报价</el-button>
      <el-button v-if="!editing && !quote.adminInvoices.some((i) => i.status === 'issued')" @click="requote">修改并重新报价</el-button>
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
      <p v-if="quote.note" class="pre" style="margin: 8px 0 0"><span class="muted">客户备注：</span>{{ quote.note }}</p>
    </section>

    <section class="panel">
      <div class="toolbar" style="align-items: center">
        <h2 style="margin: 0 auto 0 0">报价明细</h2>
        <template v-if="editing">
          <el-select v-model="form.currency" style="width: 90px" aria-label="币种"><el-option v-for="c in currencies" :key="c" :value="c" /></el-select>
          <el-radio-group v-model="form.taxInclusive"><el-radio-button :value="false">不含税价</el-radio-button><el-radio-button :value="true">含税价</el-radio-button></el-radio-group>
          <el-dropdown @command="setTax"><el-button>整单税率</el-button><template #dropdown><el-dropdown-menu><el-dropdown-item v-for="t in site?.taxPresets" :key="t.label" :command="t.rate">{{ t.label }}</el-dropdown-item></el-dropdown-menu></template></el-dropdown>
          <el-button @click="attempt(() => suggest(false))">按价目表重新取价</el-button>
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
      </section>
      <section class="panel">
        <h2>记录</h2>
        <div v-for="e in [...quote.events].reverse()" :key="e.id" style="margin-bottom: 8px; font-size: 13px">
          <span class="muted">{{ time(e.createdAt) }}</span> {{ ACTOR[e.actor] }}{{ EVENT[e.type] ?? e.type }}
          <span class="muted">{{ [e.data?.number, e.data?.term, e.data?.amount ?? e.data?.total, e.data?.reason].filter(Boolean).join(' · ') }}</span>
        </div>
      </section>
    </div>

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

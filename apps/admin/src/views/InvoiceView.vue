<script setup lang="ts">
import { formatAmount, formatMoney, subMoney, type AdminInvoice, type PaymentTermView } from '@quotehound/shared';
import { ElMessageBox } from 'element-plus';
import { reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { api, attempt, can } from '../api';
import { currencies, INVOICE, PAYMENT, time, trim } from '../labels';
import { tr } from '../i18n';
const id = useRoute().params.id;
const invoice = ref<AdminInvoice | null>(null);
const busy = ref(false);
const load = () => attempt(async () => (invoice.value = await api.get(`/invoices/${id}`)));
void load();

const pay = reactive({ open: false, termId: 0, label: '', amount: '', currency: '', appliedAmount: '', paidAt: '', reference: '', note: '', notifyBuyer: true });
const slip = ref<File | null>(null);
function openPay(t: PaymentTermView) {
  slip.value = null;
  Object.assign(pay, {
    open: true, termId: t.id, label: t.label, amount: trim(subMoney(t.amount, t.paid)), currency: invoice.value!.currency, appliedAmount: '',
    paidAt: new Date().toLocaleDateString('en-CA'), reference: '', note: '', notifyBuyer: true,
  });
}
async function submit() {
  busy.value = true;
  const ok = await attempt(async () => {
    let attachmentId: number | null = null;
    if (slip.value) {
      const form = new FormData();
      form.append('file', slip.value);
      attachmentId = (await api.post<{ id: number }>('/attachments', form)).id;
    }
    invoice.value = await api.post<AdminInvoice>(`/invoices/${id}/payments`, { ...pay, attachmentId });
  }, tr('收款已登记'));
  if (ok) pay.open = false;
  busy.value = false;
}
async function removePayment(paymentId: number) {
  if (!(await ElMessageBox.confirm(tr('删除这笔收款记录？付款状态会重新计算。'), tr('删除收款'), { type: 'warning', confirmButtonText: tr('删除') }).catch(() => false))) return;
  if (await attempt(() => api.del(`/payments/${paymentId}`), tr('已删除'))) await load();
}
async function voidInvoice() {
  const r = await ElMessageBox.prompt(tr('作废后客户将看不到此发票，编号保留。请填写原因：'), tr('作废发票'), { confirmButtonText: tr('作废'), inputValidator: (v) => !!v?.trim() || tr('请填写原因') }).catch(() => null);
  if (r) await attempt(async () => (invoice.value = await api.post(`/invoices/${id}/void`, { reason: r.value })), tr('已作废'));
}
const termLabel = (termId: number) => invoice.value?.terms.find((t) => t.id === termId)?.label;
</script>

<template>
  <div v-if="invoice">
    <div class="page-head">
      <h1>{{ INVOICE[invoice.type] }} {{ invoice.number }} <el-tag v-if="invoice.status === 'void'" type="info">{{ tr('已作废') }}</el-tag><el-tag v-else-if="invoice.paymentStatus" :type="PAYMENT[invoice.paymentStatus]![1]">{{ PAYMENT[invoice.paymentStatus]![0] }}</el-tag> <el-tag v-if="invoice.overdue" type="danger">{{ tr('逾期') }}</el-tag></h1>
      <router-link :to="`/quotes/${invoice.quoteId}`">{{ tr('报价单 {0}', invoice.snapshot.quoteNumber) }}</router-link>
      <el-button tag="a" :href="`/api/admin/invoices/${invoice.id}/pdf?lang=en`" target="_blank">{{ tr('英文 PDF') }}</el-button>
      <el-button tag="a" :href="`/api/admin/invoices/${invoice.id}/pdf?lang=zh`" target="_blank">{{ tr('中文 PDF') }}</el-button>
      <el-button v-if="invoice.status === 'issued' && can('finance')" @click="voidInvoice">{{ tr('作废') }}</el-button>
    </div>
    <el-alert v-if="invoice.voidReason" type="info" :title="tr('作废原因：{0}', invoice.voidReason)" :closable="false" style="margin-bottom: 16px" />

    <section v-if="invoice.terms.length" class="panel">
      <h2>{{ tr('付款计划') }}</h2>
      <el-table :data="invoice.terms" size="small">
        <el-table-column prop="label" :label="tr('款项')" />
        <el-table-column :label="tr('应付')" align="right"><template #default="{ row }">{{ formatMoney(row.amount, invoice!.currency) }}</template></el-table-column>
        <el-table-column :label="tr('已付')" align="right"><template #default="{ row }">{{ formatMoney(row.paid, invoice!.currency) }}</template></el-table-column>
        <el-table-column :label="tr('到期日')"><template #default="{ row }">{{ row.dueDate ?? '—' }}</template></el-table-column>
        <el-table-column :label="tr('状态')"><template #default="{ row }"><el-tag :type="PAYMENT[row.status]![1]">{{ PAYMENT[row.status]![0] }}</el-tag> <el-tag v-if="row.overdue" type="danger">{{ tr('逾期') }}</el-tag></template></el-table-column>
        <el-table-column width="110"><template #default="{ row }"><el-button v-if="can('finance') && invoice!.status === 'issued' && row.status !== 'paid'" size="small" type="primary" @click="openPay(row)">{{ tr('登记收款') }}</el-button></template></el-table-column>
      </el-table>
    </section>
    <section v-if="invoice.payments.length" class="panel">
      <h2>{{ tr('收款记录') }}</h2>
      <el-table :data="invoice.payments" size="small">
        <el-table-column prop="paidAt" :label="tr('到账日期')" width="110" />
        <el-table-column :label="tr('款项')"><template #default="{ row }">{{ termLabel(row.termId) }}</template></el-table-column>
        <el-table-column :label="tr('到账金额')" align="right"><template #default="{ row }">{{ formatMoney(row.amount, row.currency) }}<div v-if="row.currency !== invoice!.currency" class="muted">{{ tr('抵 {0}', formatMoney(row.appliedAmount, invoice!.currency)) }}</div></template></el-table-column>
        <el-table-column prop="reference" :label="tr('流水号')" />
        <el-table-column prop="note" :label="tr('备注')" />
        <el-table-column :label="tr('凭证')" width="70"><template #default="{ row }"><a v-if="row.attachmentId" :href="`/api/admin/attachments/${row.attachmentId}`" target="_blank">{{ tr('查看') }}</a></template></el-table-column>
        <el-table-column width="70"><template #default="{ row }"><el-button v-if="can('finance') && invoice!.status === 'issued'" link type="danger" @click="removePayment(row.id)">{{ tr('删除') }}</el-button></template></el-table-column>
      </el-table>
    </section>

    <section class="panel">
      <h2>{{ tr('单据内容') }} <span class="muted">{{ tr('开具于 {0}，已锁定', time(invoice.issuedAt)) }}</span></h2>
      <p>{{ [invoice.snapshot.buyer.company, invoice.snapshot.buyer.name, invoice.snapshot.buyer.country, invoice.snapshot.buyer.email].filter(Boolean).join(' · ') }}<br /><span class="muted">{{ [invoice.snapshot.incoterm, invoice.snapshot.destination].filter(Boolean).join(' ') }}</span></p>
      <el-table :data="invoice.snapshot.lines" size="small">
        <el-table-column :label="tr('商品@one')"><template #default="{ row }">{{ row.productName }}<div class="muted">{{ [row.variantName, row.sku, row.customs?.hsCode && `HS ${row.customs.hsCode}`, row.customs?.origin].filter(Boolean).join(' · ') }}</div></template></el-table-column>
        <el-table-column :label="tr('数量')" align="right"><template #default="{ row }">{{ row.qty }} {{ row.unit }}</template></el-table-column>
        <el-table-column :label="tr('单价')" align="right"><template #default="{ row }">{{ formatAmount(row.unitPrice, invoice!.currency) }}</template></el-table-column>
        <el-table-column :label="tr('金额')" align="right"><template #default="{ row }">{{ formatAmount(row.amount, invoice!.currency) }}</template></el-table-column>
      </el-table>
      <p v-if="invoice.snapshot.totals.credit" class="num muted">{{ tr('样品费抵扣 -{0}', formatMoney(invoice.snapshot.totals.credit, invoice.currency)) }}</p>
      <p class="num" style="font-size: 17px; font-weight: 700">{{ tr('合计 {0}', formatMoney(invoice.total, invoice.currency)) }}</p>
    </section>

    <el-dialog v-model="pay.open" :title="tr('登记收款：{0}', pay.label)" width="480px">
      <el-form label-position="top" @submit.prevent="submit">
        <div class="grid2">
          <el-form-item :label="tr('到账金额')" required><el-input v-model="pay.amount" inputmode="decimal"><template #append><el-select v-model="pay.currency" style="width: 84px"><el-option v-for="c in currencies" :key="c" :value="c" /></el-select></template></el-input></el-form-item>
          <el-form-item :label="tr('到账日期')" required><el-date-picker v-model="pay.paidAt" value-format="YYYY-MM-DD" style="width: 100%" /></el-form-item>
        </div>
        <el-form-item v-if="pay.currency !== invoice.currency" :label="tr('抵扣发票金额（{0}）', invoice.currency)" required><el-input v-model="pay.appliedAmount" inputmode="decimal" /></el-form-item>
        <el-form-item :label="tr('银行流水号')"><el-input v-model="pay.reference" /></el-form-item>
        <el-form-item :label="tr('付款凭证（PDF 或图片，仅后台可见）')"><input type="file" accept="application/pdf,image/*" @change="slip = ($event.target as HTMLInputElement).files?.[0] ?? null" /></el-form-item>
        <el-form-item :label="tr('备注')"><el-input v-model="pay.note" type="textarea" :rows="2" /></el-form-item>
        <el-checkbox v-model="pay.notifyBuyer">{{ tr('邮件通知客户已收款') }}</el-checkbox>
      </el-form>
      <template #footer><el-button @click="pay.open = false">{{ tr('取消') }}</el-button><el-button type="primary" :loading="busy" @click="submit">{{ tr('登记') }}</el-button></template>
    </el-dialog>
  </div>
</template>

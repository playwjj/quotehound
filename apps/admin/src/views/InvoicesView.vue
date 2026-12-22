<script setup lang="ts">
import { formatMoney, type AdminInvoiceSummary, type Page } from '@quotehound/shared';
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, attempt } from '../api';
import ExportDialog from '../components/ExportDialog.vue';
import { INVOICE, PAYMENT, time } from '../labels';
import { tr } from '../i18n';
const router = useRouter();
const query = reactive({ page: 1, pageSize: 20, q: '', view: '' });
const list = ref<Page<AdminInvoiceSummary> | null>(null);
const loading = ref(false);
const exporting = ref(false);
async function load(page = 1) {
  query.page = page;
  loading.value = true;
  const { view, ...q } = query;
  await attempt(async () => (list.value = await api.get('/invoices', { ...q, ...(view === 'commercial' ? { type: view } : { payment: view }) })));
  loading.value = false;
}
void load();
</script>

<template>
  <div class="page-head"><h1>{{ tr('发票与收款') }}</h1><el-button @click="exporting = true">{{ tr('导出 CSV') }}</el-button></div>
  <ExportDialog v-model="exporting" :kinds="[{ value: 'payments', label: tr('收款') }, { value: 'invoices', label: tr('发票') }]" />
  <div class="toolbar">
    <el-radio-group v-model="query.view" @change="load()">
      <el-radio-button value="">{{ tr('全部') }}</el-radio-button><el-radio-button value="open">{{ tr('待收款') }}</el-radio-button><el-radio-button value="overdue">{{ tr('已逾期') }}</el-radio-button><el-radio-button value="paid">{{ tr('已付清') }}</el-radio-button><el-radio-button value="commercial">{{ tr('商业发票') }}</el-radio-button>
    </el-radio-group>
    <el-input v-model="query.q" :placeholder="tr('发票号、公司、邮箱')" clearable style="width: 220px" @change="load()" />
  </div>
  <el-table v-loading="loading" :data="list?.data" style="cursor: pointer" :empty-text="tr('暂无发票。客户接受报价后，在报价单页面开具。')" @row-click="(r: AdminInvoiceSummary) => router.push(`/invoices/${r.id}`)">
    <el-table-column :label="tr('发票号')" width="150"><template #default="{ row }"><router-link :to="`/invoices/${row.id}`" @click.stop>{{ row.number }}</router-link></template></el-table-column>
    <el-table-column :label="tr('类型')" width="100"><template #default="{ row }">{{ INVOICE[row.type] }}</template></el-table-column>
    <el-table-column :label="tr('客户@one')" min-width="180"><template #default="{ row }">{{ row.company || row.email }}</template></el-table-column>
    <el-table-column :label="tr('金额')" width="150" align="right"><template #default="{ row }">{{ formatMoney(row.total, row.currency) }}</template></el-table-column>
    <el-table-column :label="tr('已收')" width="150" align="right"><template #default="{ row }">{{ row.paymentStatus ? formatMoney(row.paid, row.currency) : '—' }}</template></el-table-column>
    <el-table-column :label="tr('状态')" width="160"><template #default="{ row }"><el-tag v-if="row.status === 'void'" type="info">{{ tr('已作废') }}</el-tag><el-tag v-else-if="row.paymentStatus" :type="PAYMENT[row.paymentStatus]![1]">{{ PAYMENT[row.paymentStatus]![0] }}</el-tag> <el-tag v-if="row.overdue" type="danger">{{ tr('逾期') }}</el-tag></template></el-table-column>
    <el-table-column :label="tr('开具时间')" width="170"><template #default="{ row }">{{ time(row.issuedAt) }}</template></el-table-column>
  </el-table>
  <el-pagination v-if="list" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />
</template>

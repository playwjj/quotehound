<script setup lang="ts">
import { formatMoney, type AdminQuoteSummary, type FollowUp, type Page } from '@quotehound/shared';
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, attempt } from '../api';
import ExportDialog from '../components/ExportDialog.vue';
import { ago, FOLLOW_UP, LOST, PAYMENT, QUOTE, STAGE, time } from '../labels';
import { tr } from '../i18n';
const router = useRouter();
const route = useRoute();
const exporting = ref(false);
/** A status, 'followup' for everything that needs attention, 'orders' for accepted ones that are not completed, or 'unmarked' for lost ones without a reason. */
const tab = ref(route.query.view === 'followup' || route.query.view === 'unmarked' ? route.query.view : '');
const query = reactive({ page: 1, pageSize: 20, q: String(route.query.q ?? ''), kind: '' });
const list = ref<(Page<AdminQuoteSummary> & { counts: Record<string, number> }) | null>(null);
const loading = ref(false);
/** The tab the rows on screen belong to. */
const shown = ref(tab.value);
async function load(page = 1) {
  query.page = page;
  loading.value = true;
  await attempt(async () => {
    const t = tab.value;
    list.value = await api.get('/quotes', { ...query, ...(t === 'followup' || t === 'orders' || t === 'unmarked' ? { view: t } : { status: t }) });
    shown.value = t;
  });
  loading.value = false;
}
void load();
</script>

<template>
  <div class="page-head"><h1>{{ tr('询价与报价') }}</h1><el-button @click="exporting = true">{{ tr('导出 CSV') }}</el-button></div>
  <ExportDialog v-model="exporting" :kinds="[{ value: 'quotes', label: tr('报价单') }]" />
  <div class="toolbar">
    <el-radio-group v-model="tab" @change="load()">
      <el-radio-button value="">{{ tr('全部') }}</el-radio-button>
      <el-radio-button value="followup">{{ tr('待跟进 {0}', list?.counts.followup ?? 0) }}</el-radio-button>
      <el-radio-button value="orders">{{ tr('进行中订单 {0}', list?.counts.orders ?? 0) }}</el-radio-button>
      <el-radio-button v-for="([label], s) in QUOTE" :key="s" :value="s">{{ label }} {{ list?.counts[s] ?? 0 }}</el-radio-button>
    </el-radio-group>
    <el-tag v-if="tab === 'unmarked'" closable size="large" @close="tab = ''; load()">{{ tr('未填写流失原因') }}</el-tag>
    <el-select v-model="query.kind" :empty-values="[null, undefined]" style="width: 110px" :aria-label="tr('类型')" @change="load()"><el-option value="" :label="tr('所有类型')" /><el-option value="bulk" :label="tr('大货')" /><el-option value="sample" :label="tr('样品')" /></el-select>
    <el-input v-model="query.q" :placeholder="tr('单号、邮箱、公司')" clearable style="width: 220px" @change="load()" />
  </div>
  <el-table v-loading="loading" :data="list?.data" row-key="id" style="cursor: pointer" :empty-text="tr('暂无询价单')" @row-click="(r: AdminQuoteSummary) => router.push(`/quotes/${r.id}`)">
    <el-table-column :label="tr('单号')" width="170"><template #default="{ row }"><router-link :to="`/quotes/${row.id}`" @click.stop>{{ row.number }}</router-link> <el-tag v-if="row.kind === 'sample'" size="small" type="info">{{ tr('样品') }}</el-tag><div v-if="row.followUpOn" class="muted">{{ tr('跟进 {0}', row.followUpOn) }}</div></template></el-table-column>
    <el-table-column :label="tr('客户@one')" min-width="200"><template #default="{ row }">{{ row.company || row.email }}<div class="muted">{{ [row.company && row.email, row.country].filter(Boolean).join(' · ') }}</div></template></el-table-column>
    <el-table-column v-if="shown === 'followup'" key="why" :label="tr('跟进原因')" min-width="200"><template #default="{ row }"><div v-for="x in (row.followUps as FollowUp[])" :key="x.reason + x.detail">{{ FOLLOW_UP[x.reason] }}<div v-if="x.detail" class="muted">{{ x.detail }}</div></div></template></el-table-column>
    <el-table-column v-else key="lines" prop="lineCount" :label="tr('品项')" width="70" align="right" />
    <el-table-column :label="tr('金额')" width="150" align="right"><template #default="{ row }">{{ row.total ? formatMoney(row.total, row.currency) : '—' }}</template></el-table-column>
    <el-table-column :label="tr('状态')" width="130"><template #default="{ row }"><el-tag v-if="row.countered && row.status === 'quoted'" type="danger">{{ tr('客户还价') }}</el-tag><el-tag v-else-if="row.stage" :type="STAGE[row.stage]![1]">{{ STAGE[row.stage]![0] }}</el-tag><el-tag v-else :type="QUOTE[row.status]![1]">{{ QUOTE[row.status]![0] }}</el-tag><div v-if="row.status === 'quoted' && row.viewCount" class="muted">{{ tr('已看 {0} 次', row.viewCount) }}<template v-if="row.lastViewedAt"> · {{ ago(row.lastViewedAt) }}</template></div><div v-if="row.lostReason" class="muted">{{ LOST[row.lostReason] }}</div><div v-if="row.shipLate" style="color: #b91c1c; font-size: 12px">{{ tr('已过发货日期') }}</div></template></el-table-column>
    <el-table-column :label="tr('付款')" width="150"><template #default="{ row }"><template v-if="row.paymentStatus"><el-tag :type="PAYMENT[row.paymentStatus]![1]">{{ PAYMENT[row.paymentStatus]![0] }}</el-tag> <el-tag v-if="row.overdue" type="danger">{{ tr('逾期') }}</el-tag></template></template></el-table-column>
    <el-table-column v-if="shown !== 'followup'" key="created" :label="tr('提交时间')" width="190"><template #default="{ row }">{{ time(row.createdAt) }}</template></el-table-column>
  </el-table>
  <el-pagination v-if="list" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />
</template>

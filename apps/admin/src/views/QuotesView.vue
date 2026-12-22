<script setup lang="ts">
import { formatMoney, type AdminQuoteSummary, type Page } from '@quotehound/shared';
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, attempt } from '../api';
import { PAYMENT, QUOTE, time } from '../labels';
const router = useRouter();
const query = reactive({ page: 1, pageSize: 20, q: '', status: '' });
const list = ref<(Page<AdminQuoteSummary> & { counts: Record<string, number> }) | null>(null);
const loading = ref(false);
async function load(page = 1) {
  query.page = page;
  loading.value = true;
  await attempt(async () => (list.value = await api.get('/quotes', query)));
  loading.value = false;
}
void load();
</script>

<template>
  <div class="page-head"><h1>询价与报价</h1></div>
  <div class="toolbar">
    <el-radio-group v-model="query.status" @change="load()">
      <el-radio-button value="">全部</el-radio-button>
      <el-radio-button v-for="([label], s) in QUOTE" :key="s" :value="s">{{ label }} {{ list?.counts[s] ?? 0 }}</el-radio-button>
    </el-radio-group>
    <el-input v-model="query.q" placeholder="单号、邮箱、公司" clearable style="width: 220px" @change="load()" />
  </div>
  <el-table v-loading="loading" :data="list?.data" row-key="id" style="cursor: pointer" empty-text="暂无询价单" @row-click="(r: AdminQuoteSummary) => router.push(`/quotes/${r.id}`)">
    <el-table-column label="单号" width="140"><template #default="{ row }"><router-link :to="`/quotes/${row.id}`" @click.stop>{{ row.number }}</router-link></template></el-table-column>
    <el-table-column label="客户" min-width="200"><template #default="{ row }">{{ row.company || row.email }}<div class="muted">{{ [row.company && row.email, row.country].filter(Boolean).join(' · ') }}</div></template></el-table-column>
    <el-table-column prop="lineCount" label="品项" width="70" align="right" />
    <el-table-column label="金额" width="150" align="right"><template #default="{ row }">{{ row.total ? formatMoney(row.total, row.currency) : '—' }}</template></el-table-column>
    <el-table-column label="状态" width="100"><template #default="{ row }"><el-tag :type="QUOTE[row.status]![1]">{{ QUOTE[row.status]![0] }}</el-tag></template></el-table-column>
    <el-table-column label="付款" width="150"><template #default="{ row }"><template v-if="row.paymentStatus"><el-tag :type="PAYMENT[row.paymentStatus]![1]">{{ PAYMENT[row.paymentStatus]![0] }}</el-tag> <el-tag v-if="row.overdue" type="danger">逾期</el-tag></template></template></el-table-column>
    <el-table-column label="提交时间" width="170"><template #default="{ row }">{{ time(row.createdAt) }}</template></el-table-column>
  </el-table>
  <el-pagination v-if="list" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />
</template>

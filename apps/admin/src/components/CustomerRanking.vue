<script setup lang="ts">
import { formatMoney, type CustomerRanking, type CustomerSort } from '@quotehound/shared';
import { reactive, ref, watch } from 'vue';
import { api, attempt } from '../api';
import { tr } from '../i18n';
const props = defineProps<{ days: number }>();
const query = reactive({ page: 1, pageSize: 10, sort: 'amount' as CustomerSort, currency: '' });
const list = ref<CustomerRanking | null>(null);
const loading = ref(false);
async function load(page = 1) {
  query.page = page;
  loading.value = true;
  await attempt(async () => {
    list.value = await api.get('/dashboard/customers', { ...query, days: props.days });
    query.currency = list.value!.currency;
  });
  loading.value = false;
}
watch(() => props.days, () => void load(), { immediate: true });
</script>

<template>
  <section class="panel">
    <h2>{{ tr('客户排行') }}</h2>
    <div class="toolbar">
      <el-radio-group v-model="query.sort" size="small" @change="load()"><el-radio-button value="amount">{{ tr('成交金额') }}</el-radio-button><el-radio-button value="inquiries">{{ tr('询价数') }}</el-radio-button><el-radio-button value="rate">{{ tr('成交率') }}</el-radio-button><el-radio-button value="speed">{{ tr('付款速度') }}</el-radio-button></el-radio-group>
      <el-select v-if="query.sort === 'amount' && list && list.currencies.length > 1" v-model="query.currency" size="small" style="width: 90px" :aria-label="tr('币种')" @change="load()"><el-option v-for="c in list.currencies" :key="c" :value="c" /></el-select>
    </div>
    <el-table v-loading="loading" :data="list?.data" size="small" :empty-text="tr('期间没有询价')">
      <el-table-column :label="tr('客户@one')" min-width="180"><template #default="{ row }"><router-link :to="{ path: '/customers/view', query: { email: row.email } }">{{ row.company || row.email }}</router-link><div v-if="row.company" class="muted">{{ row.email }}</div></template></el-table-column>
      <el-table-column :label="tr('成交金额')" min-width="130" align="right"><template #default="{ row }"><div v-for="a in row.amounts" :key="a.currency">{{ formatMoney(a.amount, a.currency) }}</div><template v-if="!row.amounts.length">—</template></template></el-table-column>
      <el-table-column prop="inquiries" :label="tr('询价@count')" width="90" align="right" /><el-table-column prop="quoted" :label="tr('已报价')" width="90" align="right" /><el-table-column prop="accepted" :label="tr('成交')" width="80" align="right" />
      <el-table-column :label="tr('成交率')" width="90" align="right"><template #default="{ row }">{{ row.quoted ? `${Math.round((row.accepted / row.quoted) * 100)}%` : '—' }}</template></el-table-column>
      <el-table-column :label="tr('接受到付清')" width="130" align="right"><template #default="{ row }">{{ row.daysToPay === null ? '—' : tr('平均 {0} 天', row.daysToPay) }}</template></el-table-column>
    </el-table>
    <el-pagination v-if="list && list.total > query.pageSize" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />
  </section>
</template>

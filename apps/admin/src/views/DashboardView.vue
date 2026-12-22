<script setup lang="ts">
import { formatMoney, toUnits, type Dashboard } from '@quotehound/shared';
import { computed, ref } from 'vue';
import { api, attempt } from '../api';
import TrendChart from '../components/TrendChart.vue';
const days = ref(30);
const data = ref<Dashboard | null>(null);
const loading = ref(false);
const table = ref(false);
async function load() {
  loading.value = true;
  await attempt(async () => (data.value = await api.get('/dashboard', { days: days.value })));
  loading.value = false;
}
void load();
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const share = (paid: string, total: string) => (toUnits(total) > 0n ? Number((toUnits(paid) * 1000n) / toUnits(total)) / 10 : 0);
const tiles = computed(() => {
  const { current: c, previous: p, samples } = data.value!;
  const points = (a: number, b: number, x: number, y: number) => {
    if (!b || !y) return '上期无数据';
    const d = Math.round((a / b) * 100) - Math.round((x / y) * 100);
    return `较上期 ${d > 0 ? '+' : ''}${d} 个百分点`;
  };
  return [
    { label: '大货询价', value: String(c.inquiries), note: p.inquiries ? `较上期 ${c.inquiries - p.inquiries >= 0 ? '+' : ''}${c.inquiries - p.inquiries}` : '上期无数据' },
    { label: '已报价', value: pct(c.quoted, c.inquiries), note: `${c.quoted} 张 · ${points(c.quoted, c.inquiries, p.quoted, p.inquiries)}` },
    { label: '报价成交率', value: pct(c.accepted, c.quoted), note: `${c.accepted} 张 · ${points(c.accepted, c.quoted, p.accepted, p.quoted)}` },
    { label: '样品申请', value: String(samples), note: '不计入左侧指标' },
  ];
});
</script>

<template>
  <div class="page-head"><h1>经营看板</h1></div>
  <div class="toolbar">
    <el-radio-group v-model="days" @change="load()"><el-radio-button :value="30">近 30 天</el-radio-button><el-radio-button :value="90">近 90 天</el-radio-button><el-radio-button :value="365">近一年</el-radio-button></el-radio-group>
    <span v-if="data" class="muted" style="align-self: center">{{ data.from }} 至 {{ data.to }} 收到的询价，按目前状态统计</span>
  </div>
  <div v-if="data" :style="{ opacity: loading ? 0.5 : 1 }">
    <div class="tiles">
      <div v-for="t in tiles" :key="t.label" class="panel"><div class="muted">{{ t.label }}</div><div class="value">{{ t.value }}</div><div class="muted">{{ t.note }}</div></div>
    </div>
    <section class="panel">
      <div class="page-head" style="margin-bottom: 4px"><h2 style="margin: 0 auto 0 0">询价趋势</h2><el-button size="small" @click="table = !table">{{ table ? '看图' : '看表格' }}</el-button></div>
      <el-table v-if="table" :data="data.trend" size="small" max-height="260"><el-table-column label="时间"><template #default="{ row }">{{ row.from === row.to ? row.from : `${row.from} 至 ${row.to}` }}</template></el-table-column><el-table-column prop="inquiries" label="询价" align="right" /><el-table-column prop="accepted" label="已成交" align="right" /></el-table>
      <TrendChart v-else :data="data.trend" />
    </section>
    <section class="panel">
      <h2>回款 <span class="muted">期间开具的形式发票，各币种分别统计</span></h2>
      <el-table :data="data.money" size="small" empty-text="期间没有开具形式发票">
        <el-table-column prop="currency" label="币种" width="80" />
        <el-table-column label="应收" align="right"><template #default="{ row }">{{ formatMoney(row.invoiced, row.currency) }}</template></el-table-column>
        <el-table-column label="已收" align="right"><template #default="{ row }">{{ formatMoney(row.paid, row.currency) }}</template></el-table-column>
        <el-table-column label="逾期未收" align="right"><template #default="{ row }">{{ toUnits(row.overdue) > 0n ? formatMoney(row.overdue, row.currency) : '—' }}</template></el-table-column>
        <el-table-column label="回款率" width="220"><template #default="{ row }"><div style="display: flex; align-items: center; gap: 10px"><div class="track"><div :style="{ width: `${share(row.paid, row.invoiced)}%` }" /></div>{{ share(row.paid, row.invoiced) }}%</div></template></el-table-column>
      </el-table>
    </section>
    <section class="panel">
      <h2>客户排行 <span class="muted">按成交单数，其次按询价数</span></h2>
      <el-table :data="data.customers" size="small" empty-text="期间没有询价">
        <el-table-column label="客户"><template #default="{ row }"><router-link :to="{ path: '/quotes', query: { q: row.email } }">{{ row.company || row.email }}</router-link><div v-if="row.company" class="muted">{{ row.email }}</div></template></el-table-column>
        <el-table-column prop="inquiries" label="询价" width="80" align="right" /><el-table-column prop="accepted" label="成交" width="80" align="right" />
        <el-table-column label="成交金额" align="right"><template #default="{ row }"><div v-for="a in row.amounts" :key="a.currency">{{ formatMoney(a.amount, a.currency) }}</div></template></el-table-column>
      </el-table>
    </section>
  </div>
</template>

<style scoped>
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 0 16px; }
.value { font-size: 28px; font-weight: 600; line-height: 1.4; }
.track { flex: 1; height: 8px; border-radius: 4px; background: #cce3fd; overflow: hidden; }
.track > div { height: 100%; background: #257de0; }
</style>

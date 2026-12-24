<script setup lang="ts">
import { formatMoney, toUnits, type Dashboard } from '@quotehound/shared';
import { computed, ref } from 'vue';
import { api, attempt } from '../api';
import BarList from '../components/BarList.vue';
import CustomerRanking from '../components/CustomerRanking.vue';
import SalesFunnel from '../components/SalesFunnel.vue';
import TrendChart from '../components/TrendChart.vue';
import { LOST } from '../labels';
import { tr } from '../i18n';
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
const lost = computed(() => {
  const { total, unmarked, reasons } = data.value!.lost;
  return [
    ...reasons.map((r) => ({ key: r.reason as string, label: LOST[r.reason]!, value: r.count, note: pct(r.count, total) })),
    ...(unmarked ? [{ key: 'unmarked', label: tr('未填写'), value: unmarked, note: pct(unmarked, total), muted: true }] : []),
  ];
});
const tiles = computed(() => {
  const { current: c, previous: p, samples } = data.value!;
  const points = (a: number, b: number, x: number, y: number) => {
    if (!b || !y) return tr('上期无数据');
    const d = Math.round((a / b) * 100) - Math.round((x / y) * 100);
    return tr('较上期 {0}{1} 个百分点', d > 0 ? '+' : '', d);
  };
  return [
    { label: tr('大货询价'), value: String(c.inquiries), note: p.inquiries ? tr('较上期 {0}{1}', c.inquiries - p.inquiries >= 0 ? '+' : '', c.inquiries - p.inquiries) : tr('上期无数据') },
    { label: tr('已报价'), value: pct(c.quoted, c.inquiries), note: tr('{0} 张 · {1}', c.quoted, points(c.quoted, c.inquiries, p.quoted, p.inquiries)) },
    { label: tr('报价成交率'), value: pct(c.accepted, c.quoted), note: tr('{0} 张 · {1}', c.accepted, points(c.accepted, c.quoted, p.accepted, p.quoted)) },
    { label: tr('样品申请'), value: String(samples), note: tr('不计入左侧指标') },
  ];
});
</script>

<template>
  <div class="page-head"><h1>{{ tr('经营看板') }}</h1></div>
  <div class="toolbar">
    <el-radio-group v-model="days" @change="load()"><el-radio-button :value="30">{{ tr('近 30 天') }}</el-radio-button><el-radio-button :value="90">{{ tr('近 90 天') }}</el-radio-button><el-radio-button :value="365">{{ tr('近一年') }}</el-radio-button></el-radio-group>
    <span v-if="data" class="muted" style="align-self: center">{{ tr('{0} 至 {1} 收到的询价，按目前状态统计', data.from, data.to) }}</span>
  </div>
  <div v-if="data" :style="{ opacity: loading ? 0.5 : 1 }">
    <div class="tiles">
      <div v-for="t in tiles" :key="t.label" class="panel"><div class="muted">{{ t.label }}</div><div class="value">{{ t.value }}</div><div class="muted">{{ t.note }}</div></div>
    </div>
    <section class="panel">
      <div class="page-head" style="margin-bottom: 4px"><h2 style="margin: 0 auto 0 0">{{ tr('询价趋势') }}</h2><el-button size="small" @click="table = !table">{{ table ? tr('看图') : tr('看表格') }}</el-button></div>
      <el-table v-if="table" :data="data.trend" size="small" max-height="260"><el-table-column :label="tr('时间')"><template #default="{ row }">{{ row.from === row.to ? row.from : tr('{0} 至 {1}', row.from, row.to) }}</template></el-table-column><el-table-column prop="inquiries" :label="tr('询价@count')" align="right" /><el-table-column prop="accepted" :label="tr('已成交')" align="right" /></el-table>
      <TrendChart v-else :data="data.trend" />
    </section>
    <div class="halves">
      <section class="panel">
        <h2>{{ tr('转化漏斗') }} <span class="muted">{{ tr('大货询价；首期款付清即已付定金') }}</span></h2>
        <SalesFunnel :funnel="data.current" />
      </section>
      <section class="panel">
        <h2>{{ tr('流失原因') }} <span class="muted">{{ tr('报价后被拒绝或过期，共 {0} 张', data.lost.total) }}</span></h2>
        <BarList v-if="data.lost.total" :items="lost" :max="data.lost.total" />
        <p v-else class="muted">{{ tr('期间没有流失的报价') }}</p>
        <p v-if="data.lost.unmarked" style="margin: 12px 0 0"><router-link :to="{ path: '/quotes', query: { view: 'unmarked' } }">{{ tr('补填流失原因') }}</router-link></p>
      </section>
    </div>
    <section class="panel">
      <h2>{{ tr('回款') }} <span class="muted">{{ tr('期间开具的形式发票，各币种分别统计') }}</span></h2>
      <el-table :data="data.money" size="small" :empty-text="tr('期间没有开具形式发票')">
        <el-table-column prop="currency" :label="tr('币种')" width="80" />
        <el-table-column :label="tr('应收')" align="right"><template #default="{ row }">{{ formatMoney(row.invoiced, row.currency) }}</template></el-table-column>
        <el-table-column :label="tr('已收')" align="right"><template #default="{ row }">{{ formatMoney(row.paid, row.currency) }}</template></el-table-column>
        <el-table-column :label="tr('逾期未收')" align="right"><template #default="{ row }">{{ toUnits(row.overdue) > 0n ? formatMoney(row.overdue, row.currency) : '—' }}</template></el-table-column>
        <el-table-column :label="tr('回款率')" width="220"><template #default="{ row }"><div style="display: flex; align-items: center; gap: 10px"><div class="track"><div :style="{ width: `${share(row.paid, row.invoiced)}%` }" /></div>{{ share(row.paid, row.invoiced) }}%</div></template></el-table-column>
      </el-table>
    </section>
    <CustomerRanking :days="days" />
  </div>
</template>

<style scoped>
.halves { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 0 16px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 0 16px; }
.value { font-size: 28px; font-weight: 600; line-height: 1.4; }
.track { flex: 1; height: 8px; border-radius: 4px; background: #cce3fd; overflow: hidden; }
.track > div { height: 100%; background: #257de0; }
</style>

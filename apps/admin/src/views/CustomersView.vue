<script setup lang="ts">
import type { CustomerList } from '@quotehound/shared';
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, attempt } from '../api';
import { ago, APPROVAL, contactReason, CUSTOMER_STAGE, time } from '../labels';
import { lang, tr } from '../i18n';
const route = useRoute();
const router = useRouter();
const query = reactive({ page: 1, pageSize: 20, q: '', stage: '', tag: '' });
/** 'contact' for customers worth contacting, 'guests' for people without an account, or an approval status. */
const tab = ref(route.query.view === 'contact' ? 'contact' : '');
const list = ref<CustomerList | null>(null);
const tags = ref<Array<{ tag: string; count: number }>>([]);
const loading = ref(false);
const filters = computed(() => ({ q: query.q, stage: query.stage, tag: query.tag, ...(tab.value === 'contact' ? { view: 'contact' } : tab.value === 'guests' ? { kind: 'guests' } : { approval: tab.value }) }));
async function load(page = 1) {
  query.page = page;
  loading.value = true;
  await attempt(async () => (list.value = await api.get('/customers/all', { ...filters.value, page, pageSize: query.pageSize })));
  loading.value = false;
}
void load();
void attempt(async () => (tags.value = await api.get('/customers/tags')));
const exportUrl = computed(() => `/api/admin/exports/customers.csv?${new URLSearchParams(Object.entries({ ...filters.value, lang }).filter(([, v]) => v))}`);
const link = (email: string) => ({ path: '/customers/view', query: { email } });
const open = (r: { email: string }) => router.push(link(r.email));
</script>

<template>
  <div class="page-head"><h1>{{ tr('客户') }}</h1><el-button tag="a" :href="exportUrl">{{ tr('导出 CSV') }}</el-button></div>
  <div class="toolbar">
    <el-radio-group v-model="tab" @change="load()"><el-radio-button value="">{{ tr('全部') }}</el-radio-button><el-radio-button value="contact">{{ tr('建议联系 {0}', list?.contact ?? 0) }}</el-radio-button><el-radio-button v-for="([label], s) in APPROVAL" :key="s" :value="s">{{ label }}</el-radio-button><el-radio-button value="guests">{{ tr('游客') }}</el-radio-button></el-radio-group>
    <el-select v-model="query.stage" :placeholder="tr('活跃程度')" clearable style="width: 120px" :aria-label="tr('活跃程度')" @change="load()"><el-option v-for="([label], s) in CUSTOMER_STAGE" :key="s" :value="s" :label="label" /></el-select>
    <el-select v-if="tags.length" v-model="query.tag" :placeholder="tr('标签')" clearable filterable style="width: 160px" :aria-label="tr('标签')" @change="load()"><el-option v-for="t in tags" :key="t.tag" :value="t.tag" :label="`${t.tag} (${t.count})`" /></el-select>
    <el-input v-model="query.q" :placeholder="tr('邮箱、公司、联系人')" clearable style="width: 200px" @change="load()" />
  </div>
  <p v-if="tab === 'contact'" class="muted" style="margin: 0 0 12px">{{ tr('按以往订单推算即将再次采购，或下过单后很久没有询价的客户。发过邮件或写了跟进记录后会移出。') }}</p>
  <el-table v-loading="loading" :data="list?.data" style="cursor: pointer" :empty-text="tab === 'contact' ? tr('目前没有需要主动联系的客户') : tr('没有符合条件的客户')" @row-click="open">
    <el-table-column :label="tr('客户@one')" min-width="210"><template #default="{ row }"><router-link :to="link(row.email)" @click.stop>{{ row.companyName || row.email }}</router-link><div class="muted">{{ [row.companyName && row.email, row.contactName].filter(Boolean).join(' · ') }}</div><el-tag v-for="t in row.tags" :key="t" size="small" type="info" style="margin: 2px 4px 0 0">{{ t }}</el-tag></template></el-table-column>
    <el-table-column v-if="tab === 'contact'" key="why" :label="tr('原因')" min-width="230"><template #default="{ row }">{{ contactReason(row) }}</template></el-table-column>
    <el-table-column prop="country" :label="tr('国家/地区')" width="110" />
    <el-table-column :label="tr('活跃程度')" width="100"><template #default="{ row }"><el-tag v-if="row.stage" :type="CUSTOMER_STAGE[row.stage]![1]">{{ CUSTOMER_STAGE[row.stage]![0] }}</el-tag><template v-else>—</template></template></el-table-column>
    <el-table-column :label="tr('等级')" width="100"><template #default="{ row }">{{ row.account ? row.account.tier : tr('游客') }}</template></el-table-column>
    <el-table-column :label="tr('审核')" width="100"><template #default="{ row }"><template v-if="row.account"><el-tag :type="APPROVAL[row.account.approvalStatus]![1]">{{ APPROVAL[row.account.approvalStatus]![0] }}</el-tag><div v-if="!row.account.emailVerified" class="muted">{{ tr('邮箱未验证') }}</div></template><template v-else>—</template></template></el-table-column>
    <el-table-column prop="inquiries" :label="tr('询价@count')" width="80" align="right" />
    <el-table-column prop="orders" :label="tr('成交')" width="80" align="right" />
    <el-table-column :label="tr('最近询价')" width="120"><template #default="{ row }"><span v-if="row.lastInquiryAt" :title="time(row.lastInquiryAt)">{{ ago(row.lastInquiryAt) }}</span><template v-else>—</template></template></el-table-column>
  </el-table>
  <el-pagination v-if="list" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />
</template>

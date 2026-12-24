<script setup lang="ts">
import type { AdminCustomer, GuestSummary, Page } from '@quotehound/shared';
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, attempt } from '../api';
import { ago, APPROVAL, time } from '../labels';
import { tr } from '../i18n';
const router = useRouter();
const query = reactive({ page: 1, pageSize: 20, q: '' });
/** An approval status, or 'guests' for people without an account. */
const tab = ref('');
const list = ref<Page<AdminCustomer> | null>(null);
const guests = ref<Page<GuestSummary> | null>(null);
const loading = ref(false);
async function load(page = 1) {
  query.page = page;
  loading.value = true;
  await attempt(async () => {
    if (tab.value === 'guests') guests.value = await api.get('/customers/guests', query);
    else list.value = await api.get('/customers', { ...query, approval: tab.value });
  });
  loading.value = false;
}
void load();
const link = (email: string) => ({ path: '/customers/view', query: { email } });
const open = (r: { email: string }) => router.push(link(r.email));
</script>

<template>
  <div class="page-head"><h1>{{ tr('客户') }}</h1></div>
  <div class="toolbar">
    <el-radio-group v-model="tab" @change="load()"><el-radio-button value="">{{ tr('全部注册客户') }}</el-radio-button><el-radio-button v-for="([label], s) in APPROVAL" :key="s" :value="s">{{ label }}</el-radio-button><el-radio-button value="guests">{{ tr('游客') }}</el-radio-button></el-radio-group>
    <el-input v-model="query.q" :placeholder="tr('邮箱、公司、联系人')" clearable style="width: 220px" @change="load()" />
  </div>
  <el-table v-if="tab === 'guests'" key="guests" v-loading="loading" :data="guests?.data" style="cursor: pointer" :empty-text="tr('没有未注册的询价客户')" @row-click="open">
    <el-table-column :label="tr('客户@one')" min-width="200"><template #default="{ row }"><router-link :to="link(row.email)" @click.stop>{{ row.companyName || row.email }}</router-link><div class="muted">{{ [row.companyName && row.email, row.contactName].filter(Boolean).join(' · ') }}</div></template></el-table-column>
    <el-table-column prop="country" :label="tr('国家/地区')" width="120" />
    <el-table-column prop="quoteCount" :label="tr('询价单')" width="110" align="right" />
    <el-table-column :label="tr('最近询价')" width="170"><template #default="{ row }"><span :title="time(row.lastInquiryAt)">{{ ago(row.lastInquiryAt) }}</span></template></el-table-column>
  </el-table>
  <el-table v-else key="customers" v-loading="loading" :data="list?.data" style="cursor: pointer" :empty-text="tr('暂无注册客户。没有注册的询价客户在“游客”中。')" @row-click="open">
    <el-table-column :label="tr('客户@one')" min-width="200"><template #default="{ row }"><router-link :to="link(row.email)" @click.stop>{{ row.companyName || row.email }}</router-link><div class="muted">{{ [row.companyName && row.email, row.contactName].filter(Boolean).join(' · ') }}</div></template></el-table-column>
    <el-table-column prop="country" :label="tr('国家/地区')" width="120" />
    <el-table-column prop="tier" :label="tr('等级')" width="110" />
    <el-table-column :label="tr('审核')" width="100"><template #default="{ row }"><el-tag :type="APPROVAL[row.approvalStatus]![1]">{{ APPROVAL[row.approvalStatus]![0] }}</el-tag><div v-if="!row.emailVerified" class="muted">{{ tr('邮箱未验证') }}</div></template></el-table-column>
    <el-table-column prop="quoteCount" :label="tr('询价单')" width="110" align="right" />
    <el-table-column :label="tr('注册时间')" width="170"><template #default="{ row }">{{ time(row.createdAt) }}</template></el-table-column>
  </el-table>
  <el-pagination v-if="tab === 'guests' ? guests : list" class="pager" layout="total, prev, pager, next" :total="(tab === 'guests' ? guests : list)!.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />
</template>

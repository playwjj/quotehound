<script setup lang="ts">
import type { CustomerProfile, Page, SiteSettings } from '@quotehound/shared';
import { reactive, ref } from 'vue';
import { api, attempt, can } from '../api';
import { APPROVAL, time } from '../labels';
import { tr } from '../i18n';
interface Customer extends CustomerProfile { taxExempt: boolean; applicationNote: string | null; merchantNote: string | null; quoteCount: number; createdAt: string }
const query = reactive({ page: 1, pageSize: 20, q: '', approval: '' });
const list = ref<Page<Customer> | null>(null);
const tiers = ref<string[]>([]);
const loading = ref(false);
const edit = ref<Customer | null>(null);
const original = ref<Customer | null>(null);
async function load(page = 1) {
  query.page = page;
  loading.value = true;
  await attempt(async () => (list.value = await api.get('/customers', query)));
  loading.value = false;
}
void load();
void attempt(async () => (tiers.value = (await api.get<{ settings: SiteSettings }>('/settings')).settings.tiers));
async function save(approvalStatus?: 'approved' | 'rejected') {
  const c = { ...edit.value!, ...(approvalStatus ? { approvalStatus } : {}) };
  if (await attempt(() => api.put(`/customers/${c.id}`, c), tr('已保存'))) {
    edit.value = null;
    await load(query.page);
  }
}
</script>

<template>
  <div class="page-head"><h1>{{ tr('客户') }}</h1></div>
  <div class="toolbar">
    <el-radio-group v-model="query.approval" @change="load()"><el-radio-button value="">{{ tr('全部') }}</el-radio-button><el-radio-button v-for="([label], s) in APPROVAL" :key="s" :value="s">{{ label }}</el-radio-button></el-radio-group>
    <el-input v-model="query.q" :placeholder="tr('邮箱、公司、联系人')" clearable style="width: 220px" @change="load()" />
  </div>
  <el-table v-loading="loading" :data="list?.data" style="cursor: pointer" :empty-text="tr('暂无注册客户。游客询价不需要注册，见询价与报价。')" @row-click="(r: Customer) => { original = r; edit = { ...r }; }">
    <el-table-column :label="tr('客户@one')" min-width="200"><template #default="{ row }">{{ row.companyName || row.email }}<div class="muted">{{ [row.companyName && row.email, row.contactName].filter(Boolean).join(' · ') }}</div></template></el-table-column>
    <el-table-column prop="country" :label="tr('国家/地区')" width="120" />
    <el-table-column prop="tier" :label="tr('等级')" width="110" />
    <el-table-column :label="tr('审核')" width="100"><template #default="{ row }"><el-tag :type="APPROVAL[row.approvalStatus]![1]">{{ APPROVAL[row.approvalStatus]![0] }}</el-tag><div v-if="!row.emailVerified" class="muted">{{ tr('邮箱未验证') }}</div></template></el-table-column>
    <el-table-column prop="quoteCount" :label="tr('询价单')" width="110" align="right" />
    <el-table-column :label="tr('注册时间')" width="170"><template #default="{ row }">{{ time(row.createdAt) }}</template></el-table-column>
  </el-table>
  <el-pagination v-if="list" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />

  <el-dialog :model-value="!!edit" :title="edit?.email" width="560px" @close="edit = null">
    <el-form v-if="edit" label-position="top">
      <el-alert v-if="edit.applicationNote" type="info" :closable="false" :title="tr('申请说明：{0}', edit.applicationNote)" style="margin-bottom: 12px" />
      <el-alert v-if="!original?.emailVerified" type="warning" :closable="false" :title="tr('邮箱未验证：还不能确定申请人就是这个邮箱的主人。通过审核前，建议通过公司网站或电话核实。')" style="margin-bottom: 12px"><el-checkbox v-if="can('sales')" v-model="edit.emailVerified">{{ tr('我已通过其他方式核实此邮箱') }}</el-checkbox></el-alert>
      <div class="grid2">
        <el-form-item :label="tr('公司')"><el-input v-model="edit.companyName" /></el-form-item>
        <el-form-item :label="tr('联系人')"><el-input v-model="edit.contactName" /></el-form-item>
        <el-form-item :label="tr('国家/地区')"><el-input v-model="edit.country" /></el-form-item>
        <el-form-item :label="tr('电话')"><el-input v-model="edit.phone" /></el-form-item>
        <el-form-item :label="tr('价格等级（审核通过后生效）')"><el-select v-model="edit.tier"><el-option v-for="t in tiers" :key="t" :value="t" /></el-select></el-form-item>
        <el-form-item :label="tr('税务')"><el-checkbox v-model="edit.taxExempt">{{ tr('免税客户') }}</el-checkbox></el-form-item>
      </div>
      <el-form-item :label="tr('内部备注')"><el-input v-model="edit.merchantNote" type="textarea" :rows="2" /></el-form-item>
    </el-form>
    <template v-if="can('sales')" #footer>
      <el-button v-if="edit?.approvalStatus !== 'rejected'" @click="save('rejected')">{{ tr('拒绝专属价') }}</el-button>
      <el-button @click="save()">{{ tr('保存') }}</el-button>
      <el-button v-if="edit?.approvalStatus !== 'approved'" type="primary" @click="save('approved')">{{ tr('审核通过') }}</el-button>
    </template>
  </el-dialog>
</template>

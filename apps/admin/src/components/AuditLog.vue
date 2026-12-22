<script setup lang="ts">
import type { AuditEntry, Page } from '@quotehound/shared';
import { reactive, ref } from 'vue';
import { api, attempt } from '../api';
import { actionText, time } from '../labels';
import ChangeList from './ChangeList.vue';
defineProps<{ staff: Array<{ id: number; name: string }> }>();
const query = reactive({ page: 1, pageSize: 50, adminId: '' as number | '', q: '' });
const list = ref<Page<AuditEntry> | null>(null);
const load = (page = 1) => attempt(async () => {
  query.page = page;
  list.value = await api.get('/audit', query);
});
void load();
</script>

<template>
  <section class="panel">
    <div class="toolbar">
      <el-select v-model="query.adminId" clearable placeholder="所有人" style="width: 150px" @change="load()"><el-option v-for="a in staff" :key="a.id" :value="a.id" :label="a.name" /></el-select>
      <el-select v-model="query.q" clearable placeholder="所有操作" style="width: 150px" @change="load()"><el-option value="quotes" label="报价" /><el-option value="invoices" label="发票" /><el-option value="payments" label="收款" /><el-option value="products" label="商品" /><el-option value="price-lists" label="价目表" /><el-option value="customers" label="客户" /><el-option value="settings" label="设置" /><el-option value="admins" label="账号" /></el-select>
      <el-button @click="load(query.page)">刷新</el-button>
    </div>
    <el-table :data="list?.data" size="small" empty-text="还没有记录">
      <el-table-column label="时间" width="170"><template #default="{ row }">{{ time(row.createdAt) }}</template></el-table-column>
      <el-table-column prop="admin" label="账号" width="120" />
      <el-table-column label="操作" width="200"><template #default="{ row }">{{ actionText(row.action) }} <router-link v-if="row.targetId && /quotes\/:id/.test(row.action)" :to="`/quotes/${row.targetId}`">#{{ row.targetId }}</router-link><span v-else-if="row.targetId" class="muted">#{{ row.targetId }}</span></template></el-table-column>
      <el-table-column label="改动"><template #default="{ row }"><ChangeList :changes="row.changes" /></template></el-table-column>
      <el-table-column prop="ip" label="IP" width="130" />
    </el-table>
    <el-pagination v-if="list" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />
  </section>
</template>

<script setup lang="ts">
import type { MediaRef, Page } from '@quotehound/shared';
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, attempt } from '../api';
import { PRICE_VISIBILITY, PRODUCT, trim } from '../labels';
interface Row { id: number; name: string; sku: string | null; moq: number; unit: string; basePrice: string | null; status: string; visibility: string; priceVisibility: string; category: string | null; image: MediaRef | null; external: boolean }
const router = useRouter();
const query = reactive({ page: 1, pageSize: 20, q: '', status: '' });
const list = ref<Page<Row> | null>(null);
const loading = ref(false);
const selected = ref<Row[]>([]);
async function load(page = 1) {
  query.page = page;
  loading.value = true;
  await attempt(async () => (list.value = await api.get('/products', query)));
  loading.value = false;
}
void load();
async function bulk(command: string) {
  const [key, value] = command.split('=') as [string, string];
  if (await attempt(() => api.patch('/products', { ids: selected.value.map((r) => r.id), [key]: value }), '已更新')) await load(query.page);
}
</script>

<template>
  <div class="page-head"><h1>商品</h1><el-button type="primary" @click="router.push('/products/new')">新建商品</el-button></div>
  <div class="toolbar">
    <el-radio-group v-model="query.status" @change="load()"><el-radio-button value="">全部</el-radio-button><el-radio-button v-for="([label], s) in PRODUCT" :key="s" :value="s">{{ label }}</el-radio-button></el-radio-group>
    <el-input v-model="query.q" placeholder="名称、SKU" clearable style="width: 220px" @change="load()" />
    <el-dropdown v-if="selected.length" @command="bulk">
      <el-button>批量设置（{{ selected.length }}）</el-button>
      <template #dropdown><el-dropdown-menu>
        <el-dropdown-item v-for="([label], s) in PRODUCT" :key="s" :command="`status=${s}`">状态：{{ label }}</el-dropdown-item>
        <el-dropdown-item v-for="(label, v) in PRICE_VISIBILITY" :key="v" :command="`priceVisibility=${v}`" :divided="v === 'public'">价格：{{ label }}</el-dropdown-item>
        <el-dropdown-item command="visibility=public" divided>商品：所有人可见</el-dropdown-item><el-dropdown-item command="visibility=login">商品：仅登录可见</el-dropdown-item>
      </el-dropdown-menu></template>
    </el-dropdown>
  </div>
  <el-table v-loading="loading" :data="list?.data" row-key="id" empty-text="没有商品" @selection-change="(r: Row[]) => (selected = r)">
    <el-table-column type="selection" width="40" />
    <el-table-column width="64"><template #default="{ row }"><img v-if="row.image" :src="row.image.url" alt="" style="width: 44px; height: 44px; object-fit: cover; border-radius: 4px; display: block" /></template></el-table-column>
    <el-table-column label="名称" min-width="220"><template #default="{ row }"><router-link :to="`/products/${row.id}`">{{ row.name }}</router-link> <el-tag v-if="row.external" size="small" type="info">CatalogHound</el-tag><div class="muted">{{ [row.sku, row.category].filter(Boolean).join(' · ') }}</div></template></el-table-column>
    <el-table-column label="起订量" width="110" align="right"><template #default="{ row }">{{ row.moq }} {{ row.unit }}</template></el-table-column>
    <el-table-column label="基准价" width="110" align="right"><template #default="{ row }">{{ trim(row.basePrice) || '—' }}</template></el-table-column>
    <el-table-column label="价格可见" width="100"><template #default="{ row }">{{ PRICE_VISIBILITY[row.priceVisibility] }}</template></el-table-column>
    <el-table-column label="状态" width="150"><template #default="{ row }"><el-tag :type="PRODUCT[row.status]![1]">{{ PRODUCT[row.status]![0] }}</el-tag> <span v-if="row.visibility === 'login'" class="muted">仅登录</span></template></el-table-column>
  </el-table>
  <el-pagination v-if="list" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />
</template>

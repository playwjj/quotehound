<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { Product } from '@quotehound/shared';

const apiBase = import.meta.env.VITE_API_BASE ?? 'http://localhost:3001';
const products = ref<Product[]>([]);
const loading = ref(true);
const error = ref('');

onMounted(async () => {
  try {
    const res = await fetch(`${apiBase}/api/products`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    products.value = (await res.json()) as Product[];
  } catch (e) {
    error.value = `无法连接 API（${apiBase}）：${(e as Error).message}`;
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <h2>商品</h2>
  <el-alert v-if="error" type="error" :title="error" show-icon />
  <el-table v-loading="loading" :data="products" style="width: 100%">
    <el-table-column prop="id" label="ID" width="70" />
    <el-table-column prop="name" label="名称" />
    <el-table-column prop="sku" label="SKU" />
    <el-table-column prop="slug" label="Slug" />
    <el-table-column prop="moq" label="MOQ" width="90" />
    <el-table-column prop="status" label="状态" width="110" />
  </el-table>
</template>

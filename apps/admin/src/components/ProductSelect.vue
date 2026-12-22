<script setup lang="ts">
import type { Page } from '@quotehound/shared';
import { ref } from 'vue';
import { api, attempt } from '../api';
import { tr } from '../i18n';
export interface ProductHit { id: number; name: string; sku: string | null; unit: string; moq: number; basePrice: string | null }
const emit = defineEmits<{ pick: [ProductHit] }>();
const hits = ref<ProductHit[]>([]);
const loading = ref(false);
const value = ref<number | null>(null);
async function search(q: string) {
  loading.value = true;
  await attempt(async () => (hits.value = (await api.get<Page<ProductHit>>('/products', { q, pageSize: 20 })).data));
  loading.value = false;
}
function choose(id: number) {
  const hit = hits.value.find((h) => h.id === id);
  value.value = null;
  if (hit) emit('pick', hit);
}
</script>

<template>
  <el-select v-model="value" filterable remote :remote-method="search" :loading="loading" :placeholder="tr('搜索商品名称或 SKU')" style="width: 280px" @focus="search('')" @change="choose">
    <el-option v-for="h in hits" :key="h.id" :value="h.id" :label="[h.name, h.sku].filter(Boolean).join(' · ')" />
  </el-select>
</template>

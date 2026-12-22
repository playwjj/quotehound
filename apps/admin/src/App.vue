<script setup lang="ts">
import { useRoute } from 'vue-router';
const route = useRoute();
const menu = [
  { path: '/products', label: '商品' },
  { path: '/inquiries', label: '询价' },
  { path: '/quotes', label: '报价' },
  { path: '/invoices', label: '发票' },
  { path: '/customers', label: '客户' },
  { path: '/settings', label: '设置' },
];
</script>

<template>
  <router-view v-if="route.path === '/login'" />
  <el-container v-else style="min-height: 100vh">
    <el-aside width="200px">
      <div style="padding: 16px; font-weight: 700">QuoteHound</div>
      <el-menu :default-active="route.path" router>
        <el-menu-item v-for="item in menu" :key="item.path" :index="item.path">
          {{ item.label }}
        </el-menu-item>
      </el-menu>
    </el-aside>
    <el-main>
      <router-view />
    </el-main>
  </el-container>
</template>

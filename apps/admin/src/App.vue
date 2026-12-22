<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { api, attempt, can, session } from './api';
const route = useRoute();
const active = computed(() => `/${route.path.split('/')[1]}`);
const menu = computed(() => [
  { path: '/dashboard', label: '经营看板' },
  { path: '/quotes', label: '询价与报价' },
  { path: '/inbound', label: '邮件询价', show: can('sales') },
  { path: '/invoices', label: '发票与收款' },
  { path: '/customers', label: '客户' },
  { path: '/products', label: '商品' },
  { path: '/taxonomy', label: '分类与属性', show: can() },
  { path: '/price-lists', label: '价目表', show: can() },
  { path: '/content', label: '页面与新闻', show: can() },
  { path: '/settings', label: '设置', show: can() },
].filter((m) => m.show !== false));
const shopUrl = import.meta.env.DEV ? 'http://localhost:3000/' : '/';
const signOut = () => attempt(async () => {
  await api.post('/auth/logout');
  location.reload();
});
</script>

<template>
  <router-view v-if="route.path === '/login'" />
  <el-container v-else style="min-height: 100vh">
    <el-aside width="180px" style="background: #fff; border-right: 1px solid #e2e8f0">
      <div style="padding: 18px 20px; font-weight: 700">QuoteHound</div>
      <el-menu :default-active="active" router style="border-right: 0">
        <el-menu-item v-for="item in menu" :key="item.path" :index="item.path">{{ item.label }}</el-menu-item>
      </el-menu>
      <div class="muted" style="padding: 20px">
        <router-link to="/account">{{ session.admin?.name }}</router-link><br />
        <a :href="shopUrl" target="_blank">查看前台</a> · <el-button link type="primary" @click="signOut">退出</el-button>
      </div>
    </el-aside>
    <el-main><router-view :key="route.path" /></el-main>
  </el-container>
</template>

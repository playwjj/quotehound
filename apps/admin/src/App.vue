<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { api, attempt, can, session } from './api';
import { lang, switchLang, tr } from './i18n';
const route = useRoute();
const active = computed(() => `/${route.path.split('/')[1]}`);
const menu = computed(() => [
  { path: '/dashboard', label: tr('经营看板') },
  { path: '/quotes', label: tr('询价与报价') },
  { path: '/inbound', label: tr('邮件询价'), show: can('sales') },
  { path: '/invoices', label: tr('发票与收款') },
  { path: '/customers', label: tr('客户') },
  { path: '/products', label: tr('商品') },
  { path: '/taxonomy', label: tr('分类与属性'), show: can() },
  { path: '/price-lists', label: tr('价目表'), show: can() },
  { path: '/content', label: tr('页面与新闻'), show: can() },
  { path: '/settings', label: tr('设置'), show: can() },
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
    <el-aside width="200px" style="background: #fff; border-right: 1px solid #e2e8f0">
      <div style="display: flex; align-items: center; gap: 10px; padding: 14px 20px; font-weight: 700"><img src="./assets/logo.png" alt="" width="32" height="32" />QuoteHound</div>
      <el-menu :default-active="active" router style="border-right: 0">
        <el-menu-item v-for="item in menu" :key="item.path" :index="item.path">{{ item.label }}</el-menu-item>
      </el-menu>
      <div class="side-foot">
        <div>
          <router-link class="side-name" to="/account" :title="session.admin?.name">{{ session.admin?.name }}</router-link>
          <el-button link type="primary" @click="signOut">{{ tr('退出') }}</el-button>
        </div>
        <div>
          <a :href="shopUrl" target="_blank">{{ tr('查看前台') }}</a>
          <el-button link type="primary" @click="switchLang">{{ lang === 'zh' ? 'English' : '中文' }}</el-button>
        </div>
      </div>
    </el-aside>
    <el-main><router-view :key="route.path" /></el-main>
  </el-container>
</template>

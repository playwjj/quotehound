<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, attempt, loadSession, session } from '../api';
import { currencies } from '../labels';
const route = useRoute();
const router = useRouter();
const busy = ref(false);
const form = reactive({
  email: '', password: '', name: '', siteName: '', currency: 'USD', defaultLocale: 'en', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
});
async function submit() {
  busy.value = true;
  await attempt(async () => {
    if (session.needsSetup) await api.post('/auth/setup', form);
    else await api.post('/auth/login', { email: form.email, password: form.password });
    await loadSession();
    await router.push(String(route.query.next ?? '/quotes'));
  });
  busy.value = false;
}
</script>

<template>
  <div class="panel" style="max-width: 380px; margin: 10vh auto; padding: 28px">
    <h1>{{ session.needsSetup ? '初始化 QuoteHound' : '登录后台' }}</h1>
    <p v-if="session.needsSetup" class="muted">创建管理员账号并设置站点的基本信息，之后都可以在"设置"中修改。</p>
    <el-form :model="form" label-position="top" style="margin-top: 16px" @submit.prevent="submit">
      <template v-if="session.needsSetup">
        <el-form-item label="站点名称" required><el-input v-model="form.siteName" maxlength="100" /></el-form-item>
        <el-form-item label="默认币种"><el-select v-model="form.currency"><el-option v-for="c in currencies" :key="c" :value="c" /></el-select></el-form-item>
        <el-form-item label="前台默认语言"><el-radio-group v-model="form.defaultLocale"><el-radio value="en">English</el-radio><el-radio value="zh">中文</el-radio></el-radio-group></el-form-item>
        <el-form-item label="您的姓名" required><el-input v-model="form.name" autocomplete="name" /></el-form-item>
      </template>
      <el-form-item label="邮箱" required><el-input v-model="form.email" type="email" autocomplete="username" /></el-form-item>
      <el-form-item :label="session.needsSetup ? '密码（至少 10 个字符）' : '密码'" required>
        <el-input v-model="form.password" type="password" show-password :autocomplete="session.needsSetup ? 'new-password' : 'current-password'" />
      </el-form-item>
      <el-button type="primary" native-type="submit" :loading="busy" style="width: 100%">{{ session.needsSetup ? '完成初始化' : '登录' }}</el-button>
    </el-form>
  </div>
</template>

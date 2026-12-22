<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError, attempt, loadSession, session } from '../api';
import { currencies } from '../labels';
import { lang, switchLang, tr } from '../i18n';
const route = useRoute();
const router = useRouter();
const busy = ref(false);
const code = ref('');
const needsCode = ref(false);
const form = reactive({
  email: '', password: '', name: '', siteName: '', currency: 'USD', defaultLocale: 'en', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
});
async function submit() {
  busy.value = true;
  await attempt(async () => {
    if (session.needsSetup) await api.post('/auth/setup', form);
    else {
      try {
        await api.post('/auth/login', { email: form.email, password: form.password, code: needsCode.value ? code.value : undefined });
      } catch (e) {
        code.value = '';
        if (!(e instanceof ApiError && e.code === 'two_factor') || needsCode.value) throw e;
        needsCode.value = true;
        return;
      }
    }
    await loadSession();
    await router.push(String(route.query.next ?? '/quotes'));
  });
  busy.value = false;
}
</script>

<template>
  <div class="panel" style="max-width: 380px; margin: 10vh auto; padding: 28px">
    <el-button link type="primary" style="float: right" @click="switchLang">{{ lang === 'zh' ? 'English' : '中文' }}</el-button>
    <img src="../assets/logo.png" alt="QuoteHound" width="64" height="64" style="display: block; margin-bottom: 16px" />
    <h1>{{ session.needsSetup ? tr('初始化 QuoteHound') : tr('登录后台') }}</h1>
    <p v-if="session.needsSetup" class="muted">{{ tr('创建管理员账号并设置站点的基本信息，之后都可以在"设置"中修改。') }}</p>
    <el-form :model="form" label-position="top" style="margin-top: 16px" @submit.prevent="submit">
      <template v-if="session.needsSetup">
        <el-form-item :label="tr('站点名称')" required><el-input v-model="form.siteName" maxlength="100" /></el-form-item>
        <el-form-item :label="tr('默认币种')"><el-select v-model="form.currency"><el-option v-for="c in currencies" :key="c" :value="c" /></el-select></el-form-item>
        <el-form-item :label="tr('前台默认语言')"><el-radio-group v-model="form.defaultLocale"><el-radio value="en">English</el-radio><el-radio value="zh">{{ tr('中文') }}</el-radio></el-radio-group></el-form-item>
        <el-form-item :label="tr('您的姓名')" required><el-input v-model="form.name" autocomplete="name" /></el-form-item>
      </template>
      <template v-if="needsCode">
        <p class="muted" style="margin-top: 0">{{ tr('打开手机上的验证器 App，输入 {0} 的 6 位验证码。', form.email) }}</p>
        <el-form-item :label="tr('验证码')" required><el-input v-model="code" autofocus inputmode="numeric" autocomplete="one-time-code" maxlength="7" /></el-form-item>
      </template>
      <el-form-item v-show="!needsCode" :label="tr('邮箱')" required><el-input v-model="form.email" type="email" autocomplete="username" /></el-form-item>
      <el-form-item v-show="!needsCode" :label="session.needsSetup ? tr('密码（至少 10 个字符）') : tr('密码')" required>
        <el-input v-model="form.password" type="password" show-password :autocomplete="session.needsSetup ? 'new-password' : 'current-password'" />
      </el-form-item>
      <el-button type="primary" native-type="submit" :loading="busy" style="width: 100%">{{ session.needsSetup ? tr('完成初始化') : tr('登录') }}</el-button>
      <p v-if="needsCode" class="muted">{{ tr('手机不在身边或已更换？请其他管理员在“设置 → 员工账号”中关闭您的两步验证。没有其他管理员时，在服务器上运行密码重置命令。') }} <el-button link type="primary" @click="needsCode = false; form.password = ''">{{ tr('返回') }}</el-button></p>
    </el-form>
  </div>
</template>

<script setup lang="ts">
import QRCode from 'qrcode';
import { reactive, ref } from 'vue';
import { api, attempt, loadSession, session } from '../api';
import { ROLE } from '../labels';
import { tr } from '../i18n';
const pw = reactive({ current: '', next: '' });
const changePassword = async () => {
  if (await attempt(() => api.put('/auth/password', pw), tr('密码已修改，其他设备已退出'))) Object.assign(pw, { current: '', next: '' });
};

const setup = ref<{ secret: string; image: string } | null>(null);
const confirm = reactive({ code: '', password: '' });
const startSetup = () => attempt(async () => {
  const r = await api.post<{ secret: string; url: string }>('/auth/two-factor/new');
  setup.value = { secret: r.secret, image: await QRCode.toDataURL(r.url, { width: 200, margin: 1 }) };
});
async function finish(on: boolean) {
  const ok = await attempt(() => api.post(on ? '/auth/two-factor' : '/auth/two-factor/off', { ...confirm, secret: setup.value?.secret }), on ? tr('两步验证已开启，其他设备已退出') : tr('两步验证已关闭'));
  confirm.code = '';
  if (!ok) return;
  confirm.password = '';
  setup.value = null;
  await loadSession();
}
</script>

<template>
  <div class="page-head"><h1>{{ tr('我的账号') }}</h1></div>
  <section v-if="session.admin" class="panel">{{ session.admin.name }} · {{ session.admin.email }} · {{ ROLE[session.admin.role] }}</section>
  <section class="panel">
    <h2>{{ tr('两步验证') }} <el-tag :type="session.admin?.twoFactor ? 'success' : 'info'">{{ session.admin?.twoFactor ? tr('已开启') : tr('未开启') }}</el-tag></h2>
    <template v-if="session.admin?.twoFactor">
      <p class="muted">{{ tr('登录时除密码外还需要手机上的验证码。更换手机前请先在这里关闭，再用新手机重新开启。') }}</p>
      <form class="toolbar" @submit.prevent="finish(false)"><el-input v-model="confirm.password" type="password" :placeholder="tr('当前密码')" autocomplete="current-password" style="width: 200px" /><el-input v-model="confirm.code" :placeholder="tr('6 位验证码')" inputmode="numeric" autocomplete="one-time-code" maxlength="7" style="width: 140px" /><el-button native-type="submit">{{ tr('关闭两步验证') }}</el-button></form>
    </template>
    <template v-else-if="!setup">
      <p class="muted">{{ tr('密码泄露时，别人没有您的手机也无法登录。支持 Google Authenticator、Microsoft Authenticator、1Password 等验证器 App。') }}</p>
      <el-button type="primary" @click="startSetup">{{ tr('开启两步验证') }}</el-button>
    </template>
    <div v-else style="display: flex; flex-wrap: wrap; gap: 24px; margin-top: 12px">
      <img :src="setup.image" :alt="tr('两步验证二维码')" width="200" height="200" />
      <div style="flex: 1; min-width: 260px">
        <p style="margin-top: 0">{{ tr('1. 用验证器 App 扫描二维码。无法扫描时手动输入密钥：') }}<br /><code style="overflow-wrap: anywhere">{{ setup.secret.match(/.{4}/g)?.join(' ') }}</code></p>
        <p>{{ tr('2. 输入 App 显示的验证码和您的当前密码：') }}</p>
        <form class="toolbar" @submit.prevent="finish(true)"><el-input v-model="confirm.code" :placeholder="tr('6 位验证码')" inputmode="numeric" autocomplete="one-time-code" maxlength="7" style="width: 140px" /><el-input v-model="confirm.password" type="password" :placeholder="tr('当前密码')" autocomplete="current-password" style="width: 200px" /><el-button type="primary" native-type="submit">{{ tr('确认开启') }}</el-button><el-button @click="setup = null">{{ tr('取消') }}</el-button></form>
      </div>
    </div>
  </section>
  <section class="panel">
    <h2>{{ tr('修改密码') }}</h2>
    <form class="toolbar" @submit.prevent="changePassword"><el-input v-model="pw.current" type="password" :placeholder="tr('当前密码')" autocomplete="current-password" style="width: 200px" /><el-input v-model="pw.next" type="password" :placeholder="tr('新密码（至少 10 位）')" autocomplete="new-password" style="width: 200px" /><el-button native-type="submit">{{ tr('修改') }}</el-button></form>
  </section>
</template>

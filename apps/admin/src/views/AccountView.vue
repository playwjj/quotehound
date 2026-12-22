<script setup lang="ts">
import { reactive } from 'vue';
import { api, attempt, session } from '../api';
import { ROLE } from '../labels';
const pw = reactive({ current: '', next: '' });
const changePassword = async () => {
  if (await attempt(() => api.put('/auth/password', pw), '密码已修改，其他设备已退出')) Object.assign(pw, { current: '', next: '' });
};
</script>

<template>
  <div class="page-head"><h1>我的账号</h1></div>
  <section v-if="session.admin" class="panel">{{ session.admin.name }} · {{ session.admin.email }} · {{ ROLE[session.admin.role] }}</section>
  <section class="panel">
    <h2>修改密码</h2>
    <form class="toolbar" @submit.prevent="changePassword"><el-input v-model="pw.current" type="password" placeholder="当前密码" autocomplete="current-password" style="width: 200px" /><el-input v-model="pw.next" type="password" placeholder="新密码（至少 10 位）" autocomplete="new-password" style="width: 200px" /><el-button native-type="submit">修改</el-button></form>
  </section>
</template>

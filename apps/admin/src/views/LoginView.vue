<script setup lang="ts">
import { reactive } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';

// Placeholder login: real auth lands with the customers/admin module.
const form = reactive({ email: '', password: '' });
const router = useRouter();
function submit() {
  ElMessage.info('登录功能开发中（占位页）');
  void router.push('/products');
}
</script>

<template>
  <div style="max-width: 360px; margin: 12vh auto; padding: 0 16px">
    <h1>QuoteHound Admin</h1>
    <el-form :model="form" label-position="top" @submit.prevent="submit">
      <el-form-item label="邮箱">
        <el-input v-model="form.email" type="email" autocomplete="username" />
      </el-form-item>
      <el-form-item label="密码">
        <el-input v-model="form.password" type="password" autocomplete="current-password" />
      </el-form-item>
      <el-button type="primary" native-type="submit" style="width: 100%">登录</el-button>
    </el-form>
  </div>
</template>

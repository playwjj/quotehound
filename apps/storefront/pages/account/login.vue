<script setup lang="ts">
const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const api = useApi();
const errorText = useErrorText();
const form = reactive({ email: '', password: '' });
const error = ref('');
const busy = ref(false);
async function submit() {
  busy.value = true;
  error.value = '';
  try {
    await api('/api/auth/login', { method: 'POST', body: form });
    await refreshMe();
    clearNuxtData(); // prices depend on who is looking
    const next = String(route.query.next ?? '');
    await navigateTo(/^\/(en|zh)\//.test(next) ? next : localePath('/account'));
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
useHead({ title: () => t('account.login'), meta: [{ name: 'robots', content: 'noindex' }] });
</script>

<template>
  <form class="card mx-auto max-w-md space-y-4 p-6" @submit.prevent="submit">
    <h1 class="text-xl font-bold">{{ t('account.login') }}</h1>
    <label class="block text-sm font-medium">{{ t('inquiry.email') }}<input v-model="form.email" type="email" required autocomplete="username" class="field mt-1" /></label>
    <label class="block text-sm font-medium">{{ t('account.password') }}<input v-model="form.password" type="password" required autocomplete="current-password" class="field mt-1" /></label>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
    <button class="btn w-full" :disabled="busy">{{ t('account.login') }}</button>
    <p class="text-sm"><NuxtLink :to="localePath('/account/forgot')" class="text-brand underline">{{ t('account.forgot') }}</NuxtLink></p>
    <p class="text-sm text-slate-600">{{ t('account.noAccount') }} <NuxtLink :to="localePath('/account/register')" class="text-brand underline">{{ t('account.register') }}</NuxtLink></p>
  </form>
</template>

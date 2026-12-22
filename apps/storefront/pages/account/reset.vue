<script setup lang="ts">
const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const api = useApi();
const errorText = useErrorText();
const password = ref('');
const error = ref('');
async function submit() {
  error.value = '';
  try {
    await api('/api/auth/reset', { method: 'POST', body: { token: String(route.query.token ?? ''), password: password.value } });
    await refreshMe();
    await navigateTo(localePath('/account'));
  } catch (e) {
    error.value = errorText(e);
  }
}
useHead({ title: () => t('account.reset'), meta: [{ name: 'robots', content: 'noindex' }, { name: 'referrer', content: 'no-referrer' }] });
</script>

<template>
  <form class="card mx-auto max-w-md space-y-4 p-6" @submit.prevent="submit">
    <h1 class="text-xl font-bold">{{ t('account.reset') }}</h1>
    <label class="block text-sm font-medium">{{ t('account.newPassword') }}<input v-model="password" type="password" required minlength="10" maxlength="200" autocomplete="new-password" class="field mt-1" /></label>
    <p class="text-xs text-slate-500">{{ t('account.passwordHint') }}</p>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
    <button class="btn w-full">{{ t('account.save') }}</button>
  </form>
</template>

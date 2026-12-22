<script setup lang="ts">
const { t, locale } = useI18n();
const api = useApi();
const errorText = useErrorText();
const email = ref('');
const sent = ref(false);
const error = ref('');
async function submit() {
  error.value = '';
  try {
    await api('/api/auth/forgot', { method: 'POST', body: { email: email.value, locale: locale.value } });
    sent.value = true;
  } catch (e) {
    error.value = errorText(e);
  }
}
useHead({ title: () => t('account.forgot'), meta: [{ name: 'robots', content: 'noindex' }] });
</script>

<template>
  <form class="card mx-auto max-w-md space-y-4 p-6" @submit.prevent="submit">
    <h1 class="text-xl font-bold">{{ t('account.forgot') }}</h1>
    <p v-if="sent" role="status" class="text-slate-700">{{ t('account.linkSent') }}</p>
    <template v-else>
      <p class="text-sm text-slate-600">{{ t('account.forgotText') }}</p>
      <label class="block text-sm font-medium">{{ t('inquiry.email') }}<input v-model="email" type="email" required autocomplete="email" class="field mt-1" /></label>
      <p v-if="error" role="alert" class="notice">{{ error }}</p>
      <button class="btn w-full">{{ t('account.sendLink') }}</button>
    </template>
  </form>
</template>

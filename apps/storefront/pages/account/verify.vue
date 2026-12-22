<script setup lang="ts">
const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const api = useApi();
const errorText = useErrorText();
const done = ref(false);
const error = ref('');
async function submit() {
  error.value = '';
  try {
    await api('/api/auth/verify', { method: 'POST', body: { token: String(route.query.token ?? '') } });
    done.value = true;
    await refreshMe();
  } catch (e) {
    error.value = errorText(e);
  }
}
useHead({ title: () => t('account.verify'), meta: [{ name: 'robots', content: 'noindex' }, { name: 'referrer', content: 'no-referrer' }] });
</script>

<template>
  <form class="card mx-auto max-w-md space-y-4 p-6" @submit.prevent="submit">
    <h1 class="text-xl font-bold">{{ t('account.verify') }}</h1>
    <template v-if="done">
      <p role="status">{{ t('account.verified') }}</p>
      <NuxtLink :to="localePath('/account')" class="btn inline-block">{{ t('account.continue') }}</NuxtLink>
    </template>
    <template v-else>
      <p class="text-sm text-slate-600">{{ t('account.verifyText') }}</p>
      <p v-if="error" role="alert" class="notice">{{ error }} <NuxtLink :to="localePath('/account')" class="underline">{{ t('account.continue') }}</NuxtLink></p>
      <button class="btn w-full">{{ t('account.verifyButton') }}</button>
    </template>
  </form>
</template>

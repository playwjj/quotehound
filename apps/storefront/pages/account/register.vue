<script setup lang="ts">
const { t, locale } = useI18n();
const localePath = useLocalePath();
const api = useApi();
const errorText = useErrorText();
const form = reactive({ email: '', password: '', contactName: '', companyName: '', country: '', phone: '', applicationNote: '' });
const error = ref('');
const busy = ref(false);
async function submit() {
  busy.value = true;
  error.value = '';
  try {
    await api('/api/auth/register', { method: 'POST', body: { ...form, locale: locale.value } });
    await refreshMe();
    clearNuxtData();
    await navigateTo(localePath('/account'));
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
useHead({ title: () => t('account.register'), meta: [{ name: 'robots', content: 'noindex' }] });
</script>

<template>
  <form class="card mx-auto max-w-lg space-y-4 p-6" @submit.prevent="submit">
    <div><h1 class="text-xl font-bold">{{ t('account.register') }}</h1><p class="mt-2 text-sm text-slate-600">{{ t('account.registerText') }}</p></div>
    <label class="block text-sm font-medium">{{ t('inquiry.email') }} *<input v-model="form.email" type="email" required maxlength="191" autocomplete="email" class="field mt-1" /></label>
    <label class="block text-sm font-medium">{{ t('account.password') }} *<input v-model="form.password" type="password" required minlength="10" maxlength="200" autocomplete="new-password" aria-describedby="pw-hint" class="field mt-1" /></label>
    <p id="pw-hint" class="!mt-1 text-xs text-slate-500">{{ t('account.passwordHint') }}</p>
    <div class="grid gap-4 sm:grid-cols-2">
      <label class="block text-sm font-medium">{{ t('inquiry.company') }} *<input v-model="form.companyName" required maxlength="255" autocomplete="organization" class="field mt-1" /></label>
      <label class="block text-sm font-medium">{{ t('inquiry.name') }}<input v-model="form.contactName" maxlength="128" autocomplete="name" class="field mt-1" /></label>
      <label class="block text-sm font-medium">{{ t('inquiry.country') }}<input v-model="form.country" maxlength="64" autocomplete="country-name" class="field mt-1" /></label>
      <label class="block text-sm font-medium">{{ t('inquiry.phone') }}<input v-model="form.phone" type="tel" maxlength="64" autocomplete="tel" class="field mt-1" /></label>
    </div>
    <label class="block text-sm font-medium">{{ t('account.application') }}<textarea v-model="form.applicationNote" rows="3" maxlength="2000" class="field mt-1" /></label>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
    <button class="btn w-full" :disabled="busy">{{ t('account.create') }}</button>
    <p class="text-sm text-slate-600">{{ t('account.haveAccount') }} <NuxtLink :to="localePath('/account/login')" class="text-brand underline">{{ t('account.login') }}</NuxtLink></p>
  </form>
</template>

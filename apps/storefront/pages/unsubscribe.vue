<script setup lang="ts">
const { t } = useI18n();
const route = useRoute();
const api = useApi();
const errorText = useErrorText();
const off = ref<boolean | null>(null);
const busy = ref(false);
const error = ref('');
/** By a button, not by opening the page: mail scanners open links on their own. */
async function set(wanted: boolean) {
  error.value = '';
  busy.value = true;
  try {
    await api(`/api/unsubscribe/${encodeURIComponent(String(route.query.token ?? ''))}${wanted ? '/undo' : ''}`, { method: 'POST' });
    off.value = !wanted;
  } catch (e) {
    error.value = errorText(e);
  }
  busy.value = false;
}
useHead({ title: () => t('unsubscribe.title'), meta: [{ name: 'robots', content: 'noindex' }, { name: 'referrer', content: 'no-referrer' }] });
</script>

<template>
  <form class="card mx-auto max-w-md space-y-4 p-6" @submit.prevent="set(off === true)">
    <h1 class="text-xl font-bold">{{ t('unsubscribe.title') }}</h1>
    <p role="status">{{ off === null ? t('unsubscribe.text') : off ? t('unsubscribe.done') : t('unsubscribe.undone') }}</p>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
    <button :class="off ? 'btn-ghost w-full' : 'btn w-full'" :disabled="busy">{{ off ? t('unsubscribe.undo') : t('unsubscribe.button') }}</button>
  </form>
</template>

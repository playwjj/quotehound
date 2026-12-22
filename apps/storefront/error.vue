<script setup lang="ts">
import type { NuxtError } from '#app';
const props = defineProps<{ error: NuxtError }>();
const { t, locale } = useI18n();
const missing = computed(() => props.error.statusCode === 404);
useHead({ title: () => t(missing.value ? 'error.notFound' : 'error.failed'), meta: [{ name: 'robots', content: 'noindex' }] });
</script>

<template>
  <main class="mx-auto max-w-xl px-4 py-24 text-center text-slate-900">
    <h1 class="text-2xl font-bold">{{ t(missing ? 'error.notFound' : 'error.failed') }}</h1>
    <p class="mt-3 text-slate-600">{{ t(missing ? 'error.notFoundText' : 'error.failedText') }}</p>
    <button class="btn mt-8" @click="clearError({ redirect: `/${locale}` })">{{ t('error.home') }}</button>
  </main>
</template>

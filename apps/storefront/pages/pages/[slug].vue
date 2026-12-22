<script setup lang="ts">
import type { ContentPage } from '@quotehound/shared';
const { locale } = useI18n();
const slug = encodeURIComponent(String(useRoute().params.slug));
const api = useApi();
const page = await usePage(`page-${slug}-${locale.value}`, () => api<ContentPage>(`/api/pages/${slug}`, { query: { locale: locale.value } }));
useSeoMeta({ title: () => page.value?.title, description: () => page.value?.seoDescription ?? undefined });
</script>

<template>
  <article v-if="page" class="mx-auto max-w-3xl">
    <h1 class="text-3xl font-bold">{{ page.title }}</h1>
    <!-- Sanitised by the API (common/render.ts). -->
    <div class="prose-content mt-6" v-html="page.html" />
  </article>
</template>

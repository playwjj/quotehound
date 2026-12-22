<script setup lang="ts">
import type { Page, PostSummary } from '@quotehound/shared';
const { t, locale } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const api = useApi();
const { date } = useFormat();
const { data } = await useAsyncData(`blog-${locale.value}`, () => api<Page<PostSummary>>('/api/posts', { query: { page: route.query.page, pageSize: 10, locale: locale.value } }), { watch: [() => route.query.page] });
useSeoMeta({ title: () => t('blog.title') });
</script>

<template>
  <div class="mx-auto max-w-3xl">
    <h1 class="text-2xl font-bold">{{ t('blog.title') }}</h1>
    <p v-if="!data?.data.length" class="mt-6 text-slate-600">{{ t('blog.empty') }}</p>
    <ul v-else class="mt-6 space-y-6">
      <li v-for="p in data.data" :key="p.slug" class="card relative overflow-hidden sm:flex">
        <MediaImage v-if="p.cover" :image="p.cover" sizes="(min-width: 640px) 220px, 100vw" class="h-44 w-full object-cover sm:h-auto sm:w-56" />
        <div class="p-5">
          <p class="text-sm text-slate-500">{{ date(p.publishedAt) }}</p>
          <h2 class="mt-1 text-lg font-semibold"><NuxtLink :to="localePath(`/blog/${p.slug}`)" class="after:absolute after:inset-0">{{ p.title }}</NuxtLink></h2>
          <p class="mt-2 text-sm text-slate-600">{{ p.excerpt }}</p>
        </div>
      </li>
    </ul>
    <Pager v-if="data" :page="data.page" :page-size="data.pageSize" :total="data.total" />
  </div>
</template>

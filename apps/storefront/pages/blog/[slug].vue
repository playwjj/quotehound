<script setup lang="ts">
import type { Post } from '@quotehound/shared';
const { t, locale } = useI18n();
const localePath = useLocalePath();
const config = useRuntimeConfig();
const slug = encodeURIComponent(String(useRoute().params.slug));
const api = useApi();
const { date } = useFormat();
const post = await usePage(`post-${slug}-${locale.value}`, () => api<Post>(`/api/posts/${slug}`, { query: { locale: locale.value } }));
useSeoMeta({
  title: () => post.value?.title, description: () => post.value?.excerpt, ogType: 'article', articlePublishedTime: () => post.value?.publishedAt ?? undefined,
  ogImage: () => (post.value?.cover ? config.public.appUrl + post.value.cover.url : undefined),
});
</script>

<template>
  <article v-if="post" class="mx-auto max-w-3xl">
    <NuxtLink :to="localePath('/blog')" class="text-sm text-brand hover:underline">{{ t('blog.back') }}</NuxtLink>
    <h1 class="mt-3 text-3xl font-bold">{{ post.title }}</h1>
    <p class="mt-2 text-sm text-slate-500">{{ date(post.publishedAt) }}</p>
    <MediaImage v-if="post.cover" :image="post.cover" sizes="(min-width: 768px) 768px, 100vw" eager class="mt-6 h-auto w-full rounded" />
    <!-- Sanitised by the API (common/render.ts). -->
    <div class="prose-content mt-6" v-html="post.html" />
  </article>
</template>

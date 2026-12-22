<script setup lang="ts">
const props = defineProps<{ page: number; pageSize: number; total: number }>();
const { t } = useI18n();
const route = useRoute();
const pages = computed(() => Math.ceil(props.total / props.pageSize));
const to = (page: number) => ({ query: { ...route.query, page: page > 1 ? page : undefined } });
</script>

<template>
  <nav v-if="pages > 1" class="mt-8 flex items-center justify-center gap-4 text-sm">
    <NuxtLink v-if="page > 1" :to="to(page - 1)" rel="prev" class="btn-ghost px-3 py-1.5">{{ t('pager.previous') }}</NuxtLink>
    <span>{{ t('pager.page', { page, pages }) }}</span>
    <NuxtLink v-if="page < pages" :to="to(page + 1)" rel="next" class="btn-ghost px-3 py-1.5">{{ t('pager.next') }}</NuxtLink>
  </nav>
</template>

<script setup lang="ts">
const { t } = useI18n();
const site = useSite();
useSeoMeta({ title: () => t('certificates.title') });
</script>

<template>
  <div>
    <h1 class="text-2xl font-bold">{{ t('certificates.title') }}</h1>
    <ul class="mt-6 grid grid-cols-2 gap-4 md:grid-cols-4">
      <li v-for="(c, i) in site?.certificates" :key="i" class="card overflow-hidden">
        <a :href="c.image.url" target="_blank"><MediaImage :image="{ ...c.image, alt: c.title }" sizes="(min-width: 768px) 270px, 50vw" class="aspect-[3/4] w-full object-contain p-2" /></a>
        <p class="border-t border-slate-200 p-3 text-center text-sm">{{ c.title }}</p>
      </li>
    </ul>
  </div>
</template>

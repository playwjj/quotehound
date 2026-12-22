<script setup lang="ts">
import type { Product } from '@quotehound/shared';

const config = useRuntimeConfig();
const { data: products, error } = await useFetch<Product[]>(
  `${config.public.apiBase}/api/products`,
);
useSeoMeta({ title: 'Products — QuoteHound', description: 'B2B product catalog.' });
</script>

<template>
  <h1 class="text-2xl font-bold">Products</h1>
  <p v-if="error" class="mt-4 text-red-600">Could not load products from the API.</p>
  <ul v-else class="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
    <li v-for="p in products" :key="p.id" class="rounded border p-4">
      <NuxtLink :to="`/products/${p.slug}`" class="font-semibold hover:text-brand">
        {{ p.name }}
      </NuxtLink>
      <p class="mt-1 text-sm text-slate-500">SKU: {{ p.sku ?? '—' }} · MOQ: {{ p.moq }} {{ p.unit }}</p>
      <p class="mt-2 line-clamp-2 text-sm text-slate-600">{{ p.description }}</p>
    </li>
  </ul>
</template>

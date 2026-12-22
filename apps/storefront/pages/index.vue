<script setup lang="ts">
useSeoMeta({
  title: 'QuoteHound — B2B Catalog',
  description: 'Browse our product catalog and request a quotation. No registration required.',
});
</script>

<template>
  <section class="py-10 text-center">
    <h1 class="text-4xl font-bold">Wholesale catalog, quote-based ordering</h1>
    <p class="mx-auto mt-4 max-w-2xl text-slate-600">
      Browse products, add them to your inquiry basket, and request a quote.
      No account needed — pricing is tiered and negotiated per order.
    </p>
    <NuxtLink
      to="/products"
      class="mt-6 inline-block rounded bg-brand px-6 py-3 font-medium text-white"
    >
      Browse products
    </NuxtLink>
  </section>
</template>

<script setup lang="ts">
const basket = useState<Array<{ slug: string; name: string; qty: number }>>('basket', () => []);
</script>

<template>
  <div class="min-h-screen bg-white text-slate-900">
    <header class="border-b">
      <nav class="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
        <NuxtLink to="/" class="text-lg font-bold text-brand">QuoteHound</NuxtLink>
        <div class="flex items-center gap-6 text-sm">
          <NuxtLink to="/products" class="hover:text-brand">Products</NuxtLink>
          <span class="rounded bg-brand px-3 py-1 text-white">
            Inquiry basket ({{ basket.length }})
          </span>
        </div>
      </nav>
    </header>
    <main class="mx-auto max-w-6xl px-4 py-8">
      <NuxtPage />
    </main>
    <footer class="border-t py-6 text-center text-sm text-slate-500">
      Powered by QuoteHound — your B2B platform, your data.
    </footer>
  </div>
</template>

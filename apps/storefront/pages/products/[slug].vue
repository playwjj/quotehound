<script setup lang="ts">
import type { Product } from '@quotehound/shared';

const route = useRoute();
const config = useRuntimeConfig();
const { data: product, error } = await useFetch<Product>(
  `${config.public.apiBase}/api/products/${route.params.slug}`,
);
if (error.value || !product.value) {
  throw createError({ statusCode: 404, statusMessage: 'Product not found' });
}
useSeoMeta({
  title: `${product.value.name} — QuoteHound`,
  description: product.value.description ?? undefined,
});

const basket = useState<Array<{ slug: string; name: string; qty: number }>>('basket', () => []);
const qty = ref(product.value.moq);
function addToBasket() {
  if (!product.value) return;
  basket.value.push({ slug: product.value.slug, name: product.value.name, qty: qty.value });
}
</script>

<template>
  <article v-if="product">
    <h1 class="text-3xl font-bold">{{ product.name }}</h1>
    <p class="mt-2 text-slate-500">
      SKU: {{ product.sku ?? '—' }} · MOQ: {{ product.moq }} {{ product.unit }}
    </p>
    <p class="mt-4 max-w-3xl text-slate-700">{{ product.description }}</p>
    <div class="mt-6 flex items-center gap-3">
      <label class="text-sm">Qty
        <input v-model.number="qty" type="number" :min="product.moq" class="ml-2 w-24 rounded border px-2 py-1" />
      </label>
      <button class="rounded bg-brand px-5 py-2 font-medium text-white" @click="addToBasket">
        Add to inquiry basket
      </button>
    </div>
    <p class="mt-3 text-sm text-slate-500">Price on request — no registration required to inquire.</p>
  </article>
</template>

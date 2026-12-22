<script setup lang="ts">
import { compareMoney, type ProductSummary } from '@quotehound/shared';
const props = defineProps<{ product: ProductSummary; eager?: boolean }>();
const { t } = useI18n();
const localePath = useLocalePath();
const { money, qty } = useFormat();
const me = useMe();
const price = computed(() => {
  const breaks = props.product.priceBreaks;
  if (!breaks) return props.product.priceVisibility === 'login' ? t(me.value ? 'product.priceAfterApproval' : 'product.signInForPrice') : t('product.onRequest');
  const low = breaks.map((b) => b.unitPrice).reduce((a, b) => (compareMoney(a, b) < 0 ? a : b));
  const text = money(low, props.product.currency);
  return breaks.length > 1 ? t('product.from', { price: text }) : text;
});
</script>

<template>
  <article class="card relative flex flex-col overflow-hidden transition hover:border-slate-400">
    <MediaImage :image="product.image" sizes="(min-width: 1024px) 280px, 50vw" :eager="eager" class="aspect-square w-full object-cover" />
    <div class="flex flex-1 flex-col p-4">
      <h3 class="font-semibold leading-snug">
        <NuxtLink :to="localePath(`/products/${product.slug}`)" class="after:absolute after:inset-0">{{ product.name }}</NuxtLink>
      </h3>
      <p class="mt-1 text-xs text-slate-500">{{ product.sku }}</p>
      <p class="mt-auto pt-3 text-sm font-medium">{{ price }}</p>
      <p class="text-xs text-slate-500">{{ t('product.moq') }} {{ qty(product.moq) }} {{ product.unit }}</p>
    </div>
  </article>
</template>

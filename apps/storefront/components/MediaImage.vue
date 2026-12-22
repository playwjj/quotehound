<script setup lang="ts">
import type { MediaRef } from '@quotehound/shared';
defineProps<{ image: MediaRef | null; sizes: string; eager?: boolean }>();
</script>

<template>
  <img
    v-if="image" :src="image.url" :srcset="image.srcset" :sizes="sizes" :width="image.width ?? undefined" :height="image.height ?? undefined" :alt="image.alt"
    :loading="eager ? 'eager' : 'lazy'" :fetchpriority="eager ? 'high' : undefined" decoding="async"
  />
  <span v-else class="block bg-slate-100" aria-hidden="true" />
</template>

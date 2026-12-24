<script setup lang="ts">
import type { Funnel } from '@quotehound/shared';
import { computed } from 'vue';
import { tr } from '../i18n';
import BarList from './BarList.vue';
const props = defineProps<{ funnel: Funnel }>();
const items = computed(() => {
  const f = props.funnel;
  const step = (key: 'quoted' | 'accepted' | 'deposit' | 'paid', label: string, before: number) => {
    const days = f.days[key];
    return { key, label, value: f[key], note: [before ? tr('上一步的 {0}%', Math.round((f[key] / before) * 100)) : '', days === null ? '' : tr('平均 {0} 天', days)].filter(Boolean).join(' · ') };
  };
  return [
    { key: 'inquiries', label: tr('询价'), value: f.inquiries },
    step('quoted', tr('已报价'), f.inquiries), step('accepted', tr('已接受'), f.quoted), step('deposit', tr('已付定金'), f.accepted), step('paid', tr('已付清'), f.deposit),
  ];
});
</script>

<template><BarList :items="items" :max="funnel.inquiries" /></template>

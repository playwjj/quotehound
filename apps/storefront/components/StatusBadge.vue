<script setup lang="ts">
import type { OrderStage, PaymentStatus, QuoteStatus } from '@quotehound/shared';
defineProps<{ status: QuoteStatus | PaymentStatus | OrderStage }>();
const { t } = useI18n();
const tone: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-900', quoted: 'bg-sky-100 text-sky-900', accepted: 'bg-emerald-100 text-emerald-900', declined: 'bg-slate-200 text-slate-700',
  expired: 'bg-slate-200 text-slate-700', unpaid: 'bg-slate-200 text-slate-700', partial: 'bg-amber-100 text-amber-900', paid: 'bg-emerald-100 text-emerald-900',
  production: 'bg-amber-100 text-amber-900', shipped: 'bg-sky-100 text-sky-900', completed: 'bg-emerald-100 text-emerald-900',
};
</script>

<template>
  <span :class="['inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium', tone[status]]">{{ t(`status.${status}`) }}</span>
</template>

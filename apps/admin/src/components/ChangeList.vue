<script setup lang="ts">
import type { Change } from '@quotehound/shared';
import { FIELD } from '../labels';
defineProps<{ changes: Change[] }>();
const name = (c: Change) => [c.item, FIELD[c.field] ?? c.field].filter(Boolean).join(' · ');
</script>

<template>
  <div v-for="(c, i) in changes" :key="i" class="muted" style="overflow-wrap: anywhere">{{ name(c) }}：<template v-if="c.field === 'line'">{{ c.from ? `删除 ${c.from}` : `新增 ${c.to}` }}</template><template v-else>{{ c.from || '空' }} → {{ c.to || '空' }}</template></div>
</template>

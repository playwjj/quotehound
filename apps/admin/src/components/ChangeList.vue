<script setup lang="ts">
import type { Change } from '@quotehound/shared';
import { FIELD, LOST, STAGE } from '../labels';
import { colon, tr } from '../i18n';
defineProps<{ changes: Change[] }>();
const name = (c: Change) => [c.item, FIELD[c.field] ?? c.field].filter(Boolean).join(' · ');
const text = (c: Change, v: string) => (c.field === 'stage' && STAGE[v]?.[0]) || (c.field === 'lost_reason' && LOST[v]) || v || tr('空');
</script>

<template>
  <div v-for="(c, i) in changes" :key="i" class="muted" style="overflow-wrap: anywhere">{{ name(c) }}{{ colon }}<template v-if="c.field === 'line'">{{ c.from ? tr('删除 {0}', c.from) : tr('新增 {0}', c.to) }}</template><template v-else>{{ text(c, c.from) }} → {{ text(c, c.to) }}</template></div>
</template>

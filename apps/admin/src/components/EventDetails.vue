<script setup lang="ts">
import type { Change } from '@quotehound/shared';
import { LOST, STAGE } from '../labels';
import { tr } from '../i18n';
import ChangeList from './ChangeList.vue';
/** What an event of a quotation says besides its name. */
defineProps<{ data: Record<string, unknown> | null }>();
</script>

<template>
  <span class="muted">{{ [STAGE[String(data?.stage)]?.[0], LOST[String(data?.lostReason)], data?.number, data?.term, data?.amount ?? data?.total, data?.reason, data?.subject, data?.attachment].filter(Boolean).join(' · ') }}</span>
  <details v-if="data?.changes || data?.body"><summary class="muted" style="cursor: pointer">{{ data.body ? tr('查看内容') : tr('{0} 处改动', (data.changes as Change[]).length) }}</summary>
    <p v-if="data.body" class="pre muted" style="margin: 4px 0">{{ data.body }}</p><ChangeList v-else :changes="(data.changes as Change[])" />
  </details>
</template>

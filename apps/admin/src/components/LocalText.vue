<script setup lang="ts">
import type { LocalizedText } from '@quotehound/shared';
import { tr } from '../i18n';
/** One text in English and Chinese. */
const model = defineModel<LocalizedText>({ required: true });
defineProps<{ rows?: number }>();
const set = (locale: 'en' | 'zh', v: string) => (model.value = { ...model.value, [locale]: v });
</script>

<template>
  <div style="display: grid; gap: 6px; width: 100%">
    <el-input v-for="l in (['en', 'zh'] as const)" :key="l" :model-value="model[l] ?? ''" :type="rows ? 'textarea' : 'text'" :rows="rows" :placeholder="l === 'en' ? 'English' : tr('中文')" @update:model-value="set(l, $event)" />
  </div>
</template>

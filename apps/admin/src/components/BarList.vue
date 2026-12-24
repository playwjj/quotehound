<script setup lang="ts">
/** Horizontal bars of one kind. Every value is written next to its bar, so the list needs no axis, legend or tooltip. */
defineProps<{ items: Array<{ key: string; label: string; value: number; note?: string; muted?: boolean }>; max: number }>();
</script>

<template>
  <ul class="bars">
    <li v-for="x in items" :key="x.key">
      <span>{{ x.label }}</span>
      <span class="plot"><i :class="{ rest: x.muted }" :style="{ width: `${max ? (x.value / max) * 100 : 0}%` }" /></span>
      <b>{{ x.value }}</b>
      <span class="muted">{{ x.note }}</span>
    </li>
  </ul>
</template>

<style scoped>
.bars { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: max-content minmax(80px, 1fr) max-content max-content; gap: 10px 12px; align-items: center; }
li { display: contents; }
.plot { height: 16px; }
.plot i { display: block; height: 100%; min-width: 1px; background: #257de0; border-radius: 0 4px 4px 0; }
.plot i.rest { background: #a3b1c2; }
b { text-align: right; font-variant-numeric: tabular-nums; }
@media (max-width: 700px) { .bars { grid-template-columns: max-content minmax(60px, 1fr) max-content; } .bars .muted { grid-column: 1 / -1; margin-top: -8px; } }
</style>

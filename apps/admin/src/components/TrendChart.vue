<script setup lang="ts">
import type { Dashboard } from '@quotehound/shared';
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { tr } from '../i18n';
const props = defineProps<{ data: Dashboard['trend'] }>();
const H = 220, TOP = 12, BOTTOM = 24, LEFT = 36;
const box = ref<HTMLElement>();
const width = ref(800);
let observer: ResizeObserver | undefined;
onMounted(() => {
  observer = new ResizeObserver(([e]) => (width.value = Math.max(320, e!.contentRect.width)));
  observer.observe(box.value!);
});
onUnmounted(() => observer?.disconnect());

const max = computed(() => {
  const top = Math.max(1, ...props.data.map((d) => d.inquiries));
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => top / s <= 4) ?? Math.ceil(top / 4);
  return { step, top: Math.ceil(top / step) * step };
});
const ticks = computed(() => Array.from({ length: max.value.top / max.value.step + 1 }, (_, i) => i * max.value.step));
const y = (v: number) => TOP + (H - TOP - BOTTOM) * (1 - v / max.value.top);
const slot = computed(() => (width.value - LEFT) / Math.max(1, props.data.length));
const bar = computed(() => Math.min(24, Math.max(3, slot.value - 4)));
const x = (i: number) => LEFT + slot.value * i + (slot.value - bar.value) / 2;
/** Column with a rounded top, square at the base. */
const column = (i: number, from: number, to: number, rounded: boolean) => {
  const [l, w, b, t] = [x(i), bar.value, y(from), y(to)];
  const r = rounded ? Math.min(4, w / 2, b - t) : 0;
  return `M${l},${b}V${t + r}Q${l},${t} ${l + r},${t}H${l + w - r}Q${l + w},${t} ${l + w},${t + r}V${b}Z`;
};
const label = (d: Dashboard['trend'][number]) => (d.from === d.to ? d.from : tr('{0} 至 {1}', d.from, d.to));
const every = computed(() => Math.ceil(props.data.length / Math.max(1, Math.floor((width.value - LEFT) / 64))));
const monthly = computed(() => props.data.length > 1 && Date.parse(props.data.at(-1)!.to) - Date.parse(props.data[0]!.from) > 200 * 86_400_000);
const active = ref<number | null>(null);
const tip = computed(() => (active.value === null ? null : { d: props.data[active.value]!, left: x(active.value) > 180 ? x(active.value) - 178 : x(active.value) + bar.value + 8 }));
</script>

<template>
  <div>
    <div class="muted" style="display: flex; gap: 16px; margin-bottom: 4px"><span><i class="key" style="background: #1b64be" />{{ tr('已成交') }}</span><span><i class="key" style="background: #84b9f3" />{{ tr('其他询价') }}</span></div>
    <div ref="box" style="position: relative" @pointerleave="active = null">
      <svg :width="width" :height="H" role="img" :aria-label="tr('询价量趋势，数据见下方表格')" style="display: block">
        <g v-for="t in ticks" :key="t"><line :x1="LEFT" :x2="width" :y1="y(t)" :y2="y(t)" stroke="#e7e7e7" /><text :x="LEFT - 8" :y="y(t) + 4" text-anchor="end">{{ t }}</text></g>
        <g v-for="(d, i) in data" :key="d.from">
          <path v-if="d.accepted" :d="column(i, 0, d.accepted, d.accepted === d.inquiries)" fill="#1b64be" :opacity="active === null || active === i ? 1 : 0.6" />
          <path v-if="d.inquiries > d.accepted" :d="column(i, d.accepted, d.inquiries, true)" :transform="d.accepted ? 'translate(0,-2)' : undefined" fill="#84b9f3" :opacity="active === null || active === i ? 1 : 0.6" />
          <text v-if="i % every === 0" :x="x(i) + bar / 2" :y="H - 6" text-anchor="middle">{{ monthly ? d.from.slice(0, 7) : d.from.slice(5) }}</text>
          <rect :x="LEFT + slot * i" :y="0" :width="slot" :height="H - BOTTOM" fill="transparent" tabindex="0" :aria-label="tr('{0}：询价 {1}，成交 {2}', label(d), d.inquiries, d.accepted)" @pointerenter="active = i" @focus="active = i" @blur="active = null" />
        </g>
      </svg>
      <div v-if="tip" class="tip" :style="{ left: `${tip.left}px` }"><div class="muted">{{ label(tip.d) }}</div><b>{{ tip.d.inquiries }}</b> {{ tr('询价') }}<br /><b>{{ tip.d.accepted }}</b> {{ tr('已成交') }}</div>
    </div>
  </div>
</template>

<style scoped>
text { font-size: 12px; fill: #666; font-variant-numeric: tabular-nums; }
.key { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; }
rect:focus { outline: none; }
rect:focus-visible { stroke: #0f4c81; stroke-width: 1; }
.tip { position: absolute; top: 0; width: 170px; box-sizing: border-box; padding: 8px 12px; background: #fff; border: 1px solid #e2e8f0; border-radius: 6px; box-shadow: 0 2px 8px rgb(15 23 42 / 10%); font-size: 13px; pointer-events: none; }
</style>

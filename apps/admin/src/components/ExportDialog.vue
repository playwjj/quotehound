<script setup lang="ts">
import { computed, ref } from 'vue';
import { lang, tr } from '../i18n';
const props = defineProps<{ kinds: Array<{ value: 'quotes' | 'invoices' | 'payments'; label: string }> }>();
const open = defineModel<boolean>({ required: true });
const day = (d: Date) => d.toLocaleDateString('en-CA');
const now = new Date();
const month = (offset: number): [string, string] => [day(new Date(now.getFullYear(), now.getMonth() + offset, 1)), day(new Date(now.getFullYear(), now.getMonth() + offset + 1, 0))];
const kind = ref(props.kinds[0]!.value);
const range = ref<[string, string] | null>(month(-1));
const shortcuts = [
  { text: tr('上个月'), value: month(-1) },
  { text: tr('本月'), value: month(0) },
  { text: tr('今年'), value: [`${now.getFullYear()}-01-01`, `${now.getFullYear()}-12-31`] },
  { text: tr('去年'), value: [`${now.getFullYear() - 1}-01-01`, `${now.getFullYear() - 1}-12-31`] },
];
const url = computed(() => (range.value ? `/api/admin/exports/${kind.value}.csv?from=${range.value[0]}&to=${range.value[1]}&lang=${lang}` : undefined));
const HINT = { quotes: tr('按提交日期导出，每张报价单一行。'), invoices: tr('按开具日期导出，已作废的也包含在内。'), payments: tr('按收款日期导出，每笔收款一行。') };
</script>

<template>
  <el-dialog v-model="open" :title="tr('导出 CSV')" width="520px">
    <el-form label-position="top">
      <el-form-item v-if="kinds.length > 1" :label="tr('内容')"><el-radio-group v-model="kind"><el-radio-button v-for="k in kinds" :key="k.value" :value="k.value">{{ k.label }}</el-radio-button></el-radio-group></el-form-item>
      <el-form-item :label="tr('日期范围')"><el-date-picker v-model="range" type="daterange" value-format="YYYY-MM-DD" :shortcuts="shortcuts" :start-placeholder="tr('开始日期')" :end-placeholder="tr('结束日期')" /></el-form-item>
    </el-form>
    <p class="muted">{{ tr('{0}不同币种不会相加。可直接用 Excel 打开。', HINT[kind]) }}</p>
    <template #footer><el-button @click="open = false">{{ tr('关闭') }}</el-button><el-button type="primary" tag="a" :href="url" :disabled="!url">{{ tr('下载') }}</el-button></template>
  </el-dialog>
</template>

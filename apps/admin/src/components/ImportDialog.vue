<script setup lang="ts">
import type { ImportResult } from '@quotehound/shared';
import { computed, ref } from 'vue';
import { api, attempt } from '../api';
import { importError } from '../labels';
import ChangeList from './ChangeList.vue';
import { tr } from '../i18n';
const props = defineProps<{ title: string; path: string; exportUrl: string; columns: string; example: string; hints: string[] }>();
const emit = defineEmits<{ done: [] }>();
const open = defineModel<boolean>({ required: true });
const file = ref('');
const csv = ref('');
const busy = ref(false);
const result = ref<ImportResult | null>(null);
const input = ref<HTMLInputElement>();
const template = computed(() => `data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${props.columns}\r\n${props.example}\r\n`)}`);
const ready = computed(() => !!result.value && !result.value.errors.length && !result.value.applied && result.value.items.length > 0);
function reset() {
  file.value = '';
  csv.value = '';
  result.value = null;
}
/** Excel on Chinese Windows saves "CSV" as GB18030, everything else as UTF-8. */
function decode(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}
async function run(apply: boolean) {
  busy.value = true;
  const ok = await attempt(async () => (result.value = await api.post<ImportResult>(props.path, { csv: csv.value, apply })));
  busy.value = false;
  if (!ok) result.value = null;
  else if (result.value?.applied) emit('done');
}
async function pick(e: Event) {
  const el = e.target as HTMLInputElement;
  const chosen = el.files?.[0];
  el.value = ''; // the same file can be chosen again after a correction
  if (!chosen) return;
  reset();
  file.value = chosen.name;
  await attempt(async () => {
    if (/\.xlsx?$/i.test(chosen.name)) throw new Error(tr('这是 Excel 工作簿，请在 Excel 中另存为 CSV 文件后再上传'));
    csv.value = decode(await chosen.arrayBuffer());
    if (new Blob([JSON.stringify(csv.value)]).size > 1_900_000) throw new Error(tr('文件太大（上限约 1.9 MB），请拆成几个文件分别导入'));
    await run(false);
  });
}
</script>

<template>
  <el-dialog v-model="open" :title="title" width="820px" @closed="reset">
    <ul class="muted" style="margin-top: 0; padding-left: 18px"><li v-for="h in hints" :key="h">{{ h }}</li></ul>
    <div class="toolbar">
      <input ref="input" type="file" accept=".csv,text/csv" hidden :aria-label="tr('CSV 文件')" @change="pick" />
      <el-button type="primary" :plain="ready" :loading="busy" @click="input?.click()">{{ tr('选择 CSV 文件') }}</el-button>
      <el-button tag="a" :href="template" download="template.csv">{{ tr('下载模板') }}</el-button>
      <el-button tag="a" :href="exportUrl">{{ tr('导出现有数据') }}</el-button>
      <span class="muted">{{ file }}</span>
    </div>
    <template v-if="result">
      <el-alert v-if="result.applied" type="success" :closable="false" :title="tr('导入完成：新增 {0}，更新 {1}', result.created, result.updated)" />
      <template v-else-if="result.errors.length">
        <el-alert type="error" :closable="false" :title="tr('以下行有问题，修改文件后重新选择。现在还没有写入任何数据。')" />
        <el-table :data="result.errors" size="small" max-height="320" style="margin-top: 12px"><el-table-column prop="line" :label="tr('行')" width="70" /><el-table-column :label="tr('问题')"><template #default="{ row }">{{ importError(row.message) }}</template></el-table-column></el-table>
      </template>
      <template v-else>
        <el-alert v-if="!result.items.length" type="warning" :closable="false" :title="tr('文件里没有数据行')" />
        <el-alert v-else type="info" :closable="false" :title="tr('检查通过，尚未写入：将新增 {0}，更新 {1}', result.created, result.updated)" :description="result.newCategories.length ? tr('会新建分类：{0}', result.newCategories.join('、')) : undefined" />
        <el-table :data="result.items" size="small" max-height="360" style="margin-top: 12px">
          <el-table-column prop="line" :label="tr('行')" width="60" />
          <el-table-column :label="tr('商品@one')" width="240"><template #default="{ row }">{{ row.name }}<div class="muted">{{ row.sku }}{{ row.variants ? tr(' · {0} 个规格', row.variants) : '' }}</div></template></el-table-column>
          <el-table-column :label="tr('改动')"><template #default="{ row }"><el-tag v-if="row.isNew" size="small" type="success">{{ tr('新增') }}</el-tag><span v-else-if="!row.changes.length" class="muted">{{ tr('无变化') }}</span><ChangeList :changes="row.changes" /><div v-if="row.mirrored" class="muted">{{ tr('名称、描述、分类、属性和规格以 CatalogHound 为准，不会导入') }}</div></template></el-table-column>
        </el-table>
        <p v-if="result.created + result.updated > result.items.length" class="muted">{{ tr('只列出前 {0} 个。', result.items.length) }}</p>
      </template>
    </template>
    <template #footer><el-button @click="open = false">{{ result?.applied ? tr('关闭') : tr('取消') }}</el-button><el-button v-if="ready" type="primary" :loading="busy" @click="run(true)">{{ tr('确认导入') }}</el-button></template>
  </el-dialog>
</template>

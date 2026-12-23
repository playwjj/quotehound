<script setup lang="ts">
import type { MediaRef, Page } from '@quotehound/shared';
import { ref } from 'vue';
import { api, attempt } from '../api';
import { tr } from '../i18n';
/** Ordered images: upload, choose from the library, reorder, remove. */
const model = defineModel<MediaRef[]>({ required: true });
const props = defineProps<{ single?: boolean; disabled?: boolean }>();
const open = ref(false);
const library = ref<Page<MediaRef> | null>(null);
const uploading = ref(false);
const input = ref<HTMLInputElement>();

const add = (m: MediaRef) => {
  if (props.single) model.value = [m];
  else if (!model.value.some((x) => x.id === m.id)) model.value = [...model.value, m];
};
async function upload(e: Event) {
  const el = e.target as HTMLInputElement;
  uploading.value = true;
  for (const file of el.files ?? []) {
    const form = new FormData();
    form.append('file', file);
    await attempt(async () => add(await api.post<MediaRef>('/media', form)));
  }
  uploading.value = false;
  el.value = '';
}
const browse = (page = 1) => attempt(async () => {
  library.value = await api.get<Page<MediaRef>>('/media', { page, pageSize: 24 });
  open.value = true;
});
const pick = (m: MediaRef) => {
  add(m);
  if (props.single) open.value = false;
};
const move = (i: number, by: number) => {
  const next = [...model.value];
  next.splice(i + by, 0, ...next.splice(i, 1));
  model.value = next;
};
</script>

<template>
  <div>
    <div v-if="model.length" style="display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 8px">
      <figure v-for="(m, i) in model" :key="m.id" style="margin: 0; width: 96px">
        <img :src="m.url" :alt="m.alt" style="width: 96px; height: 96px; object-fit: cover; border: 1px solid #e2e8f0; border-radius: 4px" />
        <figcaption v-if="!disabled" style="display: flex; justify-content: space-between">
          <el-button link :disabled="i === 0" :aria-label="tr('前移')" @click="move(i, -1)">←</el-button>
          <el-button link type="danger" @click="model = model.filter((x) => x.id !== m.id)">{{ tr('移除') }}</el-button>
          <el-button link :disabled="i === model.length - 1" :aria-label="tr('后移')" @click="move(i, 1)">→</el-button>
        </figcaption>
      </figure>
    </div>
    <div v-if="!disabled" style="display: flex; align-items: center">
      <input ref="input" type="file" accept="image/*" hidden :multiple="!single" :aria-label="tr('上传图片')" @change="upload" />
      <el-button size="small" :loading="uploading" @click="input?.click()">{{ tr('上传图片') }}</el-button>
      <el-button size="small" @click="browse()">{{ tr('从图库选择') }}</el-button>
    </div>
    <el-dialog v-model="open" :title="tr('图库')" width="720px" append-to-body>
      <el-empty v-if="!library?.data.length" :description="tr('图库是空的，请先上传图片')" />
      <div style="display: flex; flex-wrap: wrap; gap: 10px">
        <button v-for="m in library?.data" :key="m.id" type="button" style="padding: 0; border: 2px solid transparent; background: none; cursor: pointer" :style="{ borderColor: model.some((x) => x.id === m.id) ? 'var(--el-color-primary)' : 'transparent' }" @click="pick(m)">
          <img :src="m.url" :alt="m.alt || tr('图片 {0}', m.id)" style="width: 100px; height: 100px; object-fit: cover; display: block" />
        </button>
      </div>
      <el-pagination v-if="library" class="pager" layout="prev, pager, next" :total="library.total" :page-size="24" :current-page="library.page" @current-change="browse" />
    </el-dialog>
  </div>
</template>

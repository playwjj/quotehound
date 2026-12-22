<script setup lang="ts">
import { ElMessageBox } from 'element-plus';
import { computed, reactive, ref } from 'vue';
import { api, attempt } from '../api';
import { tr } from '../i18n';
type Tr = { zh?: { name?: string | null } };
interface Category { id: number; name: string; slug: string; parentId: number | null; sortOrder: number; translations: Tr; external: boolean }
interface Attribute { id: number; code: string; name: string; translations: Tr; filterable: boolean; sortOrder: number }
const categories = ref<Category[]>([]);
const attributes = ref<Attribute[]>([]);
const load = () => attempt(async () => {
  [categories.value, attributes.value] = await Promise.all([api.get<Category[]>('/categories'), api.get<Attribute[]>('/attributes')]);
});
void load();
type Node = Category & { children: Node[] };
const tree = computed(() => {
  const build = (parent: number | null): Node[] => categories.value.filter((c) => c.parentId === parent).map((c) => ({ ...c, children: build(c.id) }));
  return build(null);
});
const cat = reactive({ open: false, id: 0, name: '', nameZh: '', slug: '', parentId: null as number | null, sortOrder: 0, external: false });
const openCat = (c?: Category) => Object.assign(cat, { open: true, id: c?.id ?? 0, name: c?.name ?? '', nameZh: c?.translations.zh?.name ?? '', slug: c?.slug ?? '', parentId: c?.parentId ?? null, sortOrder: c?.sortOrder ?? 0, external: c?.external ?? false });
const attr = reactive({ open: false, id: 0, code: '', name: '', nameZh: '', filterable: true, sortOrder: 0 });
const openAttr = (a?: Attribute) => Object.assign(attr, { open: true, id: a?.id ?? 0, code: a?.code ?? '', name: a?.name ?? '', nameZh: a?.translations.zh?.name ?? '', filterable: a?.filterable ?? true, sortOrder: a?.sortOrder ?? 0 });
async function save(kind: 'categories' | 'attributes', f: typeof cat | typeof attr) {
  const { nameZh, id, open: _open, ...rest } = f;
  const body = { ...rest, slug: 'slug' in f ? f.slug || undefined : undefined, translations: { zh: { name: nameZh } } };
  if (await attempt(() => (id ? api.put(`/${kind}/${id}`, body) : api.post(`/${kind}`, body)), tr('已保存'))) {
    f.open = false;
    await load();
  }
}
async function remove(kind: 'categories' | 'attributes', id: number, name: string) {
  const text = kind === 'categories' ? tr('商品和子分类会保留，但不再属于此分类。') : tr('所有商品上的这项参数都会删除。');
  if (!(await ElMessageBox.confirm(text, tr('删除"{0}"？', name), { type: 'warning', confirmButtonText: tr('删除') }).catch(() => false))) return;
  if (await attempt(() => api.del(`/${kind}/${id}`), tr('已删除'))) await load();
}
</script>

<template>
  <div class="page-head"><h1>{{ tr('分类与属性') }}</h1></div>
  <section class="panel">
    <div class="page-head"><h1 style="font-size: 16px">{{ tr('商品分类') }}</h1><el-button type="primary" @click="openCat()">{{ tr('新建分类') }}</el-button></div>
    <el-table :data="tree" row-key="id" default-expand-all :empty-text="tr('还没有分类')">
      <el-table-column :label="tr('名称')"><template #default="{ row }">{{ row.name }} <span class="muted">{{ row.translations.zh?.name }}</span> <el-tag v-if="row.external" size="small" type="info">CatalogHound</el-tag></template></el-table-column>
      <el-table-column prop="slug" :label="tr('网址别名')" /><el-table-column prop="sortOrder" :label="tr('排序')" width="80" />
      <el-table-column width="120"><template #default="{ row }"><el-button link type="primary" @click="openCat(row)">{{ tr('编辑') }}</el-button><el-button v-if="!row.external" link type="danger" @click="remove('categories', row.id, row.name)">{{ tr('删除') }}</el-button></template></el-table-column>
    </el-table>
  </section>
  <section class="panel">
    <div class="page-head"><h1 style="font-size: 16px">{{ tr('商品属性') }}</h1><el-button type="primary" @click="openAttr()">{{ tr('新建属性') }}</el-button></div>
    <el-table :data="attributes" :empty-text="tr('还没有属性，例如：材质、功率、认证')">
      <el-table-column :label="tr('名称')"><template #default="{ row }">{{ row.name }} <span class="muted">{{ row.translations.zh?.name }}</span></template></el-table-column>
      <el-table-column prop="code" :label="tr('代码')" /><el-table-column :label="tr('前台筛选')" width="100"><template #default="{ row }">{{ row.filterable ? tr('是') : tr('否') }}</template></el-table-column><el-table-column prop="sortOrder" :label="tr('排序')" width="80" />
      <el-table-column width="120"><template #default="{ row }"><el-button link type="primary" @click="openAttr(row)">{{ tr('编辑') }}</el-button><el-button link type="danger" @click="remove('attributes', row.id, row.name)">{{ tr('删除') }}</el-button></template></el-table-column>
    </el-table>
  </section>
  <el-dialog v-model="cat.open" :title="cat.id ? tr('编辑分类') : tr('新建分类')" width="460px">
    <el-alert v-if="cat.external" type="info" :closable="false" :title="tr('由 CatalogHound 同步：名称、上级和排序会在下次同步时覆盖。')" />
    <el-form label-position="top">
      <el-form-item :label="tr('名称（英文/默认）')" required><el-input v-model="cat.name" /></el-form-item><el-form-item :label="tr('名称（中文）')"><el-input v-model="cat.nameZh" /></el-form-item>
      <el-form-item :label="tr('上级分类')"><el-select v-model="cat.parentId" clearable :placeholder="tr('无')" @clear="cat.parentId = null"><el-option v-for="c in categories.filter((x) => x.id !== cat.id)" :key="c.id" :value="c.id" :label="c.name" /></el-select></el-form-item>
      <el-form-item :label="tr('网址别名')"><el-input v-model="cat.slug" :placeholder="tr('留空自动生成')" /></el-form-item><el-form-item :label="tr('排序')"><el-input-number v-model="cat.sortOrder" :precision="0" /></el-form-item>
    </el-form>
    <template #footer><el-button @click="cat.open = false">{{ tr('取消') }}</el-button><el-button type="primary" @click="save('categories', cat)">{{ tr('保存') }}</el-button></template>
  </el-dialog>
  <el-dialog v-model="attr.open" :title="attr.id ? tr('编辑属性') : tr('新建属性')" width="460px">
    <el-form label-position="top">
      <el-form-item :label="tr('名称（英文/默认）')" required><el-input v-model="attr.name" /></el-form-item><el-form-item :label="tr('名称（中文）')"><el-input v-model="attr.nameZh" /></el-form-item>
      <el-form-item :label="tr('代码（小写字母、数字，用于网址）')" required><el-input v-model="attr.code" placeholder="material" /></el-form-item>
      <el-form-item :label="tr('排序')"><el-input-number v-model="attr.sortOrder" :precision="0" /></el-form-item><el-checkbox v-model="attr.filterable">{{ tr('在前台作为筛选条件') }}</el-checkbox>
    </el-form>
    <template #footer><el-button @click="attr.open = false">{{ tr('取消') }}</el-button><el-button type="primary" @click="save('attributes', attr)">{{ tr('保存') }}</el-button></template>
  </el-dialog>
</template>

<script setup lang="ts">
import { pickText, type LocalizedText, type MediaRef } from '@quotehound/shared';
import { ElMessageBox } from 'element-plus';
import { reactive, ref } from 'vue';
import { api, attempt } from '../api';
import ImagePicker from '../components/ImagePicker.vue';
import LocalText from '../components/LocalText.vue';
import { time } from '../labels';
import { lang, tr } from '../i18n';
type Kind = 'pages' | 'posts';
interface Item { id: number; slug: string; title: LocalizedText; body: LocalizedText; status: 'draft' | 'published'; excerpt?: LocalizedText; seoDescription?: LocalizedText; cover?: MediaRef | null; publishedAt?: string | null; updatedAt?: string }
const tab = ref<Kind>('pages');
const items = reactive<Record<Kind, Item[]>>({ pages: [], posts: [] });
const load = () => attempt(async () => {
  [items.pages, items.posts] = await Promise.all([api.get<Item[]>('/pages'), api.get<Item[]>('/posts')]);
});
void load();
const form = reactive({ open: false, id: 0, slug: '', title: {} as LocalizedText, body: {} as LocalizedText, excerpt: {} as LocalizedText, seoDescription: {} as LocalizedText, status: 'draft', cover: [] as MediaRef[], publishedAt: '' });
const edit = (i?: Item) => Object.assign(form, {
  open: true, id: i?.id ?? 0, slug: i?.slug ?? '', title: i?.title ?? {}, body: i?.body ?? {}, excerpt: i?.excerpt ?? {}, seoDescription: i?.seoDescription ?? {},
  status: i?.status ?? 'draft', cover: i?.cover ? [i.cover] : [], publishedAt: i?.publishedAt ?? '',
});
async function save() {
  const body = { ...form, slug: form.slug || undefined, coverId: form.cover[0]?.id ?? null };
  if (await attempt(() => (form.id ? api.put(`/${tab.value}/${form.id}`, body) : api.post(`/${tab.value}`, body)), tr('已保存'))) {
    form.open = false;
    await load();
  }
}
async function remove() {
  if (!(await ElMessageBox.confirm(tr('删除后不可恢复。'), tr('确定删除？'), { type: 'warning', confirmButtonText: tr('删除') }).catch(() => false))) return;
  if (await attempt(() => api.del(`/${tab.value}/${form.id}`), tr('已删除'))) {
    form.open = false;
    await load();
  }
}
const KINDS = [['pages', tr('页面')], ['posts', tr('新闻')]] as const;
</script>

<template>
  <div class="page-head"><h1>{{ tr('页面与新闻') }}</h1><el-button type="primary" @click="edit()">{{ tab === 'pages' ? tr('新建页面') : tr('新建文章') }}</el-button></div>
  <el-tabs v-model="tab">
    <el-tab-pane v-for="[kind, label] in KINDS" :key="kind" :name="kind" :label="label">
      <p v-if="kind === 'pages'" class="muted">{{ tr('公司介绍、工厂实拍等。发布后在 设置 → 首页与导航 中把 /pages/别名 加入导航。') }}</p>
      <el-table :data="items[kind]" style="cursor: pointer" :empty-text="tr('还没有内容')" @row-click="edit">
        <el-table-column :label="tr('标题')"><template #default="{ row }">{{ pickText(row.title, lang) }}</template></el-table-column>
        <el-table-column :label="tr('网址')"><template #default="{ row }">/{{ kind === 'pages' ? 'pages' : 'blog' }}/{{ row.slug }}</template></el-table-column>
        <el-table-column :label="tr('状态')" width="100"><template #default="{ row }"><el-tag :type="row.status === 'published' ? 'success' : 'info'">{{ row.status === 'published' ? tr('已发布') : tr('草稿') }}</el-tag></template></el-table-column>
        <el-table-column :label="tr('时间')" width="180"><template #default="{ row }">{{ time(row.publishedAt ?? row.updatedAt) }}</template></el-table-column>
      </el-table>
    </el-tab-pane>
  </el-tabs>
  <el-drawer v-model="form.open" :title="form.id ? tr('编辑') : tr('新建')" size="min(760px, 95vw)">
    <el-form label-position="top">
      <el-form-item :label="tr('标题')" required><LocalText v-model="form.title" /></el-form-item>
      <el-form-item v-if="tab === 'posts'" :label="tr('封面')"><ImagePicker v-model="form.cover" single /></el-form-item>
      <el-form-item v-if="tab === 'posts'" :label="tr('摘要（留空取正文开头）')"><LocalText v-model="form.excerpt" :rows="2" /></el-form-item>
      <el-form-item :label="tr('正文（支持 Markdown，图片：![说明](图片地址)）')"><LocalText v-model="form.body" :rows="12" /></el-form-item>
      <el-form-item v-if="tab === 'pages'" :label="tr('SEO 描述')"><LocalText v-model="form.seoDescription" /></el-form-item>
      <div class="grid2">
        <el-form-item :label="tr('网址别名')"><el-input v-model="form.slug" :placeholder="tr('留空自动生成')" /></el-form-item>
        <el-form-item v-if="tab === 'posts'" :label="tr('发布时间（留空为立即）')"><el-date-picker v-model="form.publishedAt" type="datetime" style="width: 100%" /></el-form-item>
        <el-form-item :label="tr('状态')"><el-radio-group v-model="form.status"><el-radio value="draft">{{ tr('草稿') }}</el-radio><el-radio value="published">{{ tr('发布') }}</el-radio></el-radio-group></el-form-item>
      </div>
    </el-form>
    <template #footer><el-button v-if="form.id" @click="remove">{{ tr('删除') }}</el-button><el-button type="primary" @click="save">{{ tr('保存') }}</el-button></template>
  </el-drawer>
</template>

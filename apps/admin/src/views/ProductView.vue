<script setup lang="ts">
import type { MediaRef, SiteSettings } from '@quotehound/shared';
import { ElMessageBox } from 'element-plus';
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, attempt } from '../api';
import ImagePicker from '../components/ImagePicker.vue';
import { PRICE_VISIBILITY, PRODUCT, trim } from '../labels';
const route = useRoute();
const router = useRouter();
const id = route.params.id as string;
const isNew = id === 'new';
const ready = ref(false);
const busy = ref(false);
const external = ref(false);
const currency = ref('');
const images = ref<MediaRef[]>([]);
const categories = ref<Array<{ id: number; name: string; parentId: number | null }>>([]);
const attributes = ref<Array<{ id: number; name: string }>>([]);
const form = reactive({
  name: '', slug: '', sku: '' as string | null, description: '' as string | null, categoryId: null as number | null, moq: 1, unit: 'pcs', basePrice: '', priceVisibility: 'inquiry', visibility: 'public', status: 'draft',
  hsCode: '', originCountry: '', netWeightKg: '', grossWeightKg: '', sortOrder: 0, seoTitle: '', seoDescription: '',
  zh: { name: '', description: '', seoTitle: '', seoDescription: '' },
  attributes: [] as Array<{ attributeId: number | null; value: string; valueZh: string | null }>,
  variants: [] as Array<{ id: number | null; name: string; nameZh: string | null; sku: string | null; basePrice: string }>,
});
const tree = computed(() => {
  const out: Array<{ id: number; label: string }> = [];
  const walk = (parent: number | null, depth: number) => categories.value.filter((c) => c.parentId === parent).forEach((c) => { out.push({ id: c.id, label: `${'　'.repeat(depth)}${c.name}` }); walk(c.id, depth + 1); });
  walk(null, 0);
  return out;
});
void attempt(async () => {
  const [c, a, s] = await Promise.all([api.get<typeof categories.value>('/categories'), api.get<typeof attributes.value>('/attributes'), api.get<{ settings: SiteSettings }>('/settings')]);
  categories.value = c;
  attributes.value = a;
  currency.value = s.settings.currency;
  if (!isNew) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = await api.get<any>(`/products/${id}`);
    external.value = p.external;
    images.value = p.images;
    for (const k of Object.keys(form) as Array<keyof typeof form>) if (k in p) (form as Record<string, unknown>)[k] = p[k] ?? '';
    Object.assign(form, {
      categoryId: p.categoryId, basePrice: trim(p.basePrice), netWeightKg: trim(p.netWeightKg), grossWeightKg: trim(p.grossWeightKg), zh: { ...form.zh, ...p.translations.zh },
      variants: p.variants.map((v: { basePrice: string }) => ({ ...v, basePrice: trim(v.basePrice) })),
    });
  }
  ready.value = true;
});
async function save() {
  busy.value = true;
  const { zh, ...rest } = form;
  const body = {
    ...rest, slug: form.slug || undefined, translations: { zh }, imageIds: images.value.map((i) => i.id),
    attributes: form.attributes.filter((a) => a.attributeId && a.value), variants: form.variants.filter((v) => v.name),
  };
  await attempt(async () => {
    if (isNew) await router.replace(`/products/${(await api.post<{ id: number }>('/products', body)).id}`);
    else await api.put(`/products/${id}`, body);
  }, '已保存');
  busy.value = false;
}
async function remove() {
  if (!(await ElMessageBox.confirm('删除后不可恢复，已有的报价单和发票不受影响。', `删除"${form.name}"？`, { type: 'warning' }).catch(() => false))) return;
  if (await attempt(() => api.del(`/products/${id}`), '已删除')) await router.push('/products');
}
</script>

<template>
  <div v-if="ready">
    <div class="page-head">
      <h1>{{ isNew ? '新建商品' : form.name }}</h1>
      <el-button v-if="!isNew && !external" @click="remove">删除</el-button>
      <el-button type="primary" :loading="busy" @click="save">保存</el-button>
    </div>
    <el-alert v-if="external" type="info" :closable="false" title="此商品由 CatalogHound 同步：名称、描述、图片、属性和规格请在 CatalogHound 修改。" style="margin-bottom: 16px" />
    <el-form label-position="top">
      <section class="panel">
        <h2>销售设置</h2>
        <div class="grid2">
          <el-form-item label="状态"><el-select v-model="form.status"><el-option v-for="([label], s) in PRODUCT" :key="s" :value="s" :label="label" /></el-select></el-form-item>
          <el-form-item label="谁能看到商品"><el-select v-model="form.visibility"><el-option value="public" label="所有人" /><el-option value="login" label="仅登录客户" /></el-select></el-form-item>
          <el-form-item label="谁能看到价格"><el-select v-model="form.priceVisibility"><el-option v-for="(label, v) in PRICE_VISIBILITY" :key="v" :value="v" :label="label" /></el-select></el-form-item>
          <el-form-item :label="`基准价（${currency}）`"><el-input v-model="form.basePrice" inputmode="decimal" placeholder="可不填" /></el-form-item>
          <el-form-item label="起订量 MOQ"><el-input-number v-model="form.moq" :min="1" :precision="0" style="width: 100%" /></el-form-item>
          <el-form-item label="单位"><el-input v-model="form.unit" /></el-form-item>
        </div>
        <p class="muted" style="margin: 0">阶梯价和等级价在<router-link to="/price-lists">价目表</router-link>中设置。</p>
      </section>
      <fieldset :disabled="external" style="border: 0; padding: 0; margin: 0">
        <section class="panel">
          <h2>商品信息</h2>
          <div class="grid2">
            <el-form-item label="名称（英文/默认）" required><el-input v-model="form.name" :disabled="external" /></el-form-item>
            <el-form-item label="名称（中文）"><el-input v-model="form.zh.name" :disabled="external" /></el-form-item>
            <el-form-item label="SKU"><el-input v-model="form.sku" :disabled="external" /></el-form-item>
            <el-form-item label="分类"><el-select v-model="form.categoryId" clearable :disabled="external"><el-option v-for="c in tree" :key="c.id" :value="c.id" :label="c.label" /></el-select></el-form-item>
          </div>
          <div class="grid2">
            <el-form-item label="描述（英文/默认，支持 Markdown）"><el-input v-model="form.description" type="textarea" :rows="8" :disabled="external" /></el-form-item>
            <el-form-item label="描述（中文）"><el-input v-model="form.zh.description" type="textarea" :rows="8" :disabled="external" /></el-form-item>
          </div>
          <el-form-item label="图片（第一张为主图）"><ImagePicker v-model="images" :disabled="external" /></el-form-item>
        </section>
        <section class="panel">
          <h2>规格参数</h2>
          <div v-for="(a, i) in form.attributes" :key="i" class="toolbar">
            <el-select v-model="a.attributeId" placeholder="属性" style="width: 180px" :disabled="external"><el-option v-for="x in attributes" :key="x.id" :value="x.id" :label="x.name" /></el-select>
            <el-input v-model="a.value" placeholder="值（英文/默认）" style="width: 220px" :disabled="external" /><el-input v-model="a.valueZh" placeholder="值（中文）" style="width: 220px" :disabled="external" />
            <el-button v-if="!external" link type="danger" @click="form.attributes.splice(i, 1)">删除</el-button>
          </div>
          <el-button v-if="!external" size="small" @click="form.attributes.push({ attributeId: null, value: '', valueZh: '' })">添加参数</el-button>
          <span class="muted" style="margin-left: 12px">属性在<router-link to="/taxonomy">分类与属性</router-link>中管理</span>
        </section>
        <section class="panel">
          <h2>可选规格 <span class="muted">颜色、尺寸等；设置后客户询价时必须选择</span></h2>
          <div v-for="(v, i) in form.variants" :key="i" class="toolbar">
            <el-input v-model="v.name" placeholder="名称（英文/默认）" style="width: 180px" :disabled="external" /><el-input v-model="v.nameZh" placeholder="名称（中文）" style="width: 180px" :disabled="external" />
            <el-input v-model="v.sku" placeholder="SKU" style="width: 160px" :disabled="external" /><el-input v-model="v.basePrice" placeholder="基准价（同商品）" style="width: 150px" :disabled="external" />
            <el-button v-if="!external" link type="danger" @click="form.variants.splice(i, 1)">删除</el-button>
          </div>
          <el-button v-if="!external" size="small" @click="form.variants.push({ id: null, name: '', nameZh: '', sku: '', basePrice: '' })">添加规格</el-button>
        </section>
      </fieldset>
      <section class="panel">
        <h2>报关信息 <span class="muted">开商业发票时自动带出</span></h2>
        <div class="grid2">
          <el-form-item label="HS 编码"><el-input v-model="form.hsCode" /></el-form-item><el-form-item label="原产地"><el-input v-model="form.originCountry" /></el-form-item>
          <el-form-item label="单件净重 kg"><el-input v-model="form.netWeightKg" inputmode="decimal" /></el-form-item><el-form-item label="单件毛重 kg"><el-input v-model="form.grossWeightKg" inputmode="decimal" /></el-form-item>
        </div>
      </section>
      <section class="panel">
        <h2>搜索引擎与排序</h2>
        <div class="grid2">
          <el-form-item label="网址别名"><el-input v-model="form.slug" placeholder="留空自动生成" /></el-form-item>
          <el-form-item label="排序（小的在前）"><el-input-number v-model="form.sortOrder" :precision="0" style="width: 100%" /></el-form-item>
          <el-form-item label="SEO 标题（英文/默认）"><el-input v-model="form.seoTitle" :disabled="external" /></el-form-item><el-form-item label="SEO 标题（中文）"><el-input v-model="form.zh.seoTitle" :disabled="external" /></el-form-item>
          <el-form-item label="SEO 描述（英文/默认）"><el-input v-model="form.seoDescription" type="textarea" :disabled="external" /></el-form-item><el-form-item label="SEO 描述（中文）"><el-input v-model="form.zh.seoDescription" type="textarea" :disabled="external" /></el-form-item>
        </div>
      </section>
    </el-form>
  </div>
</template>

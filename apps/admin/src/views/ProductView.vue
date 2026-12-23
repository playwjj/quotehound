<script setup lang="ts">
import type { MediaRef, SiteSettings } from '@quotehound/shared';
import { ElMessage, ElMessageBox } from 'element-plus';
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, attempt, can } from '../api';
import ImagePicker from '../components/ImagePicker.vue';
import { PRICE_VISIBILITY, PRODUCT, trim } from '../labels';
import { tr } from '../i18n';
const route = useRoute();
const router = useRouter();
const id = route.params.id as string;
const isNew = id === 'new';
const ready = ref(false);
const busy = ref(false);
const external = ref(false);
const currency = ref('');
const images = ref<MediaRef[]>([]);
const ai = ref(false);
const translating = ref(false);
const categories = ref<Array<{ id: number; name: string; parentId: number | null }>>([]);
const attributes = ref<Array<{ id: number; name: string }>>([]);
const form = reactive({
  name: '', slug: '', sku: '' as string | null, description: '' as string | null, categoryId: null as number | null, moq: 1, unit: 'pcs', basePrice: '', priceVisibility: 'inquiry', visibility: 'public', status: 'draft', sampleAvailable: false, samplePrice: '',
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
  const [c, a, s] = await Promise.all([api.get<typeof categories.value>('/categories'), api.get<typeof attributes.value>('/attributes'), api.get<{ settings: SiteSettings; ai: boolean }>('/settings')]);
  categories.value = c;
  attributes.value = a;
  currency.value = s.settings.currency;
  ai.value = s.ai;
  if (!isNew) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = await api.get<any>(`/products/${id}`);
    external.value = p.external;
    images.value = p.images;
    for (const k of Object.keys(form) as Array<keyof typeof form>) if (k in p) (form as Record<string, unknown>)[k] = p[k] ?? '';
    Object.assign(form, {
      categoryId: p.categoryId, basePrice: trim(p.basePrice), samplePrice: trim(p.samplePrice), netWeightKg: trim(p.netWeightKg), grossWeightKg: trim(p.grossWeightKg), zh: { ...form.zh, ...p.translations.zh },
      variants: p.variants.map((v: { basePrice: string }) => ({ ...v, basePrice: trim(v.basePrice) })),
    });
  }
  ready.value = true;
});
/** Fills only the empty fields of the target language, so nothing you wrote is replaced. */
async function translate(target: 'zh' | 'en') {
  const zh = target === 'zh';
  type Row = Record<string, unknown>;
  const pairs: Array<[string, Row, string, Row, string]> = [
    ...(['name', 'description', 'seoTitle', 'seoDescription'] as const).map((k): [string, Row, string, Row, string] => [k, form, k, form.zh, k]),
    ...form.attributes.map((a, i): [string, Row, string, Row, string] => [`attribute ${i}`, a, 'value', a, 'valueZh']),
    ...form.variants.map((v, i): [string, Row, string, Row, string] => [`option ${i}`, v, 'name', v, 'nameZh']),
  ];
  const open = pairs.map(([key, en, ek, cn, ck]) => ({ key, from: String((zh ? en[ek] : cn[ck]) ?? ''), row: zh ? cn : en, field: zh ? ck : ek })).filter((x) => x.from && !x.row[x.field]);
  if (!open.length) return void ElMessage.info(tr('{0}没有需要填写的空字段', zh ? tr('中文') : tr('英文')));
  translating.value = true;
  await attempt(async () => {
    const r = await api.post<Record<string, string>>('/ai/translate', { target, texts: Object.fromEntries(open.map((x) => [x.key, x.from])) });
    for (const x of open) if (r[x.key]) x.row[x.field] = r[x.key];
  }, tr('已填入译文，请核对后保存'));
  translating.value = false;
}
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
  }, tr('已保存'));
  busy.value = false;
}
async function remove() {
  if (!(await ElMessageBox.confirm(tr('删除后不可恢复，已有的报价单和发票不受影响。'), tr('删除"{0}"？', form.name), { type: 'warning', confirmButtonText: tr('删除') }).catch(() => false))) return;
  if (await attempt(() => api.del(`/products/${id}`), tr('已删除'))) await router.push('/products');
}
</script>

<template>
  <div v-if="ready">
    <div class="page-head">
      <h1>{{ isNew ? tr('新建商品') : form.name }}</h1>
      <template v-if="ai && !external && can()"><el-button :loading="translating" @click="translate('zh')">{{ tr('AI 译成中文') }}</el-button><el-button :loading="translating" @click="translate('en')">{{ tr('AI 译成英文') }}</el-button></template>
      <el-button v-if="!isNew && !external && can()" @click="remove">{{ tr('删除') }}</el-button>
      <el-button v-if="can()" type="primary" :loading="busy" @click="save">{{ tr('保存') }}</el-button>
    </div>
    <el-alert v-if="external" type="info" :closable="false" :title="tr('此商品由 CatalogHound 同步：名称、描述、图片、属性和规格请在 CatalogHound 修改。')" style="margin-bottom: 16px" />
    <el-form label-position="top">
      <section class="panel">
        <h2>{{ tr('销售设置') }}</h2>
        <div class="grid2">
          <el-form-item :label="tr('状态')"><el-select v-model="form.status"><el-option v-for="([label], s) in PRODUCT" :key="s" :value="s" :label="label" /></el-select></el-form-item>
          <el-form-item :label="tr('谁能看到商品')"><el-select v-model="form.visibility"><el-option value="public" :label="tr('所有人')" /><el-option value="login" :label="tr('仅登录客户')" /></el-select></el-form-item>
          <el-form-item :label="tr('谁能看到价格')"><el-select v-model="form.priceVisibility"><el-option v-for="(label, v) in PRICE_VISIBILITY" :key="v" :value="v" :label="label" /></el-select></el-form-item>
          <el-form-item :label="tr('基准价（{0}）', currency)"><el-input v-model="form.basePrice" inputmode="decimal" :placeholder="tr('可不填')" /></el-form-item>
          <el-form-item :label="tr('起订量 MOQ')"><el-input-number v-model="form.moq" :min="1" :precision="0" style="width: 100%" /></el-form-item>
          <el-form-item :label="tr('单位')"><el-input v-model="form.unit" /></el-form-item>
          <el-form-item :label="tr('样品')"><el-checkbox v-model="form.sampleAvailable">{{ tr('提供样品') }}</el-checkbox></el-form-item>
          <el-form-item v-if="form.sampleAvailable" :label="tr('样品单价（{0}，0 为免费）', currency)"><el-input v-model="form.samplePrice" inputmode="decimal" :placeholder="tr('留空为待报价')" /></el-form-item>
        </div>
        <p class="muted" style="margin: 0">{{ tr('阶梯价和等级价在') }}<router-link to="/price-lists">{{ tr('价目表') }}</router-link>{{ tr('中设置。') }}</p>
      </section>
      <fieldset :disabled="external" style="border: 0; padding: 0; margin: 0">
        <section class="panel">
          <h2>{{ tr('商品信息') }}</h2>
          <div class="grid2">
            <el-form-item :label="tr('名称（英文/默认）')" required><el-input v-model="form.name" :disabled="external" /></el-form-item>
            <el-form-item :label="tr('名称（中文）')"><el-input v-model="form.zh.name" :disabled="external" /></el-form-item>
            <el-form-item label="SKU"><el-input v-model="form.sku" :disabled="external" /></el-form-item>
            <el-form-item :label="tr('分类')"><el-select v-model="form.categoryId" clearable :disabled="external"><el-option v-for="c in tree" :key="c.id" :value="c.id" :label="c.label" /></el-select></el-form-item>
          </div>
          <div class="grid2 wide">
            <el-form-item :label="tr('描述（英文/默认，支持 Markdown）')"><el-input v-model="form.description" type="textarea" :rows="8" :disabled="external" /></el-form-item>
            <el-form-item :label="tr('描述（中文）')"><el-input v-model="form.zh.description" type="textarea" :rows="8" :disabled="external" /></el-form-item>
          </div>
          <el-form-item :label="tr('图片（第一张为主图）')"><ImagePicker v-model="images" :disabled="external" /></el-form-item>
        </section>
        <section class="panel">
          <h2>{{ tr('规格参数') }} <span class="muted">{{ tr('客户可见的固定参数，不需要客户选择') }}</span></h2>
          <div v-for="(a, i) in form.attributes" :key="i" class="toolbar">
            <el-select v-model="a.attributeId" :placeholder="tr('属性')" style="width: 180px" :disabled="external"><el-option v-for="x in attributes" :key="x.id" :value="x.id" :label="x.name" /></el-select>
            <el-input v-model="a.value" :placeholder="tr('值（英文/默认）')" style="width: 220px" :disabled="external" /><el-input v-model="a.valueZh" :placeholder="tr('值（中文）')" style="width: 220px" :disabled="external" />
            <el-button v-if="!external" link type="danger" @click="form.attributes.splice(i, 1)">{{ tr('删除') }}</el-button>
          </div>
          <el-button v-if="!external" size="small" @click="form.attributes.push({ attributeId: null, value: '', valueZh: '' })">{{ tr('添加参数') }}</el-button>
          <span class="muted" style="margin-left: 12px">{{ tr('属性在') }}<router-link to="/taxonomy">{{ tr('分类与属性') }}</router-link>{{ tr('中管理') }}</span>
        </section>
        <section class="panel">
          <h2>{{ tr('可选规格') }} <span class="muted">{{ tr('颜色、尺寸等；设置后客户询价时必须选择') }}</span></h2>
          <div v-for="(v, i) in form.variants" :key="i" class="toolbar">
            <el-input v-model="v.name" :placeholder="tr('名称（英文/默认）')" style="width: 180px" :disabled="external" /><el-input v-model="v.nameZh" :placeholder="tr('名称（中文）')" style="width: 180px" :disabled="external" />
            <el-input v-model="v.sku" placeholder="SKU" style="width: 160px" :disabled="external" /><el-input v-model="v.basePrice" :placeholder="tr('基准价（同商品）')" style="width: 150px" :disabled="external" />
            <el-button v-if="!external" link type="danger" @click="form.variants.splice(i, 1)">{{ tr('删除') }}</el-button>
          </div>
          <el-button v-if="!external" size="small" @click="form.variants.push({ id: null, name: '', nameZh: '', sku: '', basePrice: '' })">{{ tr('添加规格') }}</el-button>
        </section>
      </fieldset>
      <section class="panel">
        <h2>{{ tr('报关信息') }} <span class="muted">{{ tr('开商业发票时自动带出') }}</span></h2>
        <div class="grid2">
          <el-form-item :label="tr('HS 编码')"><el-input v-model="form.hsCode" /></el-form-item><el-form-item :label="tr('原产地')"><el-input v-model="form.originCountry" /></el-form-item>
          <el-form-item :label="tr('单件净重 kg')"><el-input v-model="form.netWeightKg" inputmode="decimal" /></el-form-item><el-form-item :label="tr('单件毛重 kg')"><el-input v-model="form.grossWeightKg" inputmode="decimal" /></el-form-item>
        </div>
      </section>
      <section class="panel">
        <h2>{{ tr('搜索引擎与排序') }}</h2>
        <div class="grid2">
          <el-form-item :label="tr('网址别名')"><el-input v-model="form.slug" :placeholder="tr('留空自动生成')" /></el-form-item>
          <el-form-item :label="tr('排序（小的在前）')"><el-input-number v-model="form.sortOrder" :precision="0" style="width: 100%" /></el-form-item>
          <el-form-item :label="tr('SEO 标题（英文/默认）')"><el-input v-model="form.seoTitle" :disabled="external" /></el-form-item><el-form-item :label="tr('SEO 标题（中文）')"><el-input v-model="form.zh.seoTitle" :disabled="external" /></el-form-item>
          <el-form-item :label="tr('SEO 描述（英文/默认）')"><el-input v-model="form.seoDescription" type="textarea" :disabled="external" /></el-form-item><el-form-item :label="tr('SEO 描述（中文）')"><el-input v-model="form.zh.seoDescription" type="textarea" :disabled="external" /></el-form-item>
        </div>
      </section>
    </el-form>
  </div>
</template>

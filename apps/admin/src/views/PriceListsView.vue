<script setup lang="ts">
import { applyDiscountPct, formatAmount, isMoney, type SiteSettings } from '@quotehound/shared';
import { ElMessageBox } from 'element-plus';
import { computed, reactive, ref } from 'vue';
import { api, attempt } from '../api';
import ImportDialog from '../components/ImportDialog.vue';
import ProductSelect, { type ProductHit } from '../components/ProductSelect.vue';
import { currencies, trim } from '../labels';
import { colon, tr } from '../i18n';
interface PriceList { id: number; name: string; tier: string; currency: string; taxInclusive: boolean; discountPct: string | null; rowCount: number }
interface Entry { productId: number; variantId: number | null; name: string; variantName: string | null; sku: string | null; basePrice: string | null; tiers: Array<{ minQty: number; unitPrice: string | null; discountPct: string | null }> }
const importing = ref(false);
const site = ref<SiteSettings | null>(null);
const lists = ref<PriceList[]>([]);
const current = ref<PriceList | null>(null);
const entries = ref<Entry[]>([]);
const load = () => attempt(async () => {
  lists.value = await api.get('/price-lists');
  const open = lists.value.find((l) => l.id === current.value?.id) ?? lists.value[0] ?? null;
  await show(open);
});
const rowClass = ({ row }: { row: PriceList }) => (row.id === current.value?.id ? 'current-row' : '');
async function show(l: PriceList | null) {
  current.value = l;
  entries.value = l ? await api.get<Entry[]>(`/price-lists/${l.id}/entries`) : [];
}
void attempt(async () => (site.value = (await api.get<{ settings: SiteSettings }>('/settings')).settings));
void load();

const form = reactive({ open: false, id: 0, name: '', tier: 'standard', currency: 'USD', taxInclusive: false, discountPct: '' });
const openList = (l?: PriceList) => Object.assign(form, { open: true, id: l?.id ?? 0, name: l?.name ?? '', tier: l?.tier ?? 'standard', currency: l?.currency ?? site.value?.currency ?? 'USD', taxInclusive: l?.taxInclusive ?? false, discountPct: trim(l?.discountPct) });
async function saveList() {
  if (await attempt(() => (form.id ? api.put(`/price-lists/${form.id}`, form) : api.post('/price-lists', form)), tr('已保存'))) {
    form.open = false;
    await load();
  }
}
async function removeList(l: PriceList) {
  if (!(await ElMessageBox.confirm(tr('包括其中 {0} 条价格。已发出的报价单不受影响。', l.rowCount), tr('删除价目表"{0}"？', l.name), { type: 'warning', confirmButtonText: tr('删除') }).catch(() => false))) return;
  if (await attempt(() => api.del(`/price-lists/${l.id}`), tr('已删除'))) await load();
}

const edit = reactive({
  open: false, productId: 0, variantId: null as number | null, name: '', basePrice: null as string | null, variants: [] as Array<{ id: number; name: string; basePrice: string | null }>,
  tiers: [] as Array<{ minQty: number; mode: 'price' | 'pct'; value: string }>,
});
const canPct = computed(() => current.value?.currency === site.value?.currency);
function openEntry(e: Entry) {
  Object.assign(edit, {
    open: true, productId: e.productId, variantId: e.variantId, name: [e.name, e.variantName].filter(Boolean).join(' / '), basePrice: e.basePrice, variants: [],
    tiers: e.tiers.map((t) => ({ minQty: t.minQty, mode: t.unitPrice !== null ? 'price' : 'pct', value: trim(t.unitPrice ?? t.discountPct) })),
  });
}
const addProduct = (p: ProductHit) => attempt(async () => {
  const existing = entries.value.find((e) => e.productId === p.id && !e.variantId);
  openEntry(existing ?? { productId: p.id, variantId: null, name: p.name, variantName: null, sku: p.sku, basePrice: p.basePrice, tiers: [{ minQty: 1, unitPrice: '', discountPct: null }] });
  edit.variants = (await api.get<{ variants: typeof edit.variants }>(`/products/${p.id}`)).variants;
});
const preview = (t: { mode: string; value: string }) => {
  const base = edit.variants.find((v) => v.id === edit.variantId)?.basePrice ?? edit.basePrice;
  return t.mode === 'pct' && base && isMoney(t.value) ? `= ${formatAmount(applyDiscountPct(base, t.value), current.value!.currency)}` : '';
};
async function saveEntry(tiers = edit.tiers) {
  const body = { productId: edit.productId, variantId: edit.variantId, tiers: tiers.map((t) => ({ minQty: t.minQty, unitPrice: t.mode === 'price' ? t.value : null, discountPct: t.mode === 'pct' ? t.value : null })) };
  if (await attempt(() => api.put(`/price-lists/${current.value!.id}/entries`, body), tr('已保存'))) {
    edit.open = false;
    await load();
  }
}
</script>

<template>
  <div class="page-head"><h1>{{ tr('价目表') }}</h1><el-button type="primary" @click="openList()">{{ tr('新建价目表') }}</el-button></div>
  <p class="muted">{{ tr('取价顺序：客户等级的价目表 → standard（所有人）→ 商品基准价。等级价只对审核通过的客户生效。') }}</p>
  <section class="panel">
    <el-table :data="lists" highlight-current-row :row-class-name="rowClass" style="cursor: pointer" :empty-text="tr('还没有价目表，前台显示商品基准价')" @row-click="(r: PriceList) => attempt(() => show(r))">
      <el-table-column prop="name" :label="tr('名称')" /><el-table-column prop="tier" :label="tr('客户等级')" /><el-table-column prop="currency" :label="tr('币种')" width="100" />
      <el-table-column :label="tr('口径')" width="125"><template #default="{ row }">{{ row.taxInclusive ? tr('含税') : tr('不含税') }}</template></el-table-column>
      <el-table-column :label="tr('整表折扣')" width="130"><template #default="{ row }">{{ row.discountPct ? `${trim(row.discountPct)}%` : '—' }}</template></el-table-column>
      <el-table-column width="120"><template #default="{ row }"><el-button link type="primary" @click.stop="openList(row)">{{ tr('编辑') }}</el-button><el-button link type="danger" @click.stop="removeList(row)">{{ tr('删除') }}</el-button></template></el-table-column>
    </el-table>
  </section>
  <section v-if="current" class="panel">
    <div class="page-head"><h1 style="font-size: 16px">{{ tr('{0}：单品价格', current.name) }}</h1><span style="display: flex; gap: 8px"><el-button @click="importing = true">{{ tr('导入 / 导出 CSV') }}</el-button><ProductSelect @pick="addProduct" /></span></div>
    <el-table :data="entries" :empty-text="tr('没有单独定价的商品，搜索商品即可添加')">
      <el-table-column :label="tr('商品@one')"><template #default="{ row }">{{ row.name }}<template v-if="row.variantName"> / {{ row.variantName }}</template><div class="muted">{{ row.sku }}</div></template></el-table-column>
      <el-table-column :label="tr('阶梯价')"><template #default="{ row }"><div v-for="t in row.tiers" :key="t.minQty" class="muted">≥ {{ t.minQty }}{{ colon }}{{ t.unitPrice ? formatAmount(t.unitPrice, current!.currency) : tr('基准价减 {0}%', trim(t.discountPct)) }}</div></template></el-table-column>
      <el-table-column width="80"><template #default="{ row }"><el-button link type="primary" @click="openEntry(row)">{{ tr('编辑') }}</el-button></template></el-table-column>
    </el-table>
  </section>

  <ImportDialog
    v-if="current" v-model="importing" :title="tr('导入价格：{0}（{1}）', current.name, current.currency)" :path="`/price-lists/${current.id}/import`" :export-url="`/api/admin/price-lists/${current.id}/prices.csv`"
    :columns="tr('SKU,规格,起始数量,单价,折扣')" example="BOLT-M8,,500,0.11,&#13;&#10;BOLT-M8,,5000,0.09,"
    :hints="[tr('每行一档阶梯价，单价和折扣（基准价减百分之几）二选一。'), tr('文件中出现的商品，阶梯价会整体替换为文件内容；没有出现的商品保持不变。'), tr('规格留空表示适用于所有规格，也可以直接在 SKU 列填规格的 SKU。'), tr('选择文件后先显示检查结果，确认后才写入；任何一行有错都不会导入。')]"
    @done="load"
  />
  <el-dialog v-model="form.open" :title="form.id ? tr('编辑价目表') : tr('新建价目表')" width="460px">
    <el-form label-position="top">
      <el-form-item :label="tr('名称')" required><el-input v-model="form.name" /></el-form-item>
      <el-form-item :label="tr('客户等级')"><el-select v-model="form.tier"><el-option v-for="t in site?.tiers" :key="t" :value="t" :label="t === 'standard' ? tr('standard（所有人）') : t" /></el-select></el-form-item>
      <el-form-item :label="tr('币种')"><el-select v-model="form.currency"><el-option v-for="c in currencies" :key="c" :value="c" /></el-select></el-form-item>
      <el-form-item v-if="form.currency === site?.currency" :label="tr('整表折扣 %（未单独定价的商品按基准价打折，可不填）')"><el-input v-model="form.discountPct" inputmode="decimal" /></el-form-item>
      <el-checkbox v-model="form.taxInclusive">{{ tr('固定价为含税价') }}</el-checkbox>
    </el-form>
    <template #footer><el-button @click="form.open = false">{{ tr('取消') }}</el-button><el-button type="primary" @click="saveList">{{ tr('保存') }}</el-button></template>
  </el-dialog>
  <el-dialog v-model="edit.open" :title="edit.name" width="560px">
    <p class="muted">{{ tr('基准价：{0}', edit.basePrice ? formatAmount(edit.basePrice, site?.currency ?? 'USD') : tr('未设置')) }}</p>
    <el-form-item v-if="edit.variants.length" :label="tr('适用规格')"><el-select v-model="edit.variantId" clearable :placeholder="tr('全部规格')" style="width: 220px" @clear="edit.variantId = null"><el-option v-for="v in edit.variants" :key="v.id" :value="v.id" :label="v.name" /></el-select></el-form-item>
    <div v-for="(t, i) in edit.tiers" :key="i" class="toolbar" style="align-items: center">
      {{ tr('数量 ≥') }} <el-input-number v-model="t.minQty" :min="1" :precision="0" :controls="false" style="width: 90px" />
      <el-select v-model="t.mode" style="width: 110px"><el-option value="price" :label="tr('固定价')" /><el-option v-if="canPct" value="pct" :label="tr('折扣 %')" /></el-select>
      <el-input v-model="t.value" inputmode="decimal" style="width: 100px" /><span class="muted">{{ preview(t) }}</span>
      <el-button link type="danger" @click="edit.tiers.splice(i, 1)">{{ tr('删除') }}</el-button>
    </div>
    <el-button size="small" @click="edit.tiers.push({ minQty: (edit.tiers.at(-1)?.minQty ?? 0) * 10 || 1, mode: 'price', value: '' })">{{ tr('添加一档') }}</el-button>
    <template #footer><el-button @click="saveEntry([])">{{ tr('移除此商品的定价') }}</el-button><el-button type="primary" @click="saveEntry()">{{ tr('保存') }}</el-button></template>
  </el-dialog>
</template>

<script setup lang="ts">
import type { MediaRef, Page, SiteSettings } from '@quotehound/shared';
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, attempt, can } from '../api';
import ImportDialog from '../components/ImportDialog.vue';
import { PRICE_VISIBILITY, PRODUCT, trim } from '../labels';
interface Row { id: number; name: string; sku: string | null; moq: number; unit: string; basePrice: string | null; status: string; visibility: string; priceVisibility: string; category: string | null; image: MediaRef | null; external: boolean }
const router = useRouter();
const query = reactive({ page: 1, pageSize: 20, q: '', status: '' });
const list = ref<Page<Row> | null>(null);
const loading = ref(false);
const importing = ref(false);
const selected = ref<Row[]>([]);
async function load(page = 1) {
  query.page = page;
  loading.value = true;
  await attempt(async () => (list.value = await api.get('/products', query)));
  loading.value = false;
}
void load();
const booklet = reactive({ open: false, lang: 'en', categoryId: '' as number | '', tier: '' });
const categories = ref<Array<{ id: number; name: string }>>([]);
const tiers = ref<string[]>([]);
const openBooklet = () => attempt(async () => {
  [categories.value, tiers.value] = await Promise.all([api.get<typeof categories.value>('/categories'), api.get<{ settings: SiteSettings }>('/settings').then((r) => r.settings.tiers)]);
  booklet.open = true;
});
const bookletUrl = computed(() => `/api/admin/catalog.pdf?${new URLSearchParams(Object.entries({ lang: booklet.lang, categoryId: String(booklet.categoryId ?? ''), tier: booklet.tier }).filter(([, v]) => v))}`);
async function bulk(command: string) {
  const [key, value] = command.split('=') as [string, string];
  if (await attempt(() => api.patch('/products', { ids: selected.value.map((r) => r.id), [key]: value }), '已更新')) await load(query.page);
}
</script>

<template>
  <div class="page-head"><h1>商品</h1><el-button @click="openBooklet">导出 PDF 目录</el-button><el-button v-if="can()" @click="importing = true">导入 / 导出 CSV</el-button><el-button v-if="can()" type="primary" @click="router.push('/products/new')">新建商品</el-button></div>
  <div class="toolbar">
    <el-radio-group v-model="query.status" @change="load()"><el-radio-button value="">全部</el-radio-button><el-radio-button v-for="([label], s) in PRODUCT" :key="s" :value="s">{{ label }}</el-radio-button></el-radio-group>
    <el-input v-model="query.q" placeholder="名称、SKU" clearable style="width: 220px" @change="load()" />
    <el-dropdown v-if="selected.length" @command="bulk">
      <el-button>批量设置（{{ selected.length }}）</el-button>
      <template #dropdown><el-dropdown-menu>
        <el-dropdown-item v-for="([label], s) in PRODUCT" :key="s" :command="`status=${s}`">状态：{{ label }}</el-dropdown-item>
        <el-dropdown-item v-for="(label, v) in PRICE_VISIBILITY" :key="v" :command="`priceVisibility=${v}`" :divided="v === 'public'">价格：{{ label }}</el-dropdown-item>
        <el-dropdown-item command="visibility=public" divided>商品：所有人可见</el-dropdown-item><el-dropdown-item command="visibility=login">商品：仅登录可见</el-dropdown-item>
      </el-dropdown-menu></template>
    </el-dropdown>
  </div>
  <el-table v-loading="loading" :data="list?.data" row-key="id" empty-text="没有商品" @selection-change="(r: Row[]) => (selected = r)">
    <el-table-column v-if="can()" type="selection" width="40" />
    <el-table-column width="64"><template #default="{ row }"><img v-if="row.image" :src="row.image.url" alt="" style="width: 44px; height: 44px; object-fit: cover; border-radius: 4px; display: block" /></template></el-table-column>
    <el-table-column label="名称" min-width="220"><template #default="{ row }"><router-link :to="`/products/${row.id}`">{{ row.name }}</router-link> <el-tag v-if="row.external" size="small" type="info">CatalogHound</el-tag><div class="muted">{{ [row.sku, row.category].filter(Boolean).join(' · ') }}</div></template></el-table-column>
    <el-table-column label="起订量" width="110" align="right"><template #default="{ row }">{{ row.moq }} {{ row.unit }}</template></el-table-column>
    <el-table-column label="基准价" width="110" align="right"><template #default="{ row }">{{ trim(row.basePrice) || '—' }}</template></el-table-column>
    <el-table-column label="价格可见" width="100"><template #default="{ row }">{{ PRICE_VISIBILITY[row.priceVisibility] }}</template></el-table-column>
    <el-table-column label="状态" width="150"><template #default="{ row }"><el-tag :type="PRODUCT[row.status]![1]">{{ PRODUCT[row.status]![0] }}</el-tag> <span v-if="row.visibility === 'login'" class="muted">仅登录</span></template></el-table-column>
  </el-table>
  <el-pagination v-if="list" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />
  <ImportDialog
    v-model="importing" title="导入商品" path="/products/import" export-url="/api/admin/products.csv"
    columns="SKU,名称,中文名称,分类,描述,起订量,单位,基准价,价格可见,状态,规格,规格SKU,规格价格"
    example="BOLT-M8,Hex Bolt,六角螺栓,Fasteners,Zinc plated steel,500,pcs,0.12,公开价,草稿,M8 x 40,BOLT-M8-40,0.12&#13;&#10;BOLT-M8,,,,,,,,,,M8 x 60,BOLT-M8-60,0.15"
    :hints="['按 SKU 识别商品：已有的更新，没有的新建。新商品默认为草稿、价格显示“询价”。', '空白单元格表示不修改，不会清空原内容。', '一个商品有多个规格时，每个规格一行，SKU 相同。属性用“属性:名称”作为列名。图片请在商品页上传。', '选择文件后先显示检查结果，确认后才写入；任何一行有错都不会导入。']"
    @done="load(query.page)"
  />
  <el-dialog v-model="booklet.open" title="导出 PDF 目录" width="460px">
    <p class="muted">包含已发布且所有人可见的商品，"仅登录可见"的商品不会出现。</p>
    <el-form label-position="top">
      <el-form-item label="语言"><el-radio-group v-model="booklet.lang"><el-radio value="en">English</el-radio><el-radio value="zh">中文</el-radio></el-radio-group></el-form-item>
      <el-form-item label="分类"><el-select v-model="booklet.categoryId" clearable placeholder="全部"><el-option v-for="c in categories" :key="c.id" :value="c.id" :label="c.name" /></el-select></el-form-item>
      <el-form-item label="价格（设为询价的商品始终显示询价）"><el-select v-model="booklet.tier" :empty-values="[null, undefined]"><el-option value="" label="不显示价格" /><el-option v-for="t in tiers" :key="t" :value="t" :label="t === 'standard' ? 'standard（所有人）' : `${t} 等级价`" /></el-select></el-form-item>
    </el-form>
    <template #footer><el-button @click="booklet.open = false">取消</el-button><el-button tag="a" type="primary" :href="bookletUrl" target="_blank" @click="booklet.open = false">生成 PDF</el-button></template>
  </el-dialog>
</template>

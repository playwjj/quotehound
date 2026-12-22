<script setup lang="ts">
import type { ImapState, InboundEmail, Page } from '@quotehound/shared';
import { ElMessage } from 'element-plus';
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, attempt } from '../api';
import { INBOUND, time } from '../labels';
import { tr } from '../i18n';
const router = useRouter();
const query = reactive({ page: 1, pageSize: 20, q: '', status: 'new' });
const list = ref<(Page<InboundEmail> & { waiting: number; imap: ImapState | null }) | null>(null);
const loading = ref(false);
const busy = ref(false);
const open = ref<InboundEmail | null>(null);
const paste = reactive({ open: false, from: '', fromName: '', subject: '', body: '' });
async function load(page = 1) {
  query.page = page;
  loading.value = true;
  await attempt(async () => (list.value = await api.get('/inbound', query)));
  loading.value = false;
}
void load();
const work = async (fn: () => Promise<unknown>) => {
  busy.value = true;
  await attempt(fn);
  busy.value = false;
};
const check = () => work(async () => {
  const { imported } = await api.post<{ imported: number }>('/inbound/check').finally(() => load());
  ElMessage.success(imported ? tr('收到 {0} 封新邮件', imported) : tr('没有新邮件'));
});
const convert = (m: InboundEmail) => work(async () => router.push(`/quotes/${(await api.post<{ quoteId: number }>(`/inbound/${m.id}/convert`)).quoteId}`));
const ignore = (m: InboundEmail, ignored: boolean) => work(async () => {
  await api.put(`/inbound/${m.id}`, { ignored });
  open.value = null;
  await load(query.page);
});
const submit = () => work(async () => router.push(`/quotes/${(await api.post<{ id: number }>('/inbound', paste)).id}`));
</script>

<template>
  <div class="page-head"><h1>{{ tr('邮件询价') }}</h1><el-button v-if="list?.imap" :loading="busy" @click="check">{{ tr('立即收信') }}</el-button><el-button type="primary" @click="paste.open = true">{{ tr('粘贴邮件') }}</el-button></div>
  <el-alert v-if="list && !list.imap" type="info" :closable="false" style="margin-bottom: 12px" :title="tr('尚未连接邮箱，可以先粘贴邮件内容生成询价单。')" :description="tr('要自动收信，请在服务器环境变量中设置 IMAP_URL，然后重启。')" />
  <el-alert v-if="list?.imap?.error" type="error" :closable="false" style="margin-bottom: 12px" :title="tr('上次收信失败（{0}）：{1}', time(list.imap.checkedAt), list.imap.error)" />
  <div class="toolbar">
    <el-radio-group v-model="query.status" @change="load()"><el-radio-button value="">{{ tr('全部') }}</el-radio-button><el-radio-button v-for="([label], s) in INBOUND" :key="s" :value="s">{{ label }}{{ s === 'new' ? ` ${list?.waiting ?? 0}` : '' }}</el-radio-button></el-radio-group>
    <el-input v-model="query.q" :placeholder="tr('发件人、主题')" clearable style="width: 220px" @change="load()" />
  </div>
  <el-table v-loading="loading" :data="list?.data" style="cursor: pointer" :empty-text="tr('没有邮件')" @row-click="(r: InboundEmail) => (open = r)">
    <el-table-column :label="tr('发件人')" width="230"><template #default="{ row }">{{ row.fromName || row.from }}<div v-if="row.fromName" class="muted">{{ row.from }}</div></template></el-table-column>
    <el-table-column :label="tr('主题')"><template #default="{ row }">{{ row.subject || tr('（无主题）') }}<div class="muted clip">{{ row.body.slice(0, 160) }}</div></template></el-table-column>
    <el-table-column :label="tr('状态')" width="170"><template #default="{ row }"><el-tag :type="INBOUND[row.status]![1]">{{ INBOUND[row.status]![0] }}</el-tag> <router-link v-if="row.quoteId" :to="`/quotes/${row.quoteId}`" @click.stop>{{ row.quoteNumber }}</router-link><div v-if="row.error" class="muted">{{ row.error === 'not_inquiry' ? tr('AI 判断不是询价') : tr('自动识别失败') }}</div></template></el-table-column>
    <el-table-column :label="tr('时间')" width="170"><template #default="{ row }">{{ time(row.receivedAt) }}</template></el-table-column>
  </el-table>
  <el-pagination v-if="list" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />

  <el-drawer :model-value="!!open" :title="open?.subject || tr('（无主题）')" size="560px" @close="open = null">
    <template v-if="open">
      <p>{{ open.fromName }} &lt;{{ open.from }}&gt;<br /><span class="muted">{{ time(open.receivedAt) }}</span></p>
      <p v-if="open.attachments.length" class="muted">{{ tr('附件（请到邮箱查看）：{0}', open.attachments.join('、')) }}</p>
      <el-alert v-if="open.error && open.error !== 'not_inquiry'" type="warning" :closable="false" :title="tr('自动识别失败：{0}', open.error)" />
      <p class="pre" style="overflow-wrap: anywhere">{{ open.body }}</p>
    </template>
    <template #footer>
      <router-link v-if="open?.quoteId" :to="`/quotes/${open.quoteId}`">{{ tr('查看 {0}', open.quoteNumber) }}</router-link>
      <template v-else-if="open"><el-button :loading="busy" @click="ignore(open, open.status !== 'ignored')">{{ open.status === 'ignored' ? tr('恢复') : tr('忽略') }}</el-button><el-button type="primary" :loading="busy" @click="convert(open)">{{ tr('生成询价单') }}</el-button></template>
    </template>
  </el-drawer>

  <el-dialog v-model="paste.open" :title="tr('粘贴邮件，生成询价单')" width="600px">
    <el-form label-position="top">
      <div class="grid2"><el-form-item :label="tr('客户邮箱')" required><el-input v-model="paste.from" /></el-form-item><el-form-item :label="tr('客户姓名')"><el-input v-model="paste.fromName" /></el-form-item></div>
      <el-form-item :label="tr('主题')"><el-input v-model="paste.subject" /></el-form-item>
      <el-form-item :label="tr('正文')" required><el-input v-model="paste.body" type="textarea" :rows="10" /></el-form-item>
    </el-form>
    <template #footer><el-button @click="paste.open = false">{{ tr('取消') }}</el-button><el-button type="primary" :loading="busy" :disabled="!paste.from || !paste.body" @click="submit">{{ tr('生成询价单') }}</el-button></template>
  </el-dialog>
</template>

<style scoped>
.clip { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>

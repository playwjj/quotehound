<script setup lang="ts">
import type { CustomerOverview, Page, TimelineEntry } from '@quotehound/shared';
import { ElMessageBox } from 'element-plus';
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, attempt, can } from '../api';
import CustomerEdit from '../components/CustomerEdit.vue';
import EventDetails from '../components/EventDetails.vue';
import SalesFunnel from '../components/SalesFunnel.vue';
import { ACTIVITY, ACTOR, ago, APPROVAL, EVENT, LOST, MAIL, time } from '../labels';
import { colon, tr } from '../i18n';
const route = useRoute();
const email = computed(() => String(route.query.email ?? ''));
const customer = ref<CustomerOverview | null>(null);
const list = ref<Page<TimelineEntry> | null>(null);
const query = reactive({ page: 1, pageSize: 30, filter: '' });
const loading = ref(false);
const editing = ref(false);
const note = ref('');
const saving = ref(false);
const name = computed(() => customer.value?.account?.companyName || customer.value?.companyName || email.value);
const of = (k: 'contactName' | 'country' | 'phone') => customer.value?.account?.[k] || customer.value?.[k] || '—';

async function load(page = 1) {
  query.page = page;
  loading.value = true;
  await attempt(async () => (list.value = await api.get('/customers/timeline', { ...query, email: email.value })));
  loading.value = false;
}
const refresh = () => Promise.all([attempt(async () => (customer.value = await api.get('/customers/overview', { email: email.value }))), load()]);
watch(email, (v) => {
  if (!v || route.path !== '/customers/view') return;
  customer.value = list.value = null;
  note.value = '';
  void refresh();
}, { immediate: true });

async function addNote() {
  saving.value = true;
  if (await attempt(() => api.post('/customers/notes', { email: email.value, note: note.value }), tr('已保存'))) {
    note.value = '';
    await load();
  }
  saving.value = false;
}
async function removeNote(e: TimelineEntry) {
  if (!(await ElMessageBox.confirm(tr('删除这条跟进记录？'), { confirmButtonText: tr('删除'), cancelButtonText: tr('取消'), type: 'warning' }).catch(() => false))) return;
  if (await attempt(() => api.del(`/customers/notes/${e.id}`), tr('已删除'))) await load(query.page);
}
const title = (e: TimelineEntry) => (e.source === 'quote' ? EVENT[e.type] : ACTIVITY[e.type]) ?? e.type;
const DOT: Record<string, 'primary' | 'success' | 'warning' | 'danger' | 'info'> = { accepted: 'success', payment_recorded: 'success', note: 'warning', countered: 'warning', declined: 'danger', overdue_reminder: 'danger', submitted: 'primary', quoted: 'primary' };
</script>

<template>
  <template v-if="customer">
    <div class="page-head">
      <h1>{{ name }}</h1>
      <router-link :to="{ path: '/quotes', query: { q: email } }">{{ tr('查看询价单') }}</router-link>
      <el-button v-if="customer.account && can('sales')" :type="customer.account.approvalStatus === 'pending' ? 'primary' : undefined" @click="editing = true">{{ customer.account.approvalStatus === 'pending' ? tr('审核客户') : tr('编辑客户') }}</el-button>
    </div>
    <CustomerEdit v-if="customer.account && can('sales')" v-model="editing" :customer="customer.account" @saved="refresh" />

    <section class="panel">
      <el-descriptions :column="3" size="small">
        <el-descriptions-item :label="tr('邮箱')"><a :href="`mailto:${customer.email}`">{{ customer.email }}</a> <el-tag v-if="customer.account && !customer.account.emailVerified" size="small" type="warning">{{ tr('邮箱未验证') }}</el-tag></el-descriptions-item>
        <el-descriptions-item :label="tr('联系人')">{{ of('contactName') }}</el-descriptions-item>
        <el-descriptions-item :label="tr('电话')">{{ of('phone') }}</el-descriptions-item>
        <el-descriptions-item :label="tr('国家/地区')">{{ of('country') }}</el-descriptions-item>
        <el-descriptions-item :label="tr('客户等级')"><template v-if="customer.account">{{ customer.account.tier }} <el-tag size="small" :type="APPROVAL[customer.account.approvalStatus]![1]">{{ APPROVAL[customer.account.approvalStatus]![0] }}</el-tag> <el-tag v-if="customer.account.taxExempt" size="small">{{ tr('免税') }}</el-tag></template><template v-else>{{ tr('游客') }}</template></el-descriptions-item>
        <el-descriptions-item :label="tr('询价单')">{{ tr('共 {0} 张，进行中 {1}，已接受 {2}', customer.inquiries, customer.open, customer.accepted) }}</el-descriptions-item>
        <el-descriptions-item :label="tr('最近询价')">{{ customer.lastInquiryAt ? ago(customer.lastInquiryAt) : '—' }}</el-descriptions-item>
        <el-descriptions-item :label="tr('最近打开报价')"><template v-if="customer.lastView"><span :title="time(customer.lastView.at)">{{ ago(customer.lastView.at) }}</span> · <router-link :to="`/quotes/${customer.lastView.quoteId}`">{{ customer.lastView.number }}</router-link></template><template v-else>—</template></el-descriptions-item>
      </el-descriptions>
      <p v-if="customer.account?.applicationNote" class="pre" style="margin: 8px 0 0"><span class="muted">{{ tr('申请说明：{0}', '') }}</span>{{ customer.account.applicationNote }}</p>
      <p v-if="customer.account?.merchantNote" class="pre" style="margin: 8px 0 0"><span class="muted">{{ tr('内部备注：') }}</span>{{ customer.account.merchantNote }}</p>
      <p v-if="customer.unlinked && customer.account && !customer.account.emailVerified" class="muted" style="margin: 8px 0 0">{{ tr('其中 {0} 张是未登录时提交的，客户在账号里还看不到；邮箱验证后会自动归入账号。', customer.unlinked) }}</p>
    </section>

    <section v-if="customer.funnel.inquiries" class="panel">
      <h2>{{ tr('转化漏斗') }} <span class="muted">{{ tr('全部大货询价') }}</span></h2>
      <SalesFunnel :funnel="customer.funnel" />
      <p v-if="customer.daysToPay !== null || customer.lost.reasons.length" class="muted" style="margin: 12px 0 0">{{ [customer.daysToPay === null ? '' : tr('从接受报价到付清平均 {0} 天', customer.daysToPay), customer.lost.reasons.length ? `${tr('流失原因')}${colon}${customer.lost.reasons.map((r) => `${LOST[r.reason]} ${r.count}`).join(' · ')}` : ''].filter(Boolean).join(' · ') }}</p>
    </section>

    <section class="panel">
      <h2>{{ tr('客户动态') }}</h2>
      <form v-if="can('sales', 'finance')" style="margin-bottom: 16px" @submit.prevent="addNote">
        <el-input v-model="note" type="textarea" :rows="2" maxlength="5000" :placeholder="tr('记录电话、会面或聊天内容，客户看不到')" :aria-label="tr('跟进记录')" />
        <el-button native-type="submit" :disabled="!note.trim()" :loading="saving" style="margin-top: 8px">{{ tr('添加跟进记录') }}</el-button>
      </form>
      <div class="toolbar">
        <el-radio-group v-model="query.filter" @change="load()"><el-radio-button value="">{{ tr('全部') }}</el-radio-button><el-radio-button value="quotes">{{ tr('单据') }}</el-radio-button><el-radio-button value="mail">{{ tr('邮件') }}</el-radio-button><el-radio-button value="notes">{{ tr('跟进记录') }}</el-radio-button></el-radio-group>
      </div>
      <el-timeline v-loading="loading" style="padding: 4px 0 0">
        <el-timeline-item v-for="e in list?.data" :key="`${e.source}${e.id}`" :type="DOT[e.type]" :timestamp="time(e.at)" placement="top">
          <div style="overflow-wrap: anywhere">
            <template v-if="e.source === 'mail'">{{ tr('系统发出邮件') }} <el-tag size="small" :type="MAIL[String(e.data?.status)]?.[1]">{{ MAIL[String(e.data?.status)]?.[0] }}</el-tag></template>
            <template v-else>{{ e.admin ?? ACTOR[e.actor] }} {{ title(e) }}</template>
            <router-link v-if="e.quote" :to="`/quotes/${e.quote.id}`" style="margin-left: 6px">{{ e.quote.number }}</router-link>
            <router-link v-if="e.source === 'inbound' && can('sales')" to="/inbound" style="margin-left: 6px">{{ tr('去处理') }}</router-link>
            <el-button v-if="e.deletable" link size="small" style="margin-left: 6px" @click="removeNote(e)">{{ tr('删除') }}</el-button>
          </div>
          <p v-if="e.note" class="pre" style="margin: 4px 0 0; overflow-wrap: anywhere">{{ e.note }}</p>
          <span v-if="e.type === 'approval'" class="muted">{{ APPROVAL[String(e.data?.to)]?.[0] }}</span>
          <span v-else-if="e.type === 'tier'" class="muted">{{ e.data?.from }} → {{ e.data?.to }}</span>
          <span v-else-if="e.type === 'inquiries_linked'" class="muted">{{ tr('{0} 张', e.data?.count) }}</span>
          <EventDetails v-else :data="e.data" />
        </el-timeline-item>
      </el-timeline>
      <p v-if="list && !list.data.length" class="muted">{{ tr('还没有记录') }}</p>
      <el-pagination v-if="list && list.total > query.pageSize" class="pager" layout="total, prev, pager, next" :total="list.total" :page-size="query.pageSize" :current-page="query.page" @current-change="load" />
    </section>
  </template>
</template>

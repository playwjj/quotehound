<script setup lang="ts">
import type { ChatCheck, MediaRef, PublicSite, SiteSettings } from '@quotehound/shared';
import { ElMessageBox } from 'element-plus';
import { onUnmounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { api, attempt, session } from '../api';
import AuditLog from '../components/AuditLog.vue';
import ImagePicker from '../components/ImagePicker.vue';
import LocalText from '../components/LocalText.vue';
import { currencies, MAIL, ROLE, time } from '../labels';
import { tr } from '../i18n';
const tab = ref(String(useRoute().query.tab ?? 'site'));
const s = ref<SiteSettings | null>(null);
const mailProvider = ref<string | null>(null);
const features = ref({ ai: false, imap: false, chatIdentity: false, chatQuotes: false });
const busy = ref(false);
/** Images shown by the pickers, matched to the ids stored in settings. */
const logo = ref<MediaRef[]>([]);
const bannerImages = ref<MediaRef[][]>([]);
const certificateImages = ref<MediaRef[][]>([]);
const zones = Intl.supportedValuesOf('timeZone').concat('UTC');

void attempt(async () => {
  const r = await api.get<{ settings: SiteSettings; mailProvider: string | null; ai: boolean; imap: boolean; chatIdentity: boolean; chatQuotes: boolean }>('/settings');
  const site = (await (await fetch('/api/site')).json()) as PublicSite;
  logo.value = site.logo ? [site.logo] : [];
  bannerImages.value = site.banners.map((b) => (b.image ? [b.image] : []));
  const byId = new Map(site.certificates.map((c) => [c.image.id, c.image]));
  certificateImages.value = r.settings.certificates.map((c) => (byId.has(c.mediaId) ? [byId.get(c.mediaId)!] : []));
  mailProvider.value = r.mailProvider;
  features.value = r;
  s.value = r.settings;
});
async function save() {
  busy.value = true;
  await attempt(async () => {
    const v = s.value!;
    s.value = await api.put<SiteSettings>('/settings', {
      ...v, logoMediaId: logo.value[0]?.id ?? null,
      banners: v.banners.map((b, i) => ({ ...b, mediaId: bannerImages.value[i]?.[0]?.id ?? null })),
      certificates: v.certificates.flatMap((c, i) => (certificateImages.value[i]?.[0] ? [{ ...c, mediaId: certificateImages.value[i]![0]!.id }] : [])),
    });
    certificateImages.value = certificateImages.value.filter((x) => x.length);
  }, tr('设置已保存'));
  busy.value = false;
}

const chat = ref<ChatCheck | null>(null);
const checkChat = () => {
  chat.value = null;
  const { chatUrl, chatChannel, chatField } = s.value!;
  return attempt(async () => (chat.value = await api.post<ChatCheck>('/chat/check', { chatUrl, chatChannel, chatField })));
};

// ---- mail, admins, CatalogHound
interface MailRow { id: number; recipient: string; subject: string; status: string; error: string | null; createdAt: string }
const emails = ref<MailRow[]>([]);
const admins = ref<Array<{ id: number; email: string; name: string; role: string; twoFactor: boolean }>>([]);
interface Sync { configured: boolean; running: boolean; finishedAt: string | null; error: string | null; result: { updated: number; unchanged: number; hidden: number; warnings: string[] } | null }
const sync = ref<Sync | null>(null);
const loadEmails = () => attempt(async () => (emails.value = await api.get('/emails')));
const loadAdmins = () => attempt(async () => (admins.value = await api.get('/admins')));
let timer: ReturnType<typeof setTimeout> | undefined;
const loadSync = () => attempt(async () => {
  sync.value = await api.get('/cataloghound');
  clearTimeout(timer);
  if (sync.value?.running) timer = setTimeout(loadSync, 2000);
});
onUnmounted(() => clearTimeout(timer));
void loadEmails();
void loadAdmins();
void loadSync();
const startSync = async () => {
  if (await attempt(() => api.post('/cataloghound/sync'))) await loadSync();
};
const newAdmin = reactive({ email: '', name: '', password: '', role: 'sales' });
const addAdmin = async () => {
  if (await attempt(() => api.post('/admins', newAdmin), tr('已添加'))) {
    Object.assign(newAdmin, { email: '', name: '', password: '', role: 'sales' });
    await loadAdmins();
  }
};
const setRole = (a: { id: number }, role: string) => attempt(() => api.put(`/admins/${a.id}`, { role }), tr('角色已修改，立即生效')).finally(loadAdmins);
const resetTwoFactor = async (a: { id: number; email: string }) => {
  if (!(await ElMessageBox.confirm(tr('请先当面或打电话确认是本人要求。关闭后，此账号只凭密码就能登录，直到本人重新开启。'), tr('关闭 {0} 的两步验证？', a.email), { type: 'warning', confirmButtonText: tr('关闭@off') }).catch(() => false))) return;
  if (await attempt(() => api.del(`/admins/${a.id}/two-factor`), tr('已关闭'))) await loadAdmins();
};
const removeAdmin = async (a: { id: number; email: string }) => {
  if (!(await ElMessageBox.confirm(tr('该账号会立即退出登录。'), tr('删除账号 {0}？', a.email), { type: 'warning', confirmButtonText: tr('删除') }).catch(() => false))) return;
  if (await attempt(() => api.del(`/admins/${a.id}`), tr('已删除'))) await loadAdmins();
};
</script>

<template>
  <div v-if="s">
    <div class="page-head"><h1>{{ tr('设置') }}</h1><el-button v-if="!['mail', 'admins', 'sync', 'audit'].includes(tab)" type="primary" :loading="busy" @click="save">{{ tr('保存') }}</el-button></div>
    <el-tabs v-model="tab">
      <el-tab-pane name="site" :label="tr('站点')">
        <el-form label-position="top" class="panel">
          <div class="grid2">
            <el-form-item :label="tr('站点名称')"><el-input v-model="s.siteName" /></el-form-item><el-form-item :label="tr('公司全称（打印在单据上）')"><el-input v-model="s.companyName" /></el-form-item>
            <el-form-item :label="tr('对外联系邮箱')"><el-input v-model="s.contactEmail" /></el-form-item><el-form-item :label="tr('联系电话')"><el-input v-model="s.contactPhone" /></el-form-item>
            <el-form-item :label="tr('WhatsApp（含国家区号，留空则不显示按钮）')"><el-input v-model="s.whatsapp" placeholder="+86 138 0000 0000" /></el-form-item>
            <el-form-item :label="tr('通知邮箱（接收新询价、收款提醒）')"><el-input v-model="s.notifyEmail" /></el-form-item><el-form-item :label="tr('公司地址')"><el-input v-model="s.companyAddress" type="textarea" /></el-form-item>
          </div>
          <div class="grid2">
            <el-form-item :label="tr('主题色')"><el-color-picker v-model="s.themeColor" /></el-form-item>
            <el-form-item :label="tr('启用语言')"><el-checkbox-group v-model="s.locales"><el-checkbox value="en">English</el-checkbox><el-checkbox value="zh">{{ tr('中文') }}</el-checkbox></el-checkbox-group></el-form-item>
            <el-form-item :label="tr('默认语言')"><el-select v-model="s.defaultLocale"><el-option value="en" label="English" /><el-option value="zh" :label="tr('中文')" /></el-select></el-form-item>
            <el-form-item :label="tr('时区（决定有效期和到期日）')"><el-select v-model="s.timezone" filterable><el-option v-for="z in zones" :key="z" :value="z" /></el-select></el-form-item>
          </div>
          <el-form-item :label="tr('Logo（同时用于 PDF）')"><ImagePicker v-model="logo" single /></el-form-item>
          <el-form-item :label="tr('一句话介绍')"><LocalText v-model="s.tagline" /></el-form-item><el-form-item :label="tr('首页 SEO 描述')"><LocalText v-model="s.seoDescription" /></el-form-item>
          <h2>{{ tr('数据保留') }} <span class="muted">{{ tr('0 为永久保留，否则至少 30 天；超过天数的记录会永久删除') }}</span></h2>
          <div class="grid2">
            <el-form-item :label="tr('已发邮件和已处理的邮件询价保留天数')"><el-input-number v-model="s.mailRetentionDays" :min="0" :max="3650" /></el-form-item>
            <el-form-item :label="tr('操作记录保留天数')"><el-input-number v-model="s.auditRetentionDays" :min="0" :max="3650" /></el-form-item>
          </div>
        </el-form>
      </el-tab-pane>
      <el-tab-pane name="home" :label="tr('首页与导航')">
        <section class="panel">
          <h2>{{ tr('导航') }} <span class="muted">{{ tr('"产品""新闻"和"资质证书"自动显示') }}</span></h2>
          <div v-for="(n, i) in s.nav" :key="i" class="toolbar"><el-input v-model="n.label.en" placeholder="English" style="width: 160px" /><el-input v-model="n.label.zh" :placeholder="tr('中文')" style="width: 160px" /><el-input v-model="n.url" :placeholder="tr('/pages/about 或 https://…')" style="width: 260px" /><el-button link type="danger" @click="s.nav.splice(i, 1)">{{ tr('删除') }}</el-button></div>
          <el-button size="small" @click="s.nav.push({ label: {}, url: '' })">{{ tr('添加导航') }}</el-button>
        </section>
        <section class="panel">
          <h2>{{ tr('首页横幅') }} <span class="muted">{{ tr('第一条为首屏主视觉') }}</span></h2>
          <div v-for="(b, i) in s.banners" :key="i" style="border-bottom: 1px solid #e2e8f0; margin-bottom: 12px; padding-bottom: 12px">
            <div class="grid2 wide"><el-form-item :label="tr('标题')" label-position="top"><LocalText v-model="b.title" /></el-form-item><el-form-item :label="tr('文字')" label-position="top"><LocalText v-model="b.text" /></el-form-item></div>
            <el-form-item :label="tr('链接')"><el-input v-model="b.url" placeholder="/products" style="width: 260px" /></el-form-item>
            <ImagePicker :model-value="bannerImages[i] ?? []" single @update:model-value="bannerImages[i] = $event" />
            <el-button link type="danger" @click="s.banners.splice(i, 1); bannerImages.splice(i, 1)">{{ tr('删除横幅') }}</el-button>
          </div>
          <el-button size="small" @click="s.banners.push({ mediaId: null, title: {}, text: {}, url: '' }); bannerImages.push([])">{{ tr('添加横幅') }}</el-button>
        </section>
        <section class="panel">
          <h2>{{ tr('资质证书') }}</h2>
          <div v-for="(c, i) in s.certificates" :key="i" class="toolbar"><div style="width: 260px"><LocalText v-model="c.title" /></div><ImagePicker :model-value="certificateImages[i] ?? []" single @update:model-value="certificateImages[i] = $event" /><el-button link type="danger" @click="s.certificates.splice(i, 1); certificateImages.splice(i, 1)">{{ tr('删除') }}</el-button></div>
          <el-button size="small" @click="s.certificates.push({ mediaId: 0, title: {} }); certificateImages.push([])">{{ tr('添加证书') }}</el-button>
        </section>
      </el-tab-pane>
      <el-tab-pane name="trade" :label="tr('价格与提醒')">
        <el-form label-position="top" class="panel">
          <div class="grid2">
            <el-form-item :label="tr('默认币种（商品基准价的币种，修改后不会换算已有价格）')"><el-select v-model="s.currency"><el-option v-for="c in currencies" :key="c" :value="c" /></el-select></el-form-item>
            <el-form-item :label="tr('基准价口径')"><el-radio-group v-model="s.pricesTaxInclusive"><el-radio :value="false">{{ tr('不含税') }}</el-radio><el-radio :value="true">{{ tr('含税') }}</el-radio></el-radio-group></el-form-item>
            <el-form-item :label="tr('登录可见的价格')"><el-checkbox v-model="s.loginPriceNeedsApproval">{{ tr('客户审核通过后才显示（防同行注册套价）') }}</el-checkbox></el-form-item>
          </div>
          <h2>{{ tr('跟进提醒') }} <span class="muted">{{ tr('列入“待跟进”，有新事项时每天最多发一封汇总邮件；0 为不提醒') }}</span></h2>
          <div class="grid2">
            <el-form-item :label="tr('询价超过几天未报价时提醒我')"><el-input-number v-model="s.pendingReminderDays" :min="0" :max="60" /></el-form-item>
            <el-form-item :label="tr('报价发出几天后客户仍未打开')"><el-input-number v-model="s.unopenedReminderDays" :min="0" :max="60" /></el-form-item>
            <el-form-item :label="tr('报价发出几天后客户仍未回复')"><el-input-number v-model="s.quotedReminderDays" :min="0" :max="60" /></el-form-item>
            <el-form-item :label="tr('报价到期前几天')"><el-input-number v-model="s.expiringReminderDays" :min="0" :max="60" /></el-form-item>
            <el-form-item :label="tr('样品到达（未填则按发货）几天后没有反馈')"><el-input-number v-model="s.sampleReminderDays" :min="0" :max="180" /></el-form-item>
            <el-form-item :label="tr('客户多少天没有询价或下单算沉睡')"><el-input-number v-model="s.dormantDays" :min="14" :max="1000" @change="s.lostDays = Math.max(s.lostDays, s.dormantDays + 1)" /></el-form-item>
            <el-form-item :label="tr('多少天算流失')"><el-input-number v-model="s.lostDays" :min="s.dormantDays + 1" :max="2000" /></el-form-item>
            <el-form-item :label="tr('沉睡客户')"><el-checkbox v-model="s.dormantReminder">{{ tr('下过单的客户沉睡时提醒我') }}</el-checkbox></el-form-item>
            <el-form-item :label="tr('预计再次采购前几天提醒我')"><el-input-number v-model="s.reorderReminderDays" :min="0" :max="60" /></el-form-item>
            <el-form-item :label="tr('到期前几天发送付款提醒（0 为到期当天）')"><el-input-number v-model="s.reminderDays" :min="0" :max="60" /></el-form-item>
            <el-form-item :label="tr('汇总邮件发送时间（站点时区）')"><el-select v-model="s.digestHour"><el-option v-for="h in 24" :key="h" :value="h - 1" :label="`${String(h - 1).padStart(2, '0')}:00`" /></el-select></el-form-item>
            <el-form-item :label="tr('报价到期提醒')"><el-checkbox v-model="s.expiryMailCustomer" :disabled="!s.expiringReminderDays">{{ tr('同时发邮件提醒客户，每个版本一次') }}</el-checkbox></el-form-item>
          </div>
          <el-form-item :label="tr('客户等级（standard 为所有人，不可删除）')"><el-select v-model="s.tiers" multiple filterable allow-create default-first-option style="width: 100%" /></el-form-item>
          <h2>{{ tr('税率预设') }} <span class="muted">{{ tr('系统只记录税率并汇总，不判断适用税率') }}</span></h2>
          <div v-for="(t, i) in s.taxPresets" :key="i" class="toolbar"><el-input v-model="t.label" :placeholder="tr('名称')" style="width: 260px" /><el-input v-model="t.rate" style="width: 110px"><template #append>%</template></el-input><el-button link type="danger" @click="s.taxPresets.splice(i, 1)">{{ tr('删除') }}</el-button></div>
          <el-button size="small" @click="s.taxPresets.push({ label: '', rate: '0' })">{{ tr('添加税率') }}</el-button>
        </el-form>
      </el-tab-pane>
      <el-tab-pane name="bank" :label="tr('收款账户')">
        <p class="muted">{{ tr('开形式发票时选择。已开具的发票保留当时的账户信息。修改账户后，系统会给所有管理员发邮件提醒{0}。', mailProvider ? '' : tr('（邮件未配置，目前不会发出）')) }}</p>
        <el-form v-for="(b, i) in s.bankAccounts" :key="i" label-position="top" class="panel">
          <div class="grid2">
            <el-form-item :label="tr('内部名称')"><el-input v-model="b.label" /></el-form-item><el-form-item :label="tr('币种')"><el-select v-model="b.currency"><el-option v-for="c in currencies" :key="c" :value="c" /></el-select></el-form-item>
            <el-form-item :label="tr('收款人')"><el-input v-model="b.beneficiary" /></el-form-item><el-form-item :label="tr('开户行')"><el-input v-model="b.bankName" /></el-form-item>
            <el-form-item :label="tr('账号@bank')"><el-input v-model="b.accountNumber" /></el-form-item><el-form-item label="SWIFT"><el-input v-model="b.swift" /></el-form-item><el-form-item :label="tr('银行地址')"><el-input v-model="b.bankAddress" /></el-form-item>
          </div>
          <el-button link type="danger" @click="s.bankAccounts.splice(i, 1)">{{ tr('删除此账户') }}</el-button>
        </el-form>
        <el-button @click="s.bankAccounts.push({ label: '', currency: s.currency, beneficiary: s.companyName, bankName: '', accountNumber: '', swift: '', bankAddress: '' })">{{ tr('添加账户') }}</el-button>
      </el-tab-pane>
      <el-tab-pane name="chat" :label="tr('在线客服')">
        <el-form label-position="top" class="panel">
          <p class="muted" style="margin-top: 0">{{ tr('在前台显示 ChatHound 聊天窗口。前两项来自 ChatHound“渠道 → 网站聊天”的安装代码，留空则不显示。') }}</p>
          <div class="grid2">
            <el-form-item :label="tr('ChatHound 地址')"><el-input v-model="s.chatUrl" placeholder="https://help.example.com" /></el-form-item>
            <el-form-item :label="tr('渠道 key')"><el-input v-model="s.chatChannel" placeholder="wg_…" /></el-form-item>
            <el-form-item :label="tr('接收询价单号的属性 key（可选）')"><el-input v-model="s.chatField" placeholder="inquiries" /></el-form-item>
          </div>
          <p class="muted">{{ tr('要让客服看到客户的询价单号和状态，请先在 ChatHound“自定义属性”中新建一个文本类客户属性，并允许访客填写，再把它的 key 填在上面。内容经客户浏览器传递，客户可以改动，谈价前请在本系统核对。') }}</p>
          <p>{{ tr('已登录客户的身份验证：{0}', features.chatIdentity ? tr('已启用，仅对审核通过且邮箱已验证的客户生效') : tr('未启用（CHATHOUND_IDENTITY_SECRET），客服看到的邮箱均为未验证')) }}</p>
          <p>{{ tr('客服查看报价：{0}', features.chatQuotes ? tr('已启用。在 ChatHound“店铺连接”中选择 QuoteHound，填写本站地址和同一个令牌') : tr('未启用（CHATHOUND_TOKEN 未设置或少于 32 位）')) }}</p>
          <p class="muted">{{ tr('启用后，客服可以看到邮箱已验证的客户最近几张报价的状态和金额，只能查看；客服对话会作为一条记录出现在客户动态中，只有链接，没有内容。') }}</p>
          <el-button :disabled="!s.chatUrl || !s.chatChannel" @click="checkChat">{{ tr('检测连接') }}</el-button>
          <el-alert v-if="chat" :type="chat.fieldFound === false ? 'warning' : 'success'" :closable="false" style="margin-top: 12px" :title="chat.fieldFound === false ? tr('已连接“{0}”，但没有找到可由访客填写的属性“{1}”。客户的身份信息会因此传不过去，请先创建该属性或清空此项。', chat.storeName, s.chatField) : tr('已连接“{0}”，保存后生效。', chat.storeName)" />
        </el-form>
      </el-tab-pane>
      <el-tab-pane name="mail" :label="tr('邮件与 AI')">
        <section class="panel">
          <p v-if="mailProvider">{{ tr('邮件通过 {0} 发送。', mailProvider === 'resend' ? 'Resend' : 'SMTP') }}<el-button size="small" @click="attempt(() => api.post('/settings/test-email'), tr('测试邮件已发送到 {0}', session.admin?.email))">{{ tr('发送测试邮件') }}</el-button></p>
          <el-alert v-else type="warning" :closable="false" :title="tr('邮件未配置：客户收不到报价通知，请手动复制客户链接。')" :description="tr('在服务器环境变量中设置 MAIL_FROM，以及 RESEND_API_KEY 或 SMTP_URL，然后重启。')" />
        </section>
        <section class="panel"><p style="margin: 0">{{ tr('自动收取邮件询价：{0}', features.imap ? tr('已连接') : tr('未设置（IMAP_URL）')) }}<br />{{ tr('AI 辅助：{0}', features.ai ? tr('已启用') : tr('未启用（ANTHROPIC_API_KEY）')) }}</p></section>
        <section class="panel">
          <div class="page-head"><h1 style="font-size: 16px">{{ tr('最近邮件') }}</h1><el-button size="small" @click="loadEmails">{{ tr('刷新') }}</el-button></div>
          <el-table :data="emails" size="small" :empty-text="tr('还没有邮件')"><el-table-column prop="recipient" :label="tr('收件人')" width="220" /><el-table-column prop="subject" :label="tr('主题')" /><el-table-column :label="tr('状态')" width="180"><template #default="{ row }">{{ MAIL[row.status]?.[0] }}<div v-if="row.error" class="muted">{{ row.error }}</div></template></el-table-column><el-table-column :label="tr('时间')" width="170"><template #default="{ row }">{{ time(row.createdAt) }}</template></el-table-column></el-table>
        </section>
      </el-tab-pane>
      <el-tab-pane name="sync" label="CatalogHound">
        <section v-if="sync" class="panel">
          <p v-if="!sync.configured">{{ tr('可选功能：从 CatalogHound 单向同步已发布的商品。在服务器环境变量中设置 CATALOGHOUND_URL 和 CATALOGHOUND_TOKEN（只需 catalog.read 权限），然后重启。') }}</p>
          <template v-else>
            <p>{{ tr('名称、描述、图片、属性、规格、分类和基准价以 CatalogHound 为准；起订量、可见性、报关信息在这里维护。新同步的商品默认"询价"。') }}</p>
            <el-button type="primary" :loading="sync.running" @click="startSync">{{ sync.running ? tr('同步中') : tr('立即同步') }}</el-button>
            <el-alert v-if="sync.error" type="error" :closable="false" :title="tr('上次同步失败：{0}', sync.error)" style="margin-top: 12px" />
            <p v-else-if="sync.result" class="muted">{{ tr('上次同步 {0}：更新 {1}，无变化 {2}，下架 {3}', time(sync.finishedAt), sync.result.updated, sync.result.unchanged, sync.result.hidden) }}</p>
            <p v-for="w in sync.result?.warnings" :key="w" class="muted">{{ w }}</p>
          </template>
        </section>
      </el-tab-pane>
      <el-tab-pane name="admins" :label="tr('员工账号')">
        <section class="panel">
          <el-table :data="admins" size="small"><el-table-column prop="name" :label="tr('姓名')" /><el-table-column prop="email" :label="tr('邮箱')" /><el-table-column :label="tr('角色')" width="150"><template #default="{ row }"><el-select v-if="row.id !== session.admin?.id" :model-value="row.role" size="small" @change="setRole(row, $event)"><el-option v-for="(label, r) in ROLE" :key="r" :value="r" :label="label" /></el-select><template v-else>{{ tr('{0}（我）', ROLE[row.role]) }}</template></template></el-table-column><el-table-column :label="tr('两步验证')" width="140"><template #default="{ row }">{{ row.twoFactor ? tr('已开启') : tr('未开启') }} <el-button v-if="row.twoFactor && row.id !== session.admin?.id" link type="primary" @click="resetTwoFactor(row)">{{ tr('关闭') }}</el-button></template></el-table-column><el-table-column width="80"><template #default="{ row }"><el-button v-if="row.id !== session.admin?.id" link type="danger" @click="removeAdmin(row)">{{ tr('删除') }}</el-button></template></el-table-column></el-table>
          <form class="toolbar" style="margin-top: 16px" @submit.prevent="addAdmin"><el-input v-model="newAdmin.name" :placeholder="tr('姓名')" style="width: 140px" /><el-input v-model="newAdmin.email" :placeholder="tr('邮箱')" style="width: 200px" /><el-input v-model="newAdmin.password" type="password" :placeholder="tr('初始密码（至少 10 位）')" autocomplete="new-password" style="width: 200px" /><el-select v-model="newAdmin.role" style="width: 110px" :aria-label="tr('角色')"><el-option v-for="(label, r) in ROLE" :key="r" :value="r" :label="label" /></el-select><el-button native-type="submit">{{ tr('添加账号') }}</el-button></form>
          <p class="muted">{{ tr('业务员：报价、邮件询价、客户、开发票。财务：发票、作废、登记收款，报价只读。管理员：全部，包括商品、价格、设置和账号。') }}</p>
        </section>
      </el-tab-pane>
      <el-tab-pane name="audit" :label="tr('操作记录')" lazy><AuditLog :staff="admins" /></el-tab-pane>
    </el-tabs>
  </div>
</template>

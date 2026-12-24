<script setup lang="ts">
import type { CustomerOverview, SiteSettings } from '@quotehound/shared';
import { computed, reactive, ref, watch } from 'vue';
import { api, attempt } from '../api';
import { tr } from '../i18n';
/** One mail to one customer. It starts from a text that fits why the customer is worth contacting. */
const props = defineProps<{ customer: CustomerOverview }>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ sent: [] }>();
const NONE = 'none';
const letter = reactive({ subject: '', body: '', catalog: NONE });
const tiers = ref<string[]>([]);
const provider = ref<string | null>(null);
const busy = ref(false);
watch(open, (o) => o && attempt(async () => {
  const email = props.customer.email;
  const [draft, cfg] = await Promise.all([
    api.get<{ subject: string; body: string }>('/customers/draft', { email }),
    api.get<{ settings: SiteSettings; mailProvider: string | null }>('/settings'),
  ]);
  Object.assign(letter, draft, { catalog: NONE });
  tiers.value = cfg.settings.tiers;
  provider.value = cfg.mailProvider;
}));
const mailto = computed(() => `mailto:${props.customer.email}?subject=${encodeURIComponent(letter.subject)}&body=${encodeURIComponent(letter.body)}`);
async function send() {
  busy.value = true;
  const catalog = letter.catalog === NONE ? null : { tier: letter.catalog };
  if (await attempt(() => api.post('/customers/message', { email: props.customer.email, subject: letter.subject, body: letter.body, catalog }), tr('邮件已加入发送队列'))) {
    open.value = false;
    emit('sent');
  }
  busy.value = false;
}
</script>

<template>
  <el-dialog v-model="open" :title="tr('写给 {0}', customer.email)" width="640px">
    <el-form label-position="top" @submit.prevent>
      <el-form-item :label="tr('主题')"><el-input v-model="letter.subject" maxlength="200" /></el-form-item>
      <el-form-item :label="tr('正文')"><el-input v-model="letter.body" type="textarea" :rows="10" maxlength="10000" /></el-form-item>
      <el-form-item v-if="provider" :label="tr('附上 PDF 目录')">
        <el-select v-model="letter.catalog" :empty-values="[null, undefined]" :aria-label="tr('附上 PDF 目录')"><el-option :value="NONE" :label="tr('不附')" /><el-option value="" :label="tr('不显示价格')" /><el-option v-for="t in tiers" :key="t" :value="t" :label="t === 'standard' ? tr('standard（所有人）') : tr('{0} 等级价', t)" /></el-select>
      </el-form-item>
    </el-form>
    <p class="muted">{{ provider ? tr('邮件末尾自动附上产品页链接和退订链接。') : tr('系统未配置邮件，可用自己的邮箱发送。') }}</p>
    <template #footer>
      <el-button @click="open = false">{{ tr('取消') }}</el-button>
      <el-button v-if="provider" type="primary" :loading="busy" :disabled="!letter.subject.trim() || !letter.body.trim()" @click="send">{{ tr('发送') }}</el-button>
      <el-button v-else tag="a" type="primary" :href="mailto">{{ tr('用邮箱打开') }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import type { AdminCustomer, SiteSettings } from '@quotehound/shared';
import { ref, watch } from 'vue';
import { api, attempt } from '../api';
import { tr } from '../i18n';
const props = defineProps<{ customer: AdminCustomer }>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ saved: [] }>();
const edit = ref({ ...props.customer });
const tiers = ref<string[]>([]);
watch(open, (o) => o && (edit.value = { ...props.customer }));
void attempt(async () => (tiers.value = (await api.get<{ settings: SiteSettings }>('/settings')).settings.tiers));
async function save(approvalStatus?: 'approved' | 'rejected') {
  if (!(await attempt(() => api.put(`/customers/${edit.value.id}`, { ...edit.value, ...(approvalStatus ? { approvalStatus } : {}) }), tr('已保存')))) return;
  open.value = false;
  emit('saved');
}
</script>

<template>
  <el-dialog v-model="open" :title="customer.email" width="560px">
    <el-form label-position="top">
      <el-alert v-if="edit.applicationNote" type="info" :closable="false" :title="tr('申请说明：{0}', edit.applicationNote)" style="margin-bottom: 12px" />
      <el-alert v-if="!customer.emailVerified" type="warning" :closable="false" :title="tr('邮箱未验证：还不能确定申请人就是这个邮箱的主人。通过审核前，建议通过公司网站或电话核实。')" style="margin-bottom: 12px"><el-checkbox v-model="edit.emailVerified">{{ tr('我已通过其他方式核实此邮箱') }}</el-checkbox></el-alert>
      <div class="grid2">
        <el-form-item :label="tr('公司')"><el-input v-model="edit.companyName" /></el-form-item>
        <el-form-item :label="tr('联系人')"><el-input v-model="edit.contactName" /></el-form-item>
        <el-form-item :label="tr('国家/地区')"><el-input v-model="edit.country" /></el-form-item>
        <el-form-item :label="tr('电话')"><el-input v-model="edit.phone" /></el-form-item>
        <el-form-item :label="tr('价格等级（审核通过后生效）')"><el-select v-model="edit.tier"><el-option v-for="t in tiers" :key="t" :value="t" /></el-select></el-form-item>
        <el-form-item :label="tr('税务')"><el-checkbox v-model="edit.taxExempt">{{ tr('免税客户') }}</el-checkbox></el-form-item>
      </div>
      <el-form-item :label="tr('内部备注')"><el-input v-model="edit.merchantNote" type="textarea" :rows="2" /></el-form-item>
    </el-form>
    <template #footer>
      <el-button v-if="edit.approvalStatus !== 'rejected'" @click="save('rejected')">{{ tr('拒绝专属价') }}</el-button>
      <el-button @click="save()">{{ tr('保存') }}</el-button>
      <el-button v-if="edit.approvalStatus !== 'approved'" type="primary" @click="save('approved')">{{ tr('审核通过') }}</el-button>
    </template>
  </el-dialog>
</template>

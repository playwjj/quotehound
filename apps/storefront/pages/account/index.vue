<script setup lang="ts">
import type { Page, QuoteSummary } from '@quotehound/shared';
const { t, locale } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const api = useApi();
const errorText = useErrorText();
const { money, date } = useFormat();
const me = useMe();
const site = useSite();
const basket = useBasket();
if (!me.value) await navigateTo(localePath('/account/login'));
const { data: quotes } = await useAsyncData('my-quotes', async () => (me.value ? await api<Page<QuoteSummary>>('/api/account/quotes', { query: { page: route.query.page } }) : { data: [], page: 1, pageSize: 20, total: 0 }), { watch: [() => route.query.page] });

const profile = reactive({ contactName: me.value?.contactName ?? '', companyName: me.value?.companyName ?? '', country: me.value?.country ?? '', phone: me.value?.phone ?? '' });
const password = reactive({ current: '', next: '' });
const message = reactive({ profile: '', password: '', reorder: '' });
const failed = reactive({ profile: false, password: false });
const resend = reactive({ text: '', failed: false });
async function sendAgain() {
  try {
    await api('/api/auth/verify/resend', { method: 'POST', body: { locale: locale.value } });
    Object.assign(resend, { text: t('account.resent'), failed: false });
    await refreshMe();
  } catch (e) {
    Object.assign(resend, { text: errorText(e), failed: true });
  }
}
async function save(kind: 'profile' | 'password') {
  try {
    await api(`/api/account/${kind}`, { method: 'PUT', body: kind === 'profile' ? profile : password });
    failed[kind] = false;
    message[kind] = t('account.saved');
    if (kind === 'profile') await refreshMe();
    else Object.assign(password, { current: '', next: '' });
  } catch (e) {
    failed[kind] = true;
    message[kind] = errorText(e);
  }
}
async function signOut() {
  await api('/api/auth/logout', { method: 'POST' });
  if (site.value?.chat) {
    // The chat keeps the customer and their messages in this browser: the next person must not find them.
    try {
      Object.keys(localStorage).filter((k) => k.startsWith('chathound:')).forEach((k) => localStorage.removeItem(k));
    } catch { /* storage blocked: nothing was kept */ }
    location.assign(localePath('/'));
    return;
  }
  me.value = null;
  clearNuxtData();
  await navigateTo(localePath('/'));
}
/** Put an earlier order's items back in the basket; the basket page checks what is still sold. */
async function reorder(token: string) {
  message.reorder = '';
  try {
    const items = await api<Array<{ slug: string; variantId: number | null; qty: number }>>(`/api/account/quotes/${encodeURIComponent(token)}/items`);
    items.forEach((i) => basket.add(i));
    await navigateTo(localePath('/inquiry'));
  } catch (e) {
    message.reorder = errorText(e);
  }
}
useHead({ title: () => t('nav.account'), meta: [{ name: 'robots', content: 'noindex' }] });
</script>

<template>
  <div v-if="me" class="space-y-10">
    <header class="flex flex-wrap items-center justify-between gap-4">
      <div><h1 class="text-2xl font-bold">{{ me.companyName || me.email }}</h1><p class="mt-1 text-sm text-slate-600">{{ t(`account.${me.approvalStatus}`) }}</p></div>
      <button class="btn-ghost px-4 py-2 text-sm" @click="signOut">{{ t('account.signOut') }}</button>
    </header>
    <p v-if="site?.sendsMail && !me.emailVerified" class="rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      {{ t('account.unverified', { email: me.email }) }}
      <span v-if="resend.text" role="status" :class="resend.failed && 'text-red-700'">{{ resend.text }}</span>
      <button v-else class="underline" @click="sendAgain">{{ t('account.resend') }}</button>
    </p>
    <section>
      <h2 class="text-xl font-semibold">{{ t('account.quotes') }}</h2>
      <p v-if="message.reorder" role="alert" class="notice mt-3">{{ message.reorder }}</p>
      <p v-if="!quotes?.data.length" class="mt-3 text-slate-600">{{ t('account.noQuotes') }}</p>
      <ul v-else class="card mt-4 divide-y divide-slate-200 text-sm">
        <li v-for="q in quotes.data" :key="q.id" class="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
          <NuxtLink :to="localePath(`/quotes/${q.token}`)" class="font-medium text-brand underline">{{ q.number }}</NuxtLink>
          <span class="text-slate-500">{{ date(q.createdAt) }}</span>
          <StatusBadge :status="q.stage ?? q.status" />
          <StatusBadge v-if="q.paymentStatus" :status="q.paymentStatus" />
          <span v-if="q.overdue" class="text-red-700">{{ t('quote.overdue') }}</span>
          <span v-if="q.total" class="ml-auto tabular-nums">{{ money(q.total, q.currency) }}</span>
          <button :class="['text-slate-600 underline hover:text-brand', !q.total && 'ml-auto']" @click="reorder(q.token)">{{ t('account.reorder') }}</button>
        </li>
      </ul>
      <Pager v-if="quotes" :page="quotes.page" :page-size="quotes.pageSize" :total="quotes.total" />
    </section>
    <div class="grid gap-8 md:grid-cols-2">
      <form class="card space-y-4 p-6" @submit.prevent="save('profile')">
        <h2 class="text-lg font-semibold">{{ t('account.profile') }}</h2>
        <label class="block text-sm font-medium">{{ t('inquiry.company') }}<input v-model="profile.companyName" maxlength="255" class="field mt-1" /></label>
        <label class="block text-sm font-medium">{{ t('inquiry.name') }}<input v-model="profile.contactName" maxlength="128" class="field mt-1" /></label>
        <label class="block text-sm font-medium">{{ t('inquiry.country') }}<input v-model="profile.country" maxlength="64" class="field mt-1" /></label>
        <label class="block text-sm font-medium">{{ t('inquiry.phone') }}<input v-model="profile.phone" maxlength="64" class="field mt-1" /></label>
        <p v-if="message.profile" role="status" :class="['text-sm', failed.profile && 'text-red-700']">{{ message.profile }}</p>
        <button class="btn">{{ t('account.save') }}</button>
      </form>
      <form class="card space-y-4 self-start p-6" @submit.prevent="save('password')">
        <h2 class="text-lg font-semibold">{{ t('account.changePassword') }}</h2>
        <label class="block text-sm font-medium">{{ t('account.currentPassword') }}<input v-model="password.current" type="password" required autocomplete="current-password" class="field mt-1" /></label>
        <label class="block text-sm font-medium">{{ t('account.newPassword') }}<input v-model="password.next" type="password" required minlength="10" autocomplete="new-password" class="field mt-1" /></label>
        <p v-if="message.password" role="status" :class="['text-sm', failed.password && 'text-red-700']">{{ message.password }}</p>
        <button class="btn">{{ t('account.save') }}</button>
      </form>
    </div>
  </div>
</template>

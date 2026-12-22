import type { ChatIdentity } from '@quotehound/shared';

declare global {
  interface Window {
    ChatHound?: { identify(p: ChatIdentity): void };
  }
}

/** ChatHound live chat: loads the merchant's widget and tells it who is asking, and about which quotation. */
export default defineNuxtPlugin((nuxt) => {
  nuxt.hook('app:mounted', () => {
    const chat = useSite().value?.chat;
    if (!chat) return;
    const me = useMe();
    const route = useRouter().currentRoute;
    const api = useApi();
    const token = () => (/^\/\w+\/quotes\/[^/]+$/.test(route.value.path) ? String(route.value.params.token) : undefined);
    const identify = async () => {
      const quote = token();
      if (!window.ChatHound || (!me.value && !quote)) return;
      const id = await api<ChatIdentity>('/api/chat', { query: { quote } }).catch(() => null);
      if (id && Object.keys(id).length) window.ChatHound.identify(id);
    };
    const script = document.createElement('script');
    script.src = `${chat.url}/widget/widget.js`;
    script.dataset.channel = chat.channel;
    script.async = true;
    script.onload = identify;
    document.body.append(script);
    // Signing in, a new approval or opening a quotation changes what the agent should see.
    watch([() => me.value?.id, () => me.value?.approvalStatus, token], identify);
  });
});

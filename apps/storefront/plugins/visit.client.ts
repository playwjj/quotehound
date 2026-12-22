/** Restore the basket after hydration and remember where the visitor came from. */
export default defineNuxtPlugin((nuxt) => {
  nuxt.hook('app:mounted', () => {
    useBasket().restore();
    try {
      if (!sessionStorage.getItem('qh_visit')) {
        const utm: Record<string, string> = {};
        new URLSearchParams(location.search).forEach((v, k) => {
          if (k.startsWith('utm_')) utm[k.slice(4, 36)] = v.slice(0, 255);
        });
        sessionStorage.setItem('qh_visit', JSON.stringify({ sourcePage: location.pathname + location.search, referrer: document.referrer, utm }));
      }
    } catch { /* storage blocked: no source tracking */ }
  });
});

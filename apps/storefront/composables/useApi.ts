import type { CustomerProfile, PublicSite } from '@quotehound/shared';

/** $fetch for our API: direct with the visitor's cookies on the server, same-origin in the browser. */
export function useApi() {
  const config = useRuntimeConfig();
  const headers = import.meta.server ? useRequestHeaders(['cookie']) : undefined;
  return <T>(path: string, options: { method?: 'GET' | 'POST' | 'PUT'; body?: Record<string, unknown>; query?: Record<string, unknown> } = {}) =>
    $fetch<T>(path, { baseURL: import.meta.server ? config.apiInternal : '/', headers, ...options } as never) as Promise<T>;
}

export const useSite = () => useState<PublicSite | null>('site', () => null);
export const useMe = () => useState<CustomerProfile | null | undefined>('me', () => undefined);

export async function refreshMe(): Promise<void> {
  const me = useMe();
  me.value = (await useApi()<{ customer: CustomerProfile | null }>('/api/auth/me')).customer;
}

/** API error -> translated text by `code`, else the server's message. */
export function useErrorText() {
  const { t, te } = useI18n();
  return (e: unknown): string => {
    const err = e as { data?: { code?: string; message?: string }; statusCode?: number };
    if (err.statusCode === 429) return t('errors.rate');
    const key = `errors.${err.data?.code}`;
    return err.data?.code && te(key) ? t(key) : (err.data?.message ?? t('errors.generic'));
  };
}

/** Load page data; 404 and other failures become the error page. */
export async function usePage<T>(key: string, load: () => Promise<T>) {
  const { data, error } = await useAsyncData<T>(key, load);
  if (error.value || !data.value) {
    throw createError({ statusCode: (error.value as { statusCode?: number } | null)?.statusCode ?? 404, statusMessage: 'Not available', fatal: true });
  }
  return data;
}

import { formatMoney } from '@quotehound/shared';

export function useFormat() {
  const { locale } = useI18n();
  return {
    money: formatMoney,
    qty: (n: number) => new Intl.NumberFormat(locale.value).format(n),
    // UTC keeps server and browser output identical.
    date: (iso: string | null | undefined) =>
      iso ? new Intl.DateTimeFormat(locale.value === 'zh' ? 'zh-CN' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(iso)) : '',
  };
}

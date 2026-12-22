import { EN } from './en';
import { errorText } from './errors';

export type Lang = 'zh' | 'en';
const KEY = 'quotehound-admin-language';
function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // storage blocked: the browser's language decides
  }
}
const chosen = stored();
/** Fixed until the page is loaded again, so texts may be read once at the start. */
export const lang: Lang = chosen === 'zh' || chosen === 'en' ? chosen : navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
/** Between a label and its value. */
export const colon = lang === 'zh' ? '：' : ': ';
export const dateLocale = lang === 'zh' ? 'zh-CN' : 'en-US';

export function switchLang(): void {
  try {
    localStorage.setItem(KEY, lang === 'zh' ? 'en' : 'zh');
  } catch { /* nothing to keep it in */ }
  location.reload();
}

/**
 * The Chinese text is the key; {0}, {1} … are replaced by the further arguments. "@event" and the like at the end
 * tell apart one Chinese word with several meanings and are not shown.
 */
export function tr(text: string, ...args: unknown[]): string {
  const s = lang === 'en' ? (EN[text] ?? text) : text.replace(/@[a-z]+$/, '');
  return args.length ? s.replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)] ?? '')) : s;
}

/** Errors arrive in English. */
export const explain = (message: string): string => (lang === 'zh' ? errorText(message) : message);

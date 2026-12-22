import { ElMessage } from 'element-plus';
import { reactive } from 'vue';
import type { Role } from '@quotehound/shared';

export interface Admin { id: number; email: string; name: string; role: Role; twoFactor: boolean }
export const session = reactive<{ admin: Admin | null; needsSetup: boolean; loaded: boolean }>({ admin: null, needsSetup: false, loaded: false });

/** Administrators may do everything; pass the other roles that may do this. */
export const can = (...roles: Role[]): boolean => !!session.admin && (session.admin.role === 'admin' || roles.includes(session.admin.role));

export async function loadSession(): Promise<void> {
  const s = await api.get<{ needsSetup: boolean; admin: Admin | null }>('/auth/status');
  Object.assign(session, s, { loaded: true });
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = { two_factor: '请输入验证器 App 中的 6 位验证码', two_factor_wrong: '验证码不正确或已使用过。请等待下一个验证码，并确认手机时间准确。' };

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api/admin${path}`, {
      method,
      headers: body !== undefined && !form ? { 'Content-Type': 'application/json' } : undefined,
      body: form ? body : body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, '无法连接服务器，请检查网络');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && session.admin) {
      session.admin = null;
      location.reload(); // the router sends us to the login page
    }
    throw new ApiError(res.status, (data?.code && MESSAGES[data.code]) ?? data?.message ?? `请求失败（HTTP ${res.status}）`, data?.code);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, query: Record<string, unknown> = {}) => {
    const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]));
    return request<T>('GET', q.size ? `${path}?${q}` : path);
  },
  post: <T = unknown>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T = unknown>(path: string, body: unknown = {}) => request<T>('PUT', path, body),
  patch: <T = unknown>(path: string, body: unknown = {}) => request<T>('PATCH', path, body),
  del: (path: string) => request<unknown>('DELETE', path),
};

/** Run an action; report the outcome. Resolves to whether it worked. */
export async function attempt(action: () => Promise<unknown>, success?: string): Promise<boolean> {
  try {
    await action();
    if (success) ElMessage.success(success);
    return true;
  } catch (e) {
    ElMessage.error({ message: (e as Error).message, duration: 6000, showClose: true });
    return false;
  }
}

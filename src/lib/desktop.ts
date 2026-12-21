import { invoke, isTauri } from '@tauri-apps/api/core';
export const desktop = isTauri();
export function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (!desktop)
    return Promise.reject(new Error('请在桌面客户端中使用此功能。浏览器预览不会访问账号会话。'));
  return invoke<T>(name, args);
}
export interface SessionStatus {
  authenticated: boolean;
  accountName: string | null;
  windowClosed: boolean;
}

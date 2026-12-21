import { describe, expect, it } from 'vitest';
import { command, desktop } from './desktop';
describe('浏览器预览隔离', () => {
  it('不会在浏览器中尝试获取账号会话', async () => {
    expect(desktop).toBe(false);
    await expect(command('session_status')).rejects.toThrow('桌面客户端');
  });
});

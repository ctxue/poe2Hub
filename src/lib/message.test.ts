import { describe, it, expect, vi, beforeEach } from 'vitest';
const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
  loading: vi.fn(),
  info: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: mocks }));
import { toast } from './message';
describe('single message surface', () => {
  beforeEach(() => {
    toast.dismiss();
    vi.clearAllMocks();
  });
  it('replaces prior messages and clears their descriptions', () => {
    toast.warning('old', { id: 'old', description: 'old details' });
    toast.loading('new', { id: 'loading' });
    expect(mocks.warning.mock.calls[0][1].id).toBe(mocks.loading.mock.calls[0][1].id);
    expect(mocks.loading.mock.calls[0][1].description).toBe('');
  });
  it('does not let a completed job dismiss a newer message', () => {
    toast.loading('working', { id: 'job' });
    toast.error('failed', { id: 'error' });
    toast.dismiss('job');
    expect(mocks.dismiss).not.toHaveBeenCalled();
    toast.dismiss('error');
    expect(mocks.dismiss).toHaveBeenCalledOnce();
  });
  it.each(['onAutoClose', 'onDismiss'])('keeps a new message alive during %s', (event) => {
    const notify = vi.fn();
    toast.warning('first', { [event]: notify });
    const first = mocks.warning.mock.calls[0][1];
    first[event]({ id: first.id });
    expect(notify).toHaveBeenCalledOnce();
    toast.error('second', { id: 'second' });
    const second = mocks.error.mock.calls[0][1];
    expect(second.id).not.toBe(first.id);
    first.onDismiss({ id: first.id });
    toast.dismiss('second');
    expect(mocks.dismiss).toHaveBeenCalledWith(second.id);
  });
  it('immediately replaces a programmatically dismissed loading message', () => {
    toast.loading('loading', { id: 'job' });
    toast.dismiss('job');
    toast.success('ready');
    expect(mocks.success.mock.calls[0][1].id).not.toBe(mocks.loading.mock.calls[0][1].id);
  });
});

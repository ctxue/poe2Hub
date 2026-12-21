import { toast as sonner, type ExternalToast } from 'sonner';
// One message surface. Owner-aware cleanup cannot dismiss a newer operation's message.
let surface: string | undefined;
let owner: string | number | undefined;
let sequence = 0;
function release(id: string) {
  if (surface !== id) return;
  surface = undefined;
  owner = undefined;
}
function show(
  kind: 'error' | 'warning' | 'success' | 'loading' | 'info',
  message: string,
  options: ExternalToast = {},
) {
  // Reuse the visible card, but never reuse one that Sonner is animating out.
  const id = (surface ??= `poehub-message-${++sequence}`);
  owner = options.id;
  return sonner[kind](message, {
    ...options,
    id,
    description: options.description ?? '',
    duration: options.duration ?? (kind === 'loading' ? Infinity : 5000),
    onDismiss: (entry) => {
      release(id);
      options.onDismiss?.(entry);
    },
    onAutoClose: (entry) => {
      release(id);
      options.onAutoClose?.(entry);
    },
  });
}
export const toast = {
  error: (message: string, options?: ExternalToast) => show('error', message, options),
  warning: (message: string, options?: ExternalToast) => show('warning', message, options),
  success: (message: string, options?: ExternalToast) => show('success', message, options),
  loading: (message: string, options?: ExternalToast) => show('loading', message, options),
  info: (message: string, options?: ExternalToast) => show('info', message, options),
  dismiss: (id?: string | number) => {
    if (surface && (id === undefined || id === owner || id === surface)) {
      const closing = surface;
      release(closing);
      sonner.dismiss(closing);
    }
  },
};

let messageTop = 44;
let anchorOwner: string | undefined;
const anchorListeners = new Set<() => void>();
export const messageAnchor = {
  subscribe: (listener: () => void) => {
    anchorListeners.add(listener);
    return () => {
      anchorListeners.delete(listener);
    };
  },
  get: () => messageTop,
  set: (owner: string, top: number) => {
    anchorOwner = owner;
    messageTop = top;
    anchorListeners.forEach((listener) => listener());
  },
  clear: (owner: string) => {
    if (anchorOwner === owner) {
      anchorOwner = undefined;
      messageTop = 44;
      anchorListeners.forEach((listener) => listener());
    }
  },
};

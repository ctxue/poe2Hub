import { useSyncExternalStore, type CSSProperties } from 'react';
import { CircleCheck, Info, Loader2, OctagonX, TriangleAlert, X } from 'lucide-react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';
import { messageAnchor } from '../../lib/message';
import { buttonVariants } from './button';
import './sonner.css';

// shadcn/ui Sonner, using the desktop theme and the active workspace's toolbar.
export function Toaster(props: ToasterProps) {
  const messageTop = useSyncExternalStore(messageAnchor.subscribe, messageAnchor.get, () => 44);
  return (
    <Sonner
      theme="dark"
      className="toaster group"
      position="top-center"
      offset={messageTop}
      mobileOffset={messageTop}
      containerAriaLabel="消息通知"
      closeButton
      expand
      gap={0}
      visibleToasts={1}
      icons={{
        success: <CircleCheck size={16} className="text-emerald-400" />,
        info: <Info size={16} className="text-sky-400" />,
        warning: <TriangleAlert size={16} className="text-amber-400" />,
        error: <OctagonX size={16} className="text-red-400" />,
        loading: <Loader2 size={16} className="motion-safe:animate-spin" />,
        close: <X size={14} />,
      }}
      style={
        {
          '--width': 'min(520px, calc(100vw - 32px))',
          '--normal-bg': 'var(--card)',
          '--normal-text': 'var(--foreground)',
          '--normal-border': 'var(--line)',
          '--border-radius': '10px',
        } as CSSProperties
      }
      toastOptions={{
        unstyled: true,
        closeButtonAriaLabel: '关闭消息',
        classNames: {
          toast: 'message-toast',
          icon: 'relative mt-1 flex size-[16px] shrink-0 items-center',
          content: 'min-w-0 py-[3px]',
          title: 'text-[12px] leading-[18px] font-medium',
          description: 'message-description',
          closeButton: buttonVariants({
            variant: 'ghost',
            size: 'icon',
            className: 'message-close order-last size-[24px] [&_svg]:size-[14px]',
          }),
        },
      }}
      {...props}
    />
  );
}

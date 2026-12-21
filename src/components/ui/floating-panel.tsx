import * as Collapsible from '@radix-ui/react-collapsible';
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
/** One anchored, collapsible panel for equipment, tree and configuration. */
export function FloatingPanel({
  open,
  onOpenChange,
  summary,
  children,
  className = '',
  layout = 'corner',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  summary: ReactNode;
  children: ReactNode;
  className?: string;
  layout?: 'corner' | 'bottom';
}) {
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={onOpenChange}
      className={`floating-panel ${layout === 'bottom' ? 'floating-panel-bottom' : ''} ${className}`}
    >
      <Collapsible.Trigger className="floating-panel-trigger">
        {summary}
        <ChevronDown size={14} />
      </Collapsible.Trigger>
      <Collapsible.Content className="floating-panel-content">{children}</Collapsible.Content>
    </Collapsible.Root>
  );
}

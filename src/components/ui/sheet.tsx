import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Button } from './button';

// shadcn/ui Sheet (Radix). Workspace placement and theme come from app-sheet.
function SheetContent({ children, className, forceMount, ...props }: ComponentProps<typeof Dialog.Content>) {
  return (
    <Dialog.Portal forceMount={forceMount}>
      <Dialog.Content
        forceMount={forceMount}
        data-slot="sheet-content"
        data-side="right"
        className={className}
        aria-describedby={undefined}
        onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        {...props}
      >
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  );
}

function SheetHeader({ title }: { title: string }) {
  return (
    <header data-slot="sheet-header" className="app-sheet-heading">
      <Dialog.Title data-slot="sheet-title">{title}</Dialog.Title>
      <Dialog.Close asChild>
        <Button data-slot="sheet-close" variant="ghost" size="icon" aria-label="关闭抽屉">
          <X size={16} />
        </Button>
      </Dialog.Close>
    </header>
  );
}
export function Sheet({
  open,
  onOpenChange,
  title,
  children,
  className = '',
  keepMounted = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  className?: string;
  keepMounted?: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <SheetContent
        forceMount={keepMounted ? true : undefined}
        inert={!open}
        aria-hidden={!open || undefined}
        className={`app-sheet ${keepMounted ? 'keep-mounted' : ''} ${className}`}
      >
        <SheetHeader title={title} />
        {children}
      </SheetContent>
    </Dialog.Root>
  );
}


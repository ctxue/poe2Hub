import { useEffect, useRef, useState } from 'react';
import { ChevronUp, LogOut } from 'lucide-react';
export function AccountMenu({
  name,
  busy,
  logout,
}: {
  name: string;
  busy: boolean;
  logout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <div className="account-menu" ref={root}>
      {open && (
        <div className="account-popover" role="menu">
          <button
            role="menuitem"
            disabled={busy}
            onClick={() => {
              setOpen(false);
              logout();
            }}
          >
            <LogOut size={15} />
            退出登录
          </button>
        </div>
      )}
      <button
        className="account-trigger"
        aria-label={`${name}，账号菜单`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        title="账号菜单"
      >
        <span className="avatar" aria-label="用户头像">
          {Array.from(name)[0]?.toUpperCase()}
        </span>
        <span className="username">{name}</span>
        <ChevronUp size={13} />
      </button>
    </div>
  );
}

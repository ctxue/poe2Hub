import { createPortal } from 'react-dom';
import { Pin } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { tipPosition } from './tipPosition';

export function GameTipFrame({
  title,
  tone = 5,
  children,
}: {
  title: string;
  tone?: number;
  children: ReactNode;
}) {
  if (tone === 5)
    return (
      <article className="passive-tree-popbox">
        <div className="passive-tree-content">
          <header className="popbox-title">
            <span className="title">{title}</span>
          </header>
          <div className="game-node-content">{children}</div>
        </div>
      </article>
    );
  return (
    <article className={`record-popup popup-type-${tone}`}>
      <div className="record-popup-inner">
        <header className="title">
          <span>{title}</span>
        </header>
        <div className="record-popup-content">{children}</div>
      </div>
    </article>
  );
}

export function GameTip({
  title,
  tone,
  point,
  trigger,
  onClose,
  children,
  item = false,
  hover = false,
  nodePinned,
  nodePinHint = '点击节点钉住提示',
}: {
  title: string;
  tone?: number;
  point: { x: number; y: number };
  trigger?: HTMLElement;
  onClose: (restoreFocus: boolean) => void;
  children: ReactNode;
  item?: boolean;
  hover?: boolean;
  nodePinned?: boolean;
  nodePinHint?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pinned, setPinned] = useState(false);
  const close = useRef(onClose);
  const isNodeTip = nodePinned !== undefined;
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useLayoutEffect(() => {
    const view = dialog.current;
    if (!view) return;
    if (!hover) view.show();
    function position() {
      if (!view) return;
      const offset = tipPosition(
        point,
        view.offsetWidth,
        view.offsetHeight,
        window.innerWidth,
        window.innerHeight,
      );
      view.style.left = `${offset.left}px`;
      view.style.top = `${offset.top}px`;
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(view);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current(true);
      }
      if (event.key === 'Alt' && !event.repeat) {
        if (isNodeTip) return;
        event.preventDefault();
        setPinned((value) => !value);
      }
    };
    const outside = (event: Event) => {
      if (
        !isNodeTip &&
        !pinned &&
        event.target instanceof Node &&
        !view.contains(event.target) &&
        !(event.target instanceof Element && event.target.closest('.ui-select-content')) &&
        !trigger?.contains(event.target)
      )
        close.current(false);
    };
    const scroll = (event: Event) => {
      if (!isNodeTip && !pinned && event.target instanceof Node && !view.contains(event.target))
        close.current(false);
    };
    let leaveTimer: ReturnType<typeof setTimeout> | undefined;
    const keepOpen = () => clearTimeout(leaveTimer);
    const leave = (event: Event) => {
      if (pinned || (event instanceof PointerEvent && event.pointerType === 'touch')) return;
      keepOpen();
      leaveTimer = setTimeout(() => {
        if (
          !view.matches(':hover, :focus-within') &&
          !trigger?.matches(':hover, :focus-visible')
        )
          close.current(false);
      }, 220);
    };
    if (hover) {
      trigger?.addEventListener('pointerleave', leave);
      trigger?.addEventListener('focusout', leave);
      view.addEventListener('pointerenter', keepOpen);
      view.addEventListener('pointerleave', leave);
      view.addEventListener('focusout', leave);
    }
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', position);
    return () => {
      keepOpen();
      if (hover) {
        trigger?.removeEventListener('pointerleave', leave);
        trigger?.removeEventListener('focusout', leave);
        view.removeEventListener('pointerenter', keepOpen);
        view.removeEventListener('pointerleave', leave);
        view.removeEventListener('focusout', leave);
      }
      observer.disconnect();
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', position);
      if (!hover) view.close();
    };
  }, [point, trigger, pinned, isNodeTip, hover]);
  const content = (
    <dialog
      id="item-tip"
      ref={dialog}
      open={hover || undefined}
      className={`game-tip ${item ? 'game-tip-item' : ''}${nodePinned ? ' game-tip-node-pinned' : ''}`}
      style={nodePinned === undefined ? undefined : { pointerEvents: 'none' }}
      aria-label={title}
    >
      {nodePinned && <Pin className="game-tip-node-pin" size={14} aria-hidden="true" />}
      <GameTipFrame title={title} tone={tone}>
        {children}
        <footer className="game-tip-lock">
          {nodePinned === true
            ? '已钉住 · 点击任意位置取消'
            : nodePinned === false
              ? nodePinHint
              : pinned
                ? '已固定 · Alt 取消固定 · Esc 关闭'
                : '按下Alt键固定窗口'}
        </footer>
      </GameTipFrame>
    </dialog>
  );
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}

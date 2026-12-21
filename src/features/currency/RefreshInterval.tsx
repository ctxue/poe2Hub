import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Clock3 } from 'lucide-react';
import { Button, Input } from '../../components/ui';
import { DEFAULT_INTERVAL, MIN_INTERVAL, MAX_INTERVAL, validInterval } from './data';

export function RefreshInterval({
  minutes,
  save,
}: {
  minutes: number;
  save: (minutes: number) => boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(String(minutes));
  const [failed, setFailed] = useState(false);
  const value = Number(draft);
  const valid = validInterval(value);
  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  return (
    <div
      className="rate-interval"
      ref={root}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') close();
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !root.current?.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <Button
        ref={trigger}
        size="sm"
        variant="ghost"
        aria-label={'自动刷新间隔，当前 ' + minutes + ' 分钟'}
        aria-expanded={open}
        onClick={() => {
          setDraft(String(minutes));
          setFailed(false);
          setOpen(!open);
        }}
      >
        <Clock3 size={13} />每 {minutes} 分钟
        <ChevronDown size={12} />
      </Button>
      {open && (
        <form
          aria-label="自动刷新设置"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            if (save(value)) close();
            else setFailed(true);
          }}
        >
          <strong>自动刷新间隔</strong>
          <div>
            {[15, 30, DEFAULT_INTERVAL, 120].map((n) => (
              <Button
                type="button"
                key={n}
                size="sm"
                variant={value === n ? 'secondary' : 'ghost'}
                aria-pressed={value === n}
                onClick={() => setDraft(String(n))}
              >
                {n} 分
              </Button>
            ))}
          </div>
          <label>
            <Input
              type="number"
              aria-label="自定义分钟数"
              value={draft}
              min={MIN_INTERVAL}
              max={MAX_INTERVAL}
              step={1}
              required
              onChange={(e) => setDraft(e.target.value)}
            />
            分钟
            <Button type="submit" size="sm" disabled={!valid}>
              应用
            </Button>
          </label>
          <p>
            {valid
              ? '行情源每小时记录一次，默认每 30 分钟检查。价格提醒跟随此间隔检查。'
              : '请输入 15 到 240 之间的整数。'}
          </p>
          {failed && <p role="alert">无法保存设置，请检查本地存储。</p>}
        </form>
      )}
    </div>
  );
}

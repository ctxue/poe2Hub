import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ArrowLeft, Pin, ChevronRight, LoaderCircle, X } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { readAppearance } from '../../lib/appearance';
import { command, desktop } from '../../lib/desktop';
import { ItemTipContent } from '../characters/ItemTipContent';
import { MarketBrowserButton } from './MarketBrowserButton';
import { loadCatalog, safeError, type Tip } from './market';
import { reprice } from './marketTip';
import { draftFor } from './equipment';
import { OverlayFilters } from './OverlayFilters';
import '../../shadcn.css';
import './overlay.css';

type Offers = NonNullable<Tip['market']>['listings'];

function useDrag(enabled: boolean, onError: (message: string) => void) {
  const offset = useRef<{ x: number; y: number } | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const start = offset.current;
    if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    // Keep the original grab point under the cursor as the native window moves.
    const offsetX = Math.round(start.x * window.devicePixelRatio);
    const offsetY = Math.round(start.y * window.devicePixelRatio);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(
      () => void command('price_drag', { offsetX, offsetY }).catch(() => onError('浮窗移动失败')),
    );
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (!enabled || e.button !== 0 || !e.isPrimary || (e.target as HTMLElement).closest('button'))
        return;
      offset.current = { x: e.clientX, y: e.clientY };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: move,
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      if (offset.current && (e.clientX !== offset.current.x || e.clientY !== offset.current.y))
        move(e);
      offset.current = null;
    },
    onLostPointerCapture: () => {
      offset.current = null;
    },
  };
}

function OfferRow({
  offer,
  back,
  onClick,
}: {
  offer: Offers[number];
  back?: boolean;
  onClick: () => void;
}) {
  const { item, price } = offer;
  const rolls = item.mods.flatMap((group) => group.lines);
  const attributes = rolls.length ? rolls.join(' · ') : item.properties.join(' · ');
  return (
    <Button
      className="offer"
      variant="ghost"
      onClick={onClick}
      aria-label={back ? '返回挂单列表' : '查看挂单 · ' + price + ' · ' + attributes}
    >
      {back && <ArrowLeft size={14} />}
      <b className="price">{price}</b>
      <small className="rolls">{attributes || '查看属性'}</small>
      {item.corrupted && <small className="corrupt">已腐化</small>}
      {item.level && <small>物等 {item.level}</small>}
      {!back && <ChevronRight size={13} />}
    </Button>
  );
}

function OffersPanel({ listings }: { listings: Offers }) {
  const [selected, setSelected] = useState<number>();
  const offer = selected == null ? undefined : listings[selected];
  return (
    <div className="offers">
      <div className="offer-list" hidden={!!offer} aria-label="市集挂单">
        {listings.map((o, i) => (
          <OfferRow key={i} offer={o} onClick={() => setSelected(i)} />
        ))}
      </div>
      {offer && (
        <div className="inspect">
          <OfferRow offer={offer} back onClick={() => setSelected(undefined)} />
          <div className="attrs">
            <ItemTipContent item={offer.item} />
            {!offer.item.mods.length &&
              !offer.item.properties.length &&
              !offer.item.requirements.length &&
              !offer.item.description && <p>市集未提供更多属性</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function Overlay({ tip: initial }: { tip: Tip }) {
  const [tip, setTip] = useState(initial);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(initial.market?.draft);
  const original = useRef(initial.market?.draft);
  const active = useRef<AbortController | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const market = tip.market;
  const dirty = market && market.draft !== draft;
  const hasOffers = !!market?.listings.length;
  function cancel() {
    active.current?.abort();
    active.current = undefined;
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) cancel();
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      cancel();
    };
  }, []);
  async function refresh() {
    if (!market || !draft || active.current || !dirty) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError('');
    try {
      const result = await reprice(market, draft, controller.signal);
      if (controller.signal.aborted) return;
      original.current = result.original;
      setTip(result.tip);
      setDraft(result.tip.market!.draft);
    } catch (e) {
      if (!controller.signal.aborted) setError(safeError(e));
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        setPending(false);
      }
    }
  }
  async function reset() {
    if (!original.current) return;
    setError('');
    if (!original.current.customized) {
      setDraft(original.current);
      return;
    }
    try {
      const catalog = await loadCatalog();
      original.current = draftFor(original.current.item, catalog);
      setDraft(original.current);
    } catch (e) {
      setError(safeError(e));
    }
  }
  const [pinned, setPinned] = useState(false);
  const [pinning, setPinning] = useState(false);
  async function pin() {
    setPinning(true);
    try {
      await command('price_pin');
      setPinned(true);
    } catch {
      setError('固定失败，请重试');
    } finally {
      setPinning(false);
    }
  }
  function close() {
    cancel();
    void command('price_dismiss').catch(() => setError('关闭失败，请稍后重试'));
  }
  const drag = useDrag(!tip.loading, setError);
  return (
    <section
      className={market ? 'market' : ''}
      data-offers={hasOffers}
      data-dirty={!!dirty}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) close();
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) void refresh();
      }}
    >
      <div className="summary" {...drag}>
        <div className="quote" role="status">
          <strong id="value" className={/^\d/.test(tip.value) ? 'priced' : ''}>
            {tip.value}
          </strong>
          <span id="item">{tip.item}</span>
          {!tip.loading && (
            <Button
              variant="ghost"
              size="icon"
              className="dismiss"
              disabled={pinning || pinned}
              aria-pressed={pinned}
              title={pinned ? '已固定，点击关闭可移除' : '固定本次报价'}
              aria-label="固定本次报价"
              onClick={pin}
            >
              <Pin size={13} />
            </Button>
          )}
          {!tip.loading && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="关闭浮窗"
              className="dismiss"
              onClick={close}
            >
              <X size={14} />
            </Button>
          )}
        </div>
        <p id="detail">{tip.detail}</p>
      </div>
      {market && draft ? (
        <>
          <OverlayFilters
            draft={draft}
            pending={pending}
            update={(v) => {
              setError('');
              setDraft(v);
            }}
            reset={() => void reset()}
          />
          <div className="info">
            <b>参考挂单{hasOffers ? ' · ' + market.listings.length : ''}</b>
            <span>
              {pending
                ? '正在查询市集…'
                : dirty
                  ? '条件已修改 · 仍显示上次结果'
                  : hasOffers
                    ? '点击查看装备属性'
                    : '暂无匹配，试试放宽条件'}
            </span>
          </div>
          {hasOffers && <OffersPanel key={market.url} listings={market.listings} />}
          {error && (
            <div role="alert" className="problem" onClick={() => setError('')}>
              {error}
            </div>
          )}
          <footer>
            <span id="note">{tip.note}</span>
            <MarketBrowserButton url={market.url} onError={setError} />
            {dirty && (
              <Button
                variant="secondary"
                size="sm"
                className="search"
                onClick={() => void refresh()}
                disabled={pending}
              >
                {pending ? (
                  <>
                    <LoaderCircle size={13} className="motion-safe:animate-spin" />
                    查询中
                  </>
                ) : (
                  '按条件查价'
                )}
              </Button>
            )}
          </footer>
        </>
      ) : (
        <footer>
          <span id="hint">{tip.hint}</span>
          <span id="note">{tip.note}</span>
        </footer>
      )}
    </section>
  );
}

const container = document.getElementById('overlay')!;
const root = createRoot(container);
function fitContent() {
  if (!desktop) return;
  const height = Math.ceil(document.body.getBoundingClientRect().height * window.devicePixelRatio);
  void command('price_resize', { height }).catch(console.error);
}
new ResizeObserver(fitContent).observe(container);
let revision = 0;
function renderPrice(tip: Tip, limit = screen.availHeight) {
  document.body.style.setProperty('--work-height', limit + 'px');
  document.body.classList.toggle('solid', readAppearance() === 'solid');
  document.body.classList.toggle('loading', !!tip.loading);
  // Reset selection and scroll even if two consecutive searches have the same item.
  flushSync(() => root.render(<Overlay key={++revision} tip={tip} />));
  fitContent();
}

Object.assign(window, { renderPrice });
if (desktop) void command('price_ready');

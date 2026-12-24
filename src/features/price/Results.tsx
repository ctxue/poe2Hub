import { lazy, Suspense, useContext, useState } from 'react';
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  CircleAlert,
  ClipboardList,
  ExternalLink,
  LoaderCircle,
  Search,
  Shirt,
  Star,
} from 'lucide-react';
import { Button } from '../../components/ui';
import { Card } from '../../components/ui/card';
import { Badge } from '../../components/ui/badge';
import { MarketLogin } from '../account/MarketLogin';
import { itemData, type Item } from '../characters/model';
import { GameTip } from '../characters/GameTip';
import { ItemTipContent, itemTone, itemTitle } from '../characters/ItemTipContent';
import type { TryOn } from './preview';
import type { HistoryEntry, PriceModel } from './usePriceCheck';
import { fmt, formatClock, groupPrices, type CurrencyResult } from './market';
import { precision, previewText } from './equipment';
import { MarketBrowserButton } from './MarketBrowserButton';
const QuoteTrend = lazy(() => import('./QuoteTrend'));

export function Favorite({ m, entry }: { m: PriceModel; entry: HistoryEntry }) {
  const saved = m.saved.some((v) => v.source === entry.source);
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={saved ? '取消收藏' : '收藏物品'}
      title={saved ? '取消收藏' : '收藏物品'}
      aria-pressed={saved}
      onClick={() => m.toggleFavorite(entry)}
    >
      <Star fill={saved ? 'currentColor' : 'none'} color={saved ? '#efb967' : undefined} />
    </Button>
  );
}
function UnitQuote({ data }: { data: CurrencyResult }) {
  const { quote: q, stack, unit, when, stale } = data;
  return (
    <>
      <div className="pc-row">
        {/^https:\/\/cdn\.poe2?db\.tw\//.test(q.item_icon) && (
          <img width="34" height="34" alt="" src={q.item_icon} />
        )}
        <span>国服 · 当前赛季 · {stack} 件</span>
        <small className="pc-push">{when} 北京时间</small>
      </div>
      <div className="pc-metrics">
        {(
          [
            ['买一', q.latest_buy1],
            ['卖一', q.latest_sell1],
          ] as const
        ).map(([side, v]) => (
          <div key={side}>
            <small>
              {side}总价 · {unit}
            </small>
            <strong>{fmt(v * stack)}</strong>
            <small>单件 {fmt(v)}</small>
          </div>
        ))}
      </div>
      {stale && <span className="pc-warn">报价时间较早或未知，请先核对行情。</span>}
      <Suspense fallback={<small>正在读取走势…</small>}>
        <QuoteTrend data={data} />
      </Suspense>
      <small>数据来自 poecurrency.top · 国服 OCR 报价，仅供个人参考</small>
    </>
  );
}

export function Results({
  model: m,
  market,
  preview,
}: {
  model: PriceModel;
  market: (url: string) => void;
  preview: (item: TryOn) => void;
}) {
  const auth = useContext(MarketLogin);
  const [browserError, setBrowserError] = useState('');
  const [hover, setHover] = useState<{
    item: Item;
    target: HTMLElement;
    point: { x: number; y: number };
  }>();
  const r = m.result,
    d = m.draft,
    c = m.catalog;
  const dirty = r && (r.draft !== d || r.league !== m.league);
  const groups = r && c ? groupPrices(r.listings, c) : [];
  const login = /授权|登录|401|403/.test(m.error);
  const identified = d && d.item.text.includes('--------') && !d.item.unidentified;
  return (
    <Card className="pc-card pc-results">
      <div className="pc-row">
        <ChartNoAxesCombined size={16} />
        <strong>{m.current?.name || '查价结果'}</strong>
        {m.current && <Favorite m={m} entry={m.current} />}
        {identified && (
          <Button
            className="pc-push"
            size="sm"
            variant="outline"
            onClick={() => preview({ text: previewText(d.item) })}
          >
            <Shirt />
            试穿原物品
          </Button>
        )}
      </div>
      {m.loading && (
        <div role="status" className="pc-row pc-loading">
          <LoaderCircle size={16} className="motion-safe:animate-spin" />
          {m.loading}…
          <Button size="sm" className="pc-push" variant="ghost" onClick={m.cancel}>
            取消
          </Button>
        </div>
      )}
      {m.error && (
        <div role="alert" className="pc-stack pc-warn">
          <div className="pc-row">
            <CircleAlert size={15} />
            {m.error}
          </div>
          <div className="pc-row">
            {login && auth && (
              <Button size="sm" variant="outline" onClick={auth.open}>
                {auth.pending ? '查看授权窗口' : '官方账号授权'}
              </Button>
            )}
            {m.source && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void m.lookup({ text: m.source }, d)}
              >
                重试
              </Button>
            )}
            {m.source && !d && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void m.lookup({ text: m.source }, undefined, true)}
              >
                更新目录并重试
              </Button>
            )}
          </div>
        </div>
      )}
      {m.currency && <UnitQuote data={m.currency} />}
      {!m.loading && !m.currency && !r && !m.error && (
        <div className="pc-blank">
          <span>
            <Search size={24} />
          </span>
          <strong>{d ? '检查词缀后查询' : '等待物品信息'}</strong>
          <p>
            悬停装备按 {m.key}，或在左侧粘贴物品文本。
            <br />
            首次按已识别词缀精准查询，随后可微调范围。
          </p>
        </div>
      )}
      {r && c && (
        <>
          <div className="pc-row pc-wrap">
            <Badge variant="secondary">{precision(r.draft)}</Badge>
            <small>
              {r.league} · {formatClock(r.at)}
            </small>
            <Button size="sm" className="pc-push" variant="outline" onClick={() => market(r.url)}>
              <ExternalLink />
              官方市集
            </Button>
            <MarketBrowserButton url={r.url} onError={setBrowserError} />
          </div>
          {browserError && (
            <div role="alert" className="pc-warn">
              {browserError}
            </div>
          )}
          {dirty && <div className="pc-row pc-warn">条件已修改，下方仍为上次查询结果。</div>}
          {r.total === 0 ? (
            <div className="pc-blank">
              <span>
                <ClipboardList size={22} />
              </span>
              <strong>当前条件没有匹配的挂单</strong>
              <p>试试放宽数值或关闭次要词缀，再按当前条件查价。</p>
            </div>
          ) : (
            <>
              <div className="pc-row">
                <strong>在售挂价</strong>
                <small>
                  匹配 {r.total} 件 · 已读取 {r.listings.length} 件
                </small>
              </div>
              {groups.map((g) => (
                <div key={g.id} className="pc-group">
                  <div className="pc-row">
                    <strong>{g.unit}</strong>
                    <small>
                      {g.count} 件{g.count < 3 ? ' · 样本偏少' : ''}
                    </small>
                  </div>
                  <div className="pc-metrics">
                    <div>
                      <small>最低</small>
                      <strong>{fmt(g.low)}</strong>
                    </div>
                    <div>
                      <small>样本中位数</small>
                      <strong>{fmt(g.median)}</strong>
                    </div>
                    <div>
                      <small>最高</small>
                      <strong>{fmt(g.high)}</strong>
                    </div>
                  </div>
                </div>
              ))}
              <small>
                {groups.length
                  ? '按价格升序取样，币种分别统计。中位数仅反映已读挂单，不代表实际成交价。'
                  : '已读取的挂单暂无有效报价。'}
              </small>
              <div className="pc-offers">
                {r.listings.map((row) => {
                  const item = itemData(row.item);
                  const unit = groups.find((g) => g.id === row.price?.currency)?.unit;
                  return (
                    <div key={row.id} className="pc-row pc-offer">
                      <div
                        className="pc-row pc-item"
                        onMouseEnter={(e) =>
                          setHover({
                            item,
                            target: e.currentTarget,
                            point: { x: e.clientX, y: e.clientY },
                          })
                        }
                        onMouseLeave={() => setHover(undefined)}
                      >
                        {item.icon && <img alt="" src={item.icon} />}
                        <div>
                          <strong>{item.name}</strong>
                          <small>
                            {item.baseType} {item.level && ' · ' + item.level + ' 级'}
                            {item.corrupted && ' · 已腐化'}
                          </small>
                        </div>
                      </div>
                      <b className="pc-push">
                        {row.price && unit ? fmt(row.price.amount) + ' ' + unit : '未标价'}
                      </b>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          preview({
                            offer: {
                              id: row.id,
                              league: r.league,
                              recordedAt: r.at,
                              marketUrl: r.url,
                              price: row.price && unit ? { ...row.price, label: unit } : undefined,
                            },
                          })
                        }
                      >
                        试穿
                        <ArrowUpRight />
                      </Button>
                    </div>
                  );
                })}
              </div>
              {r.offset < r.count && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!!m.loading || dirty}
                  onClick={() => void m.more()}
                >
                  加载更多挂单
                </Button>
              )}
              {hover && hover.target.isConnected && (
                <GameTip
                  item
                  hover
                  title={itemTitle(hover.item)}
                  tone={itemTone(hover.item)}
                  trigger={hover.target}
                  point={hover.point}
                  onClose={() => setHover(undefined)}
                >
                  <ItemTipContent item={hover.item} />
                </GameTip>
              )}
            </>
          )}
        </>
      )}
    </Card>
  );
}

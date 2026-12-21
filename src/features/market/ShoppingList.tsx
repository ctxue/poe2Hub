import { useState } from 'react';
import { Check, ClipboardList, ExternalLink, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui';
import { Sheet } from '../../components/ui/sheet';
import { formatStat } from '../characters/pobEngine';
import {
  planShoppingEntry,
  shoppingTotals,
  toggleShoppingPurchase,
  type ShoppingEntry,
} from './shoppingEntries';
import './shoppingList.css';

export function ShoppingList({
  open,
  close,
  entries,
  change,
  openMarket,
  t,
}: {
  open: boolean;
  close: () => void;
  entries: ShoppingEntry[];
  change: (update: (entries: ShoppingEntry[]) => ShoppingEntry[]) => void;
  openMarket?: (url: string) => void;
  t: (text: string) => string;
}) {
  const [selectedLeague, setSelectedLeague] = useState('');
  const leagues = [...new Set(entries.map((entry) => entry.league))];
  const league = leagues.includes(selectedLeague) ? selectedLeague : leagues[0];
  const rows = entries.filter((entry) => entry.league === league);
  const planned = rows.filter((entry) => entry.planned && !entry.bought);
  const bought = rows.filter((entry) => entry.bought);
  const { totals, unpriced } = shoppingTotals(rows);
  const slots = [...new Set(rows.map((entry) => entry.slot))];

  return (
    <Sheet
      title="换装清单"
      open={open}
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <div className="shopping-body">
        {leagues.length > 1 && (
          <label className="shopping-league">
            市集赛季
            <select value={league} onChange={(e) => setSelectedLeague(e.currentTarget.value)}>
              {leagues.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
        )}
        <section className="shopping-summary">
          <div className="shopping-summary-head">
            <span>{league || '待购'}</span>
            <span>
              待购 {planned.length} 件 · 已购 {bought.length} 件
            </span>
          </div>
          <div className="shopping-total" aria-live="polite">
            <span>待购参考总价</span>
            <strong>
              {totals.length
                ? totals.map((price) => `${formatStat(price.amount)} ${price.label}`).join(' + ')
                : planned.length
                  ? '暂无报价'
                  : '—'}
            </strong>
          </div>
          {unpriced > 0 && <small>{unpriced} 件暂无报价</small>}
        </section>
        {!rows.length && (
          <div className="shopping-empty">
            <ClipboardList size={28} />
            <strong>清单还是空的</strong>
            <p>在装备市集点击「加入清单」，或在换装预览里保存试算结果。</p>
          </div>
        )}
        {!!rows.length && (
          <p className="shopping-note">
            每个部位选一件计入预算。价格和属性变化为保存时的记录，购买前请核对挂单。
          </p>
        )}
        {slots.map((slot) => (
          <section key={slot} className="shopping-group">
            <h3>
              {t(slot)} <small>{rows.filter((entry) => entry.slot === slot).length} 件</small>
            </h3>
            {rows
              .filter((entry) => entry.slot === slot)
              .sort(
                (a, b) =>
                  Number(a.bought) - Number(b.bought) || Number(b.planned) - Number(a.planned),
              )
              .map((entry) => {
                const metrics = [
                  ['CombinedDPS', 'DPS'],
                  ['Life', '生命'],
                  ['EnergyShield', '护盾'],
                ] as const;
                return (
                  <article
                    key={entry.id}
                    className="shopping-card"
                    data-planned={entry.planned}
                    data-bought={entry.bought}
                  >
                    <header>
                      <span className="shopping-card-title">
                        <strong>{t(entry.name)}</strong>
                        <small>
                          {entry.bought ? '已购' : entry.planned ? '已列入预算' : '备选'}
                        </small>
                      </span>
                      <strong>
                        {entry.price
                          ? `${formatStat(entry.price.amount)} ${entry.price.label}`
                          : '未标价'}
                      </strong>
                    </header>
                    <div className="shopping-meta">
                      替换 {entry.replaced ? t(entry.replaced) : '空装备位'} ·{' '}
                      {new Date(entry.recordedAt).toLocaleString('zh-CN', { hour12: false })}
                    </div>
                    {!!entry.skill && (
                      <div className="shopping-meta">试算技能 · {t(entry.skill)}</div>
                    )}
                    <div className="shopping-stats">
                      {metrics.map(([key, label]) => {
                        const value = entry.stats[key];
                        if (!value) return null;
                        const difference = value.to - value.from;
                        return (
                          <span
                            key={key}
                            data-positive={difference > 0}
                            title={`${formatStat(value.from)} → ${formatStat(value.to)}`}
                          >
                            {label} {difference > 0 ? '+' : ''}
                            {formatStat(difference)}
                          </span>
                        );
                      })}
                    </div>
                    {entry.requirements.length > 0 && (
                      <small className="shopping-warning">{entry.requirements.join(' · ')}</small>
                    )}
                    {entry.partial && <small className="shopping-warning">部分效果待核实</small>}
                    <footer>
                      {openMarket && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openMarket(entry.marketUrl)}
                        >
                          <ExternalLink size={13} />
                          原市集结果
                        </Button>
                      )}
                      {openMarket && entry.repeatUrl && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => openMarket(entry.repeatUrl!)}
                        >
                          重跑筛选
                        </Button>
                      )}
                      {!entry.bought && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-pressed={entry.planned}
                          onClick={() => change((list) => planShoppingEntry(list, entry))}
                        >
                          {entry.planned ? '移出预算' : '计入预算'}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant={entry.bought ? 'outline' : 'secondary'}
                        onClick={() => change((list) => toggleShoppingPurchase(list, entry))}
                      >
                        {!entry.bought && <Check size={13} />}
                        {entry.bought ? '取消已购' : '标记已购'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={'移除 ' + entry.name}
                        onClick={() =>
                          change((list) =>
                            list.filter(
                              (item) => item.id !== entry.id || item.league !== entry.league,
                            ),
                          )
                        }
                      >
                        <Trash2 size={14} />
                      </Button>
                    </footer>
                  </article>
                );
              })}
          </section>
        ))}
      </div>
    </Sheet>
  );
}

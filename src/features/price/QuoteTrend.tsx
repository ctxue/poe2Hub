import { Graph } from '../currency/Currency';
import { HOUR, time, useRemoteTrend } from '../currency/data';
import { fmt, type CurrencyResult } from './market';

export default function QuoteTrend({ data }: { data: CurrencyResult }) {
  const { quote: q, unit } = data;
  const remote = useRemoteTrend(
    'poe2',
    JSON.stringify([q.item_name]),
    1,
    time(q.latest_datetime) || 1,
  );
  if (!remote) return <small>正在读取近 24 小时走势…</small>;
  if (remote.failed) return <small>{remote.error}</small>;
  const points = Object.entries(remote.history).filter(([key]) => key.endsWith('/' + q.item_name));
  if (points.length !== 1) return <small>未找到唯一的同类报价</small>;
  // Do not mix divine and exalted prices if the platform changes quotation units.
  const trend = points[0][1]
    .filter(
      ([t, , , inDivine]) => t >= Date.now() - 24 * HOUR && inDivine === (q.currency_unit === 'd'),
    )
    .map(([t, buy, sell]) => ({ t, buy: buy > 0 ? buy : null, sell: sell > 0 ? sell : null }));
  const prices = trend.flatMap((p) => (p.buy ? [p.buy] : []));
  if (prices.length < 2) return <small>近 24 小时暂无足够的同币种报价</small>;
  return (
    <div className="pc-stack">
      <div className="pc-row">
        <strong>近 24 小时</strong>
        <small>
          单件买一 {fmt(Math.min(...prices))} – {fmt(Math.max(...prices))} {unit}
        </small>
      </div>
      <Graph selected={[{ item_name: q.item_name, trend }]} days={1} unit={unit} />
    </div>
  );
}

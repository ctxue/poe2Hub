import { useState } from 'react';
import { ArrowUpRight, Search } from 'lucide-react';
import { Button, Input } from '../../components/ui';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/card';
import { SegmentedControl } from '../../components/ui/segmented-control';
import './tools.css';

const groups = [
  { value: '资料与攻略', entries: [
    ['wiki', 'PoE2 编年史', '中文装备、技能、词缀与机制数据库。', 'poe2db.tw'],
    ['community', '踩蘑菇资料站', '查找国服攻略、构筑与社区工具。', 'caimogu.cc'],
    ['poe2-wiki', 'Path of Exile 2 Wiki', '查阅英文游戏机制、任务和物品资料。', 'poe2wiki.net'],
    ['maxroll', 'Maxroll', '查看开荒路线、职业攻略和终局构筑。', 'maxroll.gg'],
    ['mobalytics', 'Mobalytics', '按职业和玩法查找构筑与升级指引。', 'mobalytics.gg'],
    ['official-poe2', 'Path of Exile 2 官网', '查看官方公告、版本更新和游戏动态。', 'pathofexile2.com'],
  ] },
  { value: '构筑与制作', entries: [
    ['pob', 'Path of Building 2', '离线规划装备、技能与天赋，模拟伤害和防御。', 'github.com'],
    ['pob-archives', 'PoB Archives', '按职业和技能浏览社区构筑及 PoB 导入码。', 'pobarchives.com'],
    ['craft-of-exile', 'Craft of Exile', '查询制作词缀、条件与成功概率。', 'craftofexile.com'],
    ['filterblade', 'FilterBlade', '设置拾取过滤器的严格度、颜色和声音。', 'filterblade.xyz'],
  ] },
  { value: '市集与行情', entries: [
    ['poecurrency', '国服通货行情', '查看国服通货价格、盘口和 API 文档。', 'poecurrency.top'],
    ['poe-ninja', 'poe.ninja', '浏览国际服通货和构筑统计。', 'poe.ninja'],
    ['poe2scout', 'PoE2Scout', '查看国际服物品报价与历史走势。', 'poe2scout.com'],
    ['exchange', 'Exiled Exchange 2', '查看游戏内查价工具和下载说明。', 'github.com'],
  ] },
] as const;

export function Tools({ open }: { open: (id: string) => void }) {
  const [category, setCategory] = useState('全部');
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const results = groups.flatMap(({ value, entries }) => {
    if (category !== '全部' && category !== value) return [];
    const matches = entries.filter((entry) => entry.slice(1).join(' ').toLowerCase().includes(term));
    return matches.length ? [{ value, matches }] : [];
  });
  return (
    <section className="tools-directory data-reveal">
      <header>
        <label><Search size={15} /><Input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="搜索工具" placeholder="搜索工具、用途或网站" /></label>
      </header>
      <SegmentedControl label="工具分类" value={category} onValueChange={setCategory}
        options={['全部', ...groups.map((group) => group.value)].map((value) => ({ value, label: value }))} />
      {results.map(({ value, matches }) => (
        <section key={value} aria-label={value}>
          <h2>{value}</h2>
          <div className="tools-cards">
            {matches.map(([id, name, description, host]) => (
              <Card className="tools-card" key={id}>
                <CardHeader className="tools-card-heading">
                  <CardTitle>{name}</CardTitle>
                  <CardDescription>{description}</CardDescription>
                </CardHeader>
                <CardContent className="tools-card-footer">
                  <small>{host}</small>
                  <Button variant="outline" size="sm" onClick={() => open(id)} aria-label={`打开${name}`}>打开 <ArrowUpRight size={13} /></Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      ))}
      {!results.length && <p role="status">没有匹配的工具</p>}
    </section>
  );
}

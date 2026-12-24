import {
  ClipboardPaste,
  ClipboardList,
  History,
  Keyboard,
  Monitor,
  ScanText,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '../../components/ui';
import { Card } from '../../components/ui/card';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { Select } from '../../components/ui/select';
import { Sheet } from '../../components/ui/sheet';
import { Switch } from '../../components/ui/switch';
import { Textarea } from '../../components/ui/textarea';
import { desktop } from '../../lib/desktop';
import { Filters } from './Filters';
import { Results, Favorite } from './Results';
import { usePriceCheck, type PriceModel } from './usePriceCheck';
import type { TryOn } from './preview';
import './price.css';

import { example } from './marketTip';

function HotkeyPicker({ model: m }: { model: PriceModel }) {
  const p = m.config;
  return (
    <label className="pc-row pc-hotkey">
      查价按键
      <Select
        value={String(p.key)}
        aria-label="查价快捷键"
        onChange={(e) => m.settings({ ...p, key: Number(e.target.value) })}
      >
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((k) => (
          <option key={k} value={k}>
            F{k}
          </option>
        ))}
      </Select>
    </label>
  );
}

function Shortcuts({ model: m }: { model: PriceModel }) {
  const p = m.config;
  return (
    <div className="pc-stack pc-settings">
      <div className="pc-row">
        <Keyboard size={16} />
        <strong>游戏内快捷查价</strong>
        <Switch
          className="pc-push"
          aria-label="游戏内快捷查价"
          disabled={!desktop}
          checked={p.enabled}
          onCheckedChange={(enabled) => m.settings({ ...p, enabled })}
        />
      </div>
      <p>仅在游戏处于前台时生效。请使用未绑定到游戏操作的按键，建议使用无边框窗口。</p>
      <HotkeyPicker model={m} />
      <p>
        按一次会向前台游戏发送 Ctrl +
        C，覆盖剪贴板并自动查价。按住顶部价格区域可拖动浮窗，修改词缀后可按新条件查询。
      </p>
      <label>
        浮窗停留
        <Select
          aria-label="浮窗停留"
          value={String(p.seconds)}
          onChange={(e) => m.settings({ ...p, seconds: Number(e.target.value) })}
        >
          {[3, 5, 8, 12].map((n) => (
            <option key={n} value={n}>
              {n} 秒
            </option>
          ))}
        </Select>
      </label>
      <div className="pc-row">
        <ScanText size={16} />
        <strong>未复制到物品时尝试地面识别</strong>

        <Switch
          className="pc-push"
          aria-label="地面识别"
          checked={p.ocr}
          disabled={!p.enabled}
          onCheckedChange={(ocr) => m.settings({ ...p, ocr })}
        />
      </div>
      <p>
        启用后，同一个按键在复制超时时读取一次鼠标附近的画面，由 Windows
        在本机识别。只查可见的通货名称、传奇名称或底材。未鉴定装备无法判断完整价值。
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={!desktop || m.previewing || !!m.loading}
        onClick={m.testTip}
      >
        <Monitor />
        {m.previewing ? '查询中…' : '预览浮窗'}
      </Button>
      <small>
        {m.draft
          ? '按当前装备条件自动查询市集。'
          : '预览将用示例鞋履的词缀查询实际挂单，不限数值。快捷键查价默认精准匹配。'}
      </small>
      <small>
        仅在按键时读取物品文本或局部画面。截图不保存、不上传。匹配条件发送到国服市集，通货使用当前赛季行情。
      </small>
    </div>
  );
}
function Collection({ model: m }: { model: PriceModel }) {
  const history = m.view === 'history';
  const list = history ? m.records : m.saved;
  const [confirm, setConfirm] = useState(false);
  return (
    <Card className="pc-card">
      <div className="pc-row">
        {history ? <History size={16} /> : <Star size={16} />}
        <strong>{list.length} 件物品</strong>
        <small>
          {history ? '仅保留本次运行的最近 50 件' : '物品信息保存在本机，重新查询获取最新挂价'}
        </small>
        {history && list.length > 0 && (
          <Button
            className="pc-push"
            variant="ghost"
            size="sm"
            onClick={() => {
              if (confirm) m.clearHistory();
              setConfirm(!confirm);
            }}
          >
            <Trash2 />
            {confirm ? '确认清空' : '清空记录'}
          </Button>
        )}
      </div>
      {!list.length && (
        <div className="pc-blank">
          {history ? '还没有查价记录' : '点击查价结果旁的星标收藏物品'}
        </div>
      )}
      {list.map((e) => (
        <div key={e.source} className="pc-row pc-offer">
          <Favorite m={m} entry={e} />
          <strong>{e.name}</strong>
          <small>{e.label}</small>
          <small className="pc-push">
            {new Date(e.at).toLocaleString('zh-CN', { hour12: false })}
          </small>
          <Button size="sm" variant="outline" onClick={() => void m.lookup({ text: e.source })}>
            <Search />
            重新查价
          </Button>
        </div>
      ))}
    </Card>
  );
}
function Entry({ model: m }: { model: PriceModel }) {
  const [editing, setEditing] = useState(false);
  const compact = (m.draft || m.currency) && !editing;
  useEffect(() => {
    if (m.current) setEditing(false);
  }, [m.current]);
  return (
    <Card className="pc-card">
      <div className="pc-row">
        <ClipboardList size={16} />
        <strong>物品信息</strong>
        {compact ? (
          <Button size="sm" className="pc-push" variant="ghost" onClick={() => setEditing(true)}>
            查看原文
          </Button>
        ) : (
          !m.source && (
            <Button
              size="sm"
              className="pc-push"
              variant="ghost"
              onClick={() => m.editSource(example)}
            >
              填入示例
            </Button>
          )
        )}
        {m.source && (
          <Button
            size="icon"
            variant="ghost"
            className={!compact ? 'pc-push' : ''}
            aria-label="清空物品"
            onClick={() => m.editSource('')}
          >
            <X />
          </Button>
        )}
      </div>
      {compact ? (
        <div className="pc-row">
          <strong>{m.current?.name}</strong>
          <Button
            size="sm"
            variant="outline"
            className="pc-push"
            disabled={!desktop}
            onClick={() => void m.lookup({})}
          >
            <ClipboardPaste />
            读取新物品
          </Button>
        </div>
      ) : (
        <>
          <Textarea
            aria-label="物品文本"
            maxLength={32768}
            rows={6}
            placeholder={'粘贴游戏内复制的完整装备信息\n也可以直接输入通货名或底材名'}
            value={m.source}
            onChange={(e) => m.editSource(e.target.value)}
            onKeyDown={(e) => {
              if (e.ctrlKey && e.key === 'Enter' && m.source.trim())
                void m.lookup({ text: m.source });
            }}
          />
          <div className="pc-row pc-buttons">
            <Button
              size="sm"
              variant="outline"
              disabled={!desktop}
              onClick={() => void m.lookup({})}
            >
              <ClipboardPaste />
              读取剪贴板
            </Button>
            <Button
              size="sm"
              disabled={!m.source.trim() || !!m.loading}
              onClick={() => void m.lookup({ text: m.source })}
            >
              <Search />
              精准查价
            </Button>
          </div>
        </>
      )}
      {m.draft && m.catalog && <Filters model={m} />}
    </Card>
  );
}

export default function PriceCheck({
  active,
  market,
  preview,
}: {
  active: boolean;
  market: (url: string) => void;
  preview: (item: TryOn) => void;
}) {
  const m = usePriceCheck();
  const [settings, setSettings] = useState(false);
  useEffect(() => {
    if (!active) setSettings(false);
  }, [active]);
  if (!active) return null;
  return (
    <section className="pc-page" aria-label="查价">
      <div className="pc-row pc-toolbar pc-wrap">
        <SegmentedControl
          value={m.view}
          onValueChange={m.setView}
          label="查价视图"
          options={[
            { value: 'check', label: '快捷查价' },
            { value: 'history', label: '查价记录' },
            { value: 'saved', label: '收藏物品' },
          ]}
        />
        <div className="pc-row pc-push">
          {m.catalog && !m.currency && (
            <Select
              aria-label="查价赛季"
              value={m.league}
              onChange={(e) => m.leagueChange(e.target.value)}
            >
              {!m.catalog.leagues.some((l) => l.id === m.league) && (
                <option value="">选择赛季</option>
              )}
              {m.catalog.leagues.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.text || l.id}
                </option>
              ))}
            </Select>
          )}
          <Button size="sm" variant="outline" onClick={() => setSettings(true)}>
            <SlidersHorizontal />
            快捷键设置
          </Button>
        </div>
      </div>
      {m.status && (
        <div role="alert" className="pc-warn">
          {m.status}
        </div>
      )}
      {m.view === 'check' ? (
        <div className="pc-columns">
          <div className="pc-stack">
            <Entry model={m} />
            <Card className="pc-card">
              <div className="pc-row">
                <Keyboard size={16} />
                <strong>游戏内查价</strong>
                <span className="pc-push">{m.config.enabled ? '已开启' : '未开启'}</span>
                <Switch
                  checked={m.config.enabled}
                  disabled={!desktop}
                  aria-label="启用游戏内查价"
                  onCheckedChange={(enabled) => m.settings({ ...m.config, enabled })}
                />
              </div>
              <HotkeyPicker model={m} />
              <p>
                悬停装备，等物品说明出现后按一次 <kbd>{m.key}</kbd>。自动复制并查价，会覆盖剪贴板。
              </p>
              <p>浮窗中可直接修改词缀，点击底部挂单查看装备属性。</p>
              <small>
                仅游戏前台生效，请选择游戏未使用的按键。{!desktop && ' 浏览器预览仅支持手动粘贴。'}
              </small>
            </Card>
          </div>
          <Results model={m} market={market} preview={preview} />
        </div>
      ) : (
        <Collection key={m.view} model={m} />
      )}
      <Sheet open={settings} onOpenChange={setSettings} title="查价快捷键">
        <Shortcuts model={m} />
        {m.status && (
          <div role="alert" className="pc-warn">
            {m.status}
          </div>
        )}
      </Sheet>
    </section>
  );
}

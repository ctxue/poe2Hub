import { useEngineVersion } from '../settings/EngineSettings';
import { Plans, type Restore } from './Plans';
import { makePlan, savePlan } from './archive';
import { ItemRollEditor } from './ItemRollEditor';
import { OwnedEquipment } from './OwnedEquipment';
import { DpsDetails } from './DpsDetails';
import { Select } from '../../components/ui/select';
import { SegmentedControl } from '../../components/ui/segmented-control';
import { SkillsPanel } from './SkillsPanel';
import type { CSSProperties } from 'react';
import { useOverlayAnchor } from '../../lib/useOverlayAnchor';
import { command } from '../../lib/desktop';
import { SimulationSettings } from './Simulation';
import { toast, messageAnchor } from '../../lib/message';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { PricePreview } from '../price/preview';
import { ClipboardList, ShoppingBag } from 'lucide-react';
import { FloatingPanel } from '../../components/ui/floating-panel';
import { Sheet } from '../../components/ui/sheet';
import { useMessage } from '../../lib/useMessage';
import { NativeTradePanel } from '../market/NativeTradePanel';
import { ShoppingList } from '../market/ShoppingList';
import {
  addShoppingEntry,
  type ShoppingOffer,
  type ShoppingEntry,
} from '../market/shoppingEntries';
import { Button, Input, Card } from '../../components/ui';
import { encodePobCode, withPobDisplay, type PobBuild } from './pob';
import { EquipmentBoard, inspectOnHover, type Inspect } from './Loadout';
import { GameTip } from './GameTip';
import { itemTone, ItemTipContent } from './ItemTipContent';
import type { Item } from './model';
import {
  displayedStats,
  engineItem,
  equipmentSlot,
  formatStat,
  pobAction,
  statLabels,
  groupSkillName,
  type EngineSnapshot,
  type ItemPreview,
} from './pobEngine';
import './pobWorkspace.css';
import { PobTree } from './PobTree';
import { PobConfig } from './PobConfig';
import { usePobLocale } from './pobLocale';
import { PobTipContent, localizedTipLines, type TipLine } from './PobTipContent';

export function PobWorkspace({
  build,
  restore,
  openMarketPage,
  active = true,
}: {
  restore?: Restore;
  openMarketPage?: (url: string) => void;
  build: PobBuild;
  active?: boolean;
}) {
  const game = build.game === 'PoE2' ? 'poe2' : 'poe1';
  const { t, ready: localeReady, error: localeError } = usePobLocale(game);
  const [state, setState] = useState<EngineSnapshot>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [art, setArt] = useState<Record<string, string>>({});
  const [treeVisited, setTreeVisited] = useState(false);
  const [tab, setTab] = useState('装备'),
    [slot, setSlot] = useState(''),
    [candidate, setCandidate] = useState('');
  const [preview, setPreview] = useState<ItemPreview>();
  const [addingGear, setAddingGear] = useState(false);
  const [marketOpen, setMarketOpen] = useState(false);
  const [ownedOpen, setOwnedOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(false);
  const [similarSearch, setSimilarSearch] = useState<{ key: number; item: Item }>();
  const [tradeDragging, setTradeDragging] = useState(false);
  const [pendingSlots, setPendingSlots] = useState<string[]>([]);
  const [tradeCandidate, setTradeCandidate] = useState<string>();
  const [tradeOffer, setTradeOffer] = useState<ShoppingOffer>();
  const [shoppingOpen, setShoppingOpen] = useState(false);
  const shoppingKey = JSON.stringify([
    'poehub-shopping-list',
    game,
    build.simulation ? 'simulation' : 'character',
    build.sourceCharacter?.name ||
      build.root.children.find((node) => node.tag === 'Build')?.attributes.name ||
      '',
  ]);
  const [shopping, setShopping] = useState<{ key: string; entries: ShoppingEntry[] }>();
  const shoppingEntries = shopping?.key === shoppingKey ? shopping.entries : [];
  const [floatingOpen, setFloatingOpen] = useState(false);
  const [exportCode, setExportCode] = useState('');
  const [skillTipVersion, setSkillTipVersion] = useState(0);
  const [tipTarget, setTip] = useState<{
    item: Item;
    revision: number | undefined;
    point: { x: number; y: number };
    trigger: HTMLElement;
  }>();
  const [tipDetails, setTipDetails] = useState<{
    target: NonNullable<typeof tipTarget>;
    revision: number;
    lines: TipLine[];
  }>();
  const tipRevision = state?.revision;
  const tip =
    active && tipTarget
      ? {
          ...tipTarget,
          lines:
            tipDetails?.target === tipTarget && tipDetails.revision === tipRevision
              ? tipDetails.lines
              : undefined,
        }
      : undefined;
  useMessage(error, `build-${game}-error`, active);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLElement>(null);
  const overlayAnchor = useOverlayAnchor(toolbarRef, workspaceRef, localeReady && active);
  useEffect(() => {
    if (!active || !localeReady) return;
    const owner = `workspace-${game}`;
    messageAnchor.set(owner, overlayAnchor.viewport);
    return () => messageAnchor.clear(owner);
  }, [active, localeReady, game, overlayAnchor.viewport]);
  const generation = useRef(0);
  const working = useRef(false);
  const latestState = useRef(state);
  latestState.current = state;
  const queued = useRef<{ action: string; params: Record<string, unknown> }[]>([]);
  useEffect(() => {
    if (!busy || !active || pendingSlots.length) return;
    const timer = setTimeout(() => toast.loading('正在计算…', { id: `calculation-${game}` }), 180);
    return () => {
      clearTimeout(timer);
      toast.dismiss(`calculation-${game}`);
    };
  }, [busy, active, game, pendingSlots.length]);
  const autosave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const initialItems = useRef(new Map<number, string>());
  function readShopping(): ShoppingEntry[] {
    try {
      const records = JSON.parse(localStorage.getItem(shoppingKey) ?? '[]');
      return Array.isArray(records) ? records : [];
    } catch {
      return [];
    }
  }
  useEffect(() => {
    setShopping({ key: shoppingKey, entries: readShopping() });
  }, [shoppingKey]);
  function changeShopping(update: (entries: ShoppingEntry[]) => ShoppingEntry[]) {
    try {
      const entries = update(readShopping());
      localStorage.setItem(shoppingKey, JSON.stringify(entries));
      setShopping({ key: shoppingKey, entries });
      return true;
    } catch {
      toast.error('换装清单保存失败');
      return false;
    }
  }
  function saveToShopping(offer: ShoppingOffer, result: ItemPreview, snapshot: EngineSnapshot) {
    const mainGroup = snapshot.skills.socketGroups.find((group) => group.isMainSkill);
    const skill = mainGroup ? groupSkillName(mainGroup) : '';
    if (changeShopping((entries) => addShoppingEntry(entries, offer, result, skill))) {
      toast.success('已保存到换装清单', {
        action: { label: '查看清单', onClick: () => setShoppingOpen(true) },
      });
    }
  }
  useEffect(() => {
    if (!active || tab !== '装备' || tradeDragging) {
      setTip(undefined);
      setTipDetails(undefined);
    }
  }, [active, tab, tradeDragging]);
  useEffect(() => {
    if (
      !active ||
      !tipTarget ||
      tipRevision === undefined ||
      (tipTarget.revision === tipRevision &&
        !tipTarget.item.mods.some((group) => group.label === 'PoB 物品原文'))
    )
      return;
    let cancelled = false;
    void pobAction<{ lines: TipLine[] }>(game, 'item_tooltip', {
      itemId: Number(tipTarget.item.id),
      revision: tipRevision,
    })
      .then(({ lines }) => {
        if (!cancelled) setTipDetails({ target: tipTarget, revision: tipRevision, lines });
      })
      .catch(() => {
        // Keep the item's local text visible if the native detail is unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [active, game, tipTarget, tipRevision]);
  useEffect(() => {
    const current = ++generation.current;
    working.current = false;
    queued.current = [];
    setPendingSlots([]);
    setTradeDragging(false);
    setBusy(true);
    setError('');
    setState(undefined);
    setPreview(undefined);
    setTradeOffer(undefined);
    setTradeCandidate(undefined);
    setCandidate('');
    setAddingGear(false);
    setExportCode('');
    setTip(undefined);
    setTab('装备');
    pobAction<EngineSnapshot>(game, 'load', {
      xml: build.xml,
      simulation: build.simulation,
      questPoints: build.questPoints,
      ascendancyPoints: build.ascendancyPoints,
    })
      .then((s) => {
        if (generation.current === current) {
          initialItems.current = new Map(s.items.items.map((i) => [i.id, i.raw]));
          setState(s);
          const visibleSlots = s.slots.slots.filter((x) => x.shown && !x.inactive);
          setSlot(visibleSlots.find((x) => x.itemId)?.slot ?? visibleSlots[0]?.slot ?? '');
        }
      })
      .catch((e) => {
        if (generation.current === current) setError(String(e));
      })
      .finally(() => {
        if (generation.current === current) setBusy(false);
      });
    fetch(`/pob/${game}-art.json`)
      .then((r) => (r.ok ? r.json() : {}))
      .then((a) => {
        if (generation.current === current) setArt(a);
      })
      .catch(() => {});
    return () => {
      clearTimeout(autosave.current);
      generation.current++;
    };
  }, [build, game]);
  async function act(action: string, params: Record<string, unknown> = {}) {
    if (!latestState.current) return;
    if (working.current && queued.current.length >= 20) {
      toast.warning('请等当前操作完成后再试');
      return;
    }
    // Show a dropped item immediately, even when its calculation is queued.
    if (action === 'trade_equip' && typeof params.slot === 'string') {
      const position = equipmentSlot(params.slot);
      setPendingSlots((slots) => [...slots, position]);
    }
    if (working.current) {
      queued.current.push({ action, params });
      return;
    }
    return runAction(action, params);
  }
  async function runAction(action: string, params: Record<string, unknown>) {
    const snapshot = latestState.current;
    if (!snapshot) return;
    working.current = true;
    const current = generation.current;
    setBusy(true);
    setError('');
    try {
      const exportXml = async (source: EngineSnapshot = snapshot) => {
        const saved = await pobAction<{ xml: string }>(game, 'export', {
          revision: source.revision,
        });
        const ids = new Set(
          source.items.items
            .filter((item) => initialItems.current.get(item.id) === item.raw)
            .map((item) => /^Unique ID:\s*(.+)$/m.exec(item.raw)?.[1].trim())
            .filter((id): id is string => Boolean(id)),
        );
        return withPobDisplay(saved.xml, build, ids);
      };
      if (action === 'archive') {
        const xml = await exportXml();
        await savePlan(makePlan(game, snapshot, String(params.name)), xml);
        toast.success('已保存到本机构筑存档');
      } else if (action === 'preview' || action === 'trade_preview') {
        const { offer, save, ...previewParams } = params;
        const result = await pobAction<ItemPreview>(game, action, {
          ...previewParams,
          revision: snapshot.revision,
        });
        if (current === generation.current) {
          setPreview(result);
          setTradeOffer(offer as ShoppingOffer | undefined);
          if (action === 'preview') setTradeCandidate(undefined);
          setSlot(result.slot);
          if (result.requirementsShort.length)
            toast.warning(`暂时无法穿戴。${result.requirementsShort.join(' ')}`, {
              id: 'equipment-preview',
            });
          else if (result.notCounted.length)
            toast.warning('部分词缀未计入，请展开 DPS 查看详情', { id: 'equipment-preview' });
          setAddingGear(false);
          setFloatingOpen(true);
          if (save && offer) saveToShopping(offer as ShoppingOffer, result, snapshot);
        }
      } else if (action === 'export_code') {
        const code = await encodePobCode(await exportXml());
        if (current === generation.current) {
          setMarketOpen(false);
          setExportCode(code);
        }
      } else if (action === 'export') {
        const xml = await exportXml();
        const path = await command<string | null>('save_pob_xml', { game, xml });
        if (path && current === generation.current)
          toast.success('已导出当前 XML', { description: path });
      } else {
        const s = await pobAction<EngineSnapshot>(game, action, {
          ...params,
          revision: snapshot.revision,
        });
        if (current === generation.current) {
          latestState.current = s;
          clearTimeout(autosave.current);
          autosave.current = setTimeout(() => {
            void exportXml(s)
              .then((xml) => {
                if (current === generation.current && s === latestState.current)
                  return savePlan(makePlan(game, s, '', true), xml);
              })
              .catch(() => {
                if (current === generation.current && s === latestState.current)
                  toast.warning('自动存档失败，请手动保存');
              });
          }, 1600);
          setState(s);
          setPreview(undefined);
          if (action === 'replace_gem') {
            const after = s.stats.stats;
            const hit = after.TriggerRateUnavailable === true;
            const metric = hit ? 'AverageHit' : 'CombinedDPS';
            const previous = snapshot.stats.stats;
            const sameGroup = snapshot.skills.mainSocketGroup === params.groupIndex;
            const from = sameGroup && hit === (previous.TriggerRateUnavailable === true)
              ? previous[metric] : undefined;
            const to = after[metric];
            const skill = typeof after.SelectedSkillName === 'string' ? t(after.SelectedSkillName) : '当前技能';
            const comparison = typeof from === 'number' && typeof to === 'number'
              ? `${formatStat(from)} → ${formatStat(to)}` : formatStat(to);
            toast.success(`${skill} · ${hit ? '平均击中伤害' : 'DPS'} ${comparison}`, { duration: 4000 });
          }
          if (action === 'trade_equip') {
            if (typeof params.slot === 'string') setSlot(params.slot);
            setTradeCandidate(undefined);
            setAddingGear(false);
            setFloatingOpen(false);
            const beforeStats = snapshot.stats.stats;
            const afterStats = s.stats.stats;
            const useAverageHit = afterStats.TriggerRateUnavailable === true;
            const key = useAverageHit ? 'AverageHit' : 'CombinedDPS';
            const label = useAverageHit ? '平均击中伤害' : 'DPS';
            const before = beforeStats[key];
            const after = afterStats[key];
            const comparable = beforeStats.SelectedSkillName === afterStats.SelectedSkillName &&
              useAverageHit === (beforeStats.TriggerRateUnavailable === true);
            const change =
              comparable && typeof before === 'number' && typeof after === 'number'
                ? before === after
                  ? `${label} ${formatStat(after)}（无变化）`
                  : `${label} ${formatStat(before)} → ${formatStat(after)}`
                : typeof after === 'number'
                  ? `${label} ${formatStat(after)}`
                  : '暂无伤害数据';
            toast.success(`已穿戴 · ${change}`, { duration: 3000 });
          }
          setExportCode('');
          if (action !== 'edit_roll') setTip(undefined);
        }
      }
    } catch (e) {
      if (current === generation.current) setError(String(e));
    } finally {
      if (current === generation.current) {
        working.current = false;
        // Equip requests finish in order. Repeated drops on one slot keep its mask up.
        if (action === 'trade_equip') setPendingSlots((slots) => slots.slice(1));
        const next = queued.current.shift();
        if (next) void runAction(next.action, next.params);
        else setBusy(false);
      }
    }
  }
  const selectedEngine = useEngineVersion();
  const migrationAttempt = useRef('');
  useEffect(() => {
    if (!active || !state || busy || !selectedEngine || game !== 'poe2') return;
    if (state.engineVersion === selectedEngine) {
      migrationAttempt.current = '';
      return;
    }
    const key = `${state.revision}:${selectedEngine}`;
    if (migrationAttempt.current === key) return;
    migrationAttempt.current = key;
    void act('reload_engine');
  }, [active, state, busy, selectedEngine, game]);
  function previewTrade(
    id: string,
    target: string,
    autoSlot = false,
    offer?: ShoppingOffer,
    save = false,
  ) {
    if (working.current || !state) return;
    setTradeCandidate(id);
    setSlot(target);
    setCandidate('');
    setPreview(undefined);
    setTradeOffer(undefined);
    setFloatingOpen(true);
    void act('trade_preview', { listingId: id, slot: target, autoSlot, offer, save });
  }
  const check = useContext(PricePreview);
  useEffect(() => {
    if (!check || !active || !state || busy || !slot || working.current) return;
    check.consume();
    setTab('装备');
    setMarketOpen(false);
    setOwnedOpen(false);
    setShoppingOpen(false);
    setPreview(undefined);
    if ('offer' in check.pending) {
      const { offer } = check.pending;
      previewTrade(offer.id, slot, true, offer);
    } else {
      const { text } = check.pending;
      setCandidate(text);
      setTradeCandidate(undefined);
      setTradeOffer(undefined);
      void act('preview', { text, slot, autoSlot: true });
    }
  }, [active, check, state, busy, slot]);
  const inspect: Inspect = (item, event) => {
    if (!active || tab !== '装备' || tradeDragging) return;
    const trigger = event.currentTarget;
    if (tipTarget?.trigger === trigger && tipTarget.item.id === item.id) return;
    setEditingItem(false);
    setSkillTipVersion((version) => version + 1);
    const box = trigger.getBoundingClientRect();
    const point =
      'clientX' in event
        ? { x: event.clientX, y: event.clientY }
        : { x: box.right, y: box.top };
    setTip({ item, revision: tipRevision, point, trigger });
  };
  const ownedItems = useMemo(() =>
    state?.items.items.map((i) => {
      const slot = state.slots.slots.find(
        (slot) => slot.itemId === i.id && slot.shown && !slot.inactive,
      ) || { slot: 'Inventory', itemId: i.id, shown: true, inactive: false };
      const current = engineItem(i, slot, art);
      const sourceId = /^Unique ID:\s*(.+)$/m.exec(i.raw)?.[1].trim();
      const original =
        sourceId && initialItems.current.get(i.id) === i.raw
          ? [
              ...(build.sourceItems || []),
              ...(build.sourceCharacter?.equipment || []),
              ...(build.sourceCharacter?.jewels.map((j) => j.item) || []),
            ].find((item) => item.id === sourceId)
          : undefined;
      return original
        ? { ...original, id: current.id, slot: current.slot, icon: original.icon || current.icon }
        : { ...current, name: t(current.name), baseType: t(current.baseType) };
    }) || [],
    [state?.items, state?.slots, art, build, t],
  );
  const treeJewels = useMemo(() => Object.fromEntries(
    (state?.slots.slots || []).flatMap((slot) => {
      if (!slot.nodeId || !slot.itemId || slot.inactive) return [];
      const item = ownedItems.find((entry) => entry.id === String(slot.itemId));
      return item ? [[String(slot.nodeId), item]] : [];
    }),
  ), [ownedItems, state?.slots]);
  const equippedIds = new Set(
    state?.slots.slots
      .filter((slot) => slot.itemId && slot.shown && !slot.inactive)
      .map((slot) => String(slot.itemId)) || [],
  );
  const items = ownedItems.filter((item) => equippedIds.has(item.id));
  const damageStats = state ? displayedStats(state, preview) : {};
  const skillName =
    typeof damageStats.SelectedSkillName === 'string' ? t(damageStats.SelectedSkillName) : '';
  const triggerRateUnavailable = damageStats.TriggerRateUnavailable === true;
  const damageKey = triggerRateUnavailable ? 'AverageHit' : 'CombinedDPS';
  const canCompare =
    preview &&
    preview.before?.SelectedSkillName === damageStats.SelectedSkillName &&
    triggerRateUnavailable === (preview.before?.TriggerRateUnavailable === true);
  const damageDelta = canCompare ? preview.delta[damageKey] : undefined;
  if (!localeReady)
    return (
      <div>
        <p role="status">
          {localeError ? `中文词典加载失败：${localeError}` : '正在加载中文词典…'}
        </p>
      </div>
    );
  return (
    <div
      className={`pob-calculator ${marketOpen && tab === '装备' ? 'market-is-open' : ''}`}
      aria-busy={busy}
      ref={workspaceRef}
      style={{ '--overlay-top': `${overlayAnchor.local}px` } as CSSProperties}
    >
      <header className="pob-calc-toolbar" ref={toolbarRef}>
        <SegmentedControl
          className="character-tabs"
          label="构筑内容"
          value={tab}
          options={['装备', '天赋', '配置'].map((value) => ({ value, label: value }))}
          onValueChange={(value) => {
            setError('');
            if (value === '天赋') setTreeVisited(true);
            setTab(value);
          }}
        />
        {state?.simulation && (
          <SimulationSettings game={game} state={state} busy={false} act={act} />
        )}
        <span>
          {state
            ? `${t(state.build.className)} · ${t(state.build.ascendClassName || '')} · Lv. ${state.build.level}`
            : busy
              ? '正在启动 PoB 计算引擎…'
              : ''}
        </span>
        {restore && (
          <Plans
            game={game}
            state={state}
            restore={restore}
            active={active}
            busy={busy}
            save={(name) => void act('archive', { name })}
          />
        )}
        {game === 'poe2' && (
          <Button size="sm" variant="outline" onClick={() => setShoppingOpen(true)}>
            <ClipboardList size={14} />
            换装清单{shoppingEntries.length ? ` · ${shoppingEntries.length}` : ''}
          </Button>
        )}
        <Button variant="outline" disabled={!state} onClick={() => void act('reset')}>
          {build.simulation ? '重置模拟' : '恢复导入构筑'}
        </Button>
        <Button variant="outline" disabled={!state || busy} onClick={() => void act('export')}>
          导出当前 XML
        </Button>
        <Button variant="outline" disabled={!state} onClick={() => void act('export_code')}>
          生成 PoB 码
        </Button>
        {build.warnings && build.warnings.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              toast.warning('导入提醒', {
                id: 'import-notes',
                description: build.warnings?.join('\n'),
                duration: 10000,
              })
            }
          >
            导入提醒 · {build.warnings.length} 项
          </Button>
        )}
      </header>
      <div className="pob-calc-body">
        {state && (
          <>
            <div className="pob-calculation-settings data-reveal">
              <label>
                计算技能
                <Select
                  disabled={!state.skills.socketGroups.length}
                  value={state.skills.socketGroups.length ? state.skills.mainSocketGroup : 'none'}
                  onChange={(e) => void act('main_skill', { index: Number(e.target.value) })}
                >
                  {!state.skills.socketGroups.length && <option value="none">暂无技能</option>}
                  {state.skills.socketGroups.map((g) => (
                    <option key={g.index} value={g.index}>
                      {t(groupSkillName(g))}
                      {g.slot ? ` · ${t(g.slot)}` : ''}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                计算武器组
                <Select
                  value={state.slots.weaponSet ?? (state.slots.useSecondWeaponSet ? 2 : 1)}
                  onChange={(e) => void act('weapon_set', { set: Number(e.target.value) })}
                >
                  <option value={1}>武器 I</option>
                  <option value={2}>武器 II</option>
                  {state.slots.weaponSetCount === 3 && <option value={3}>武器 III</option>}
                </Select>
              </label>
              {(state.skills.socketGroups.find((g) => g.isMainSkill)?.skills?.length || 0) > 1 && (
                <label>
                  组内技能
                  <Select
                    value={state.skills.socketGroups.find((g) => g.isMainSkill)?.mainActiveSkill}
                    onChange={(e) =>
                      void act('active_skill', {
                        groupIndex: state.skills.mainSocketGroup,
                        index: Number(e.target.value),
                      })
                    }
                  >
                    {state.skills.socketGroups
                      .find((g) => g.isMainSkill)
                      ?.skills?.map((s) => (
                        <option key={s.index} value={s.index}>
                          {t(s.name)}
                        </option>
                      ))}
                  </Select>
                </label>
              )}
              <div className="equipment-tools" inert={tab !== '装备'}>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setOwnedOpen(true);
                    setMarketOpen(false);
                  }}
                >
                  本地装备 · {ownedItems.length}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setOwnedOpen(false);
                    setMarketOpen(!marketOpen);
                  }}
                  aria-expanded={marketOpen}
                >
                  <ShoppingBag size={14} />
                  市集
                </Button>
              </div>
            </div>
            <div
              className={`pob-build-columns ${tab === '天赋' ? 'is-tree' : ''} ${tab === '装备' ? `has-trade ${marketOpen ? '' : 'trade-collapsed'}` : ''}`}
            >
              <div
                className={`pob-build-content equipment-layout ${tab === '装备' ? 'equipment-with-skills' : ''}`}
              >
                {tab === '装备' && (
                  <div className="equipment-left-column data-reveal">
                    {addingGear && (
                      <div className="simulation-gear">
                        <strong>添加装备 · {t(slot)}</strong>
                        <textarea
                          autoFocus
                          rows={5}
                          placeholder="粘贴游戏复制的物品文本或 PoB 英文物品文本"
                          aria-label="模拟装备文本"
                          maxLength={131072}
                          value={candidate}
                          onChange={(e) => setCandidate(e.target.value)}
                        />
                        <div>
                          <Button
                            disabled={busy || !candidate.trim()}
                            onClick={() => void act('preview', { text: candidate, slot })}
                          >
                            试算装备
                          </Button>
                          <Button variant="ghost" onClick={() => setAddingGear(false)}>
                            取消
                          </Button>
                        </div>
                      </div>
                    )}
                    <EquipmentBoard
                      onEmpty={
                        state.simulation
                          ? (position) => {
                              const target = state.slots.slots.find(
                                (s) => s.shown && !s.inactive && equipmentSlot(s.slot) === position,
                              );
                              if (!target) return toast.warning('该部位当前不可用');
                              setSlot(target.slot);
                              setTradeCandidate(undefined);
                              setPreview(undefined);
                              setCandidate('');
                              setAddingGear(true);
                            }
                          : undefined
                      }
                      game={game}
                      tradeDragging={tradeDragging}
                      pendingSlots={pendingSlots}
                      weaponSetCount={state.slots.weaponSetCount}
                      weaponSet={state.slots.weaponSet ?? (state.slots.useSecondWeaponSet ? 2 : 1)}
                      onWeaponSet={(set) => void act('weapon_set', { set })}
                      items={items.filter((i) => !i.slot.startsWith('Jewel'))}
                      selected={tip?.item}
                      onInspect={inspect}
                      onDismiss={() => setTip(undefined)}
                    />
                    <section>
                      <h3>珠宝</h3>
                      <div className="pob-jewel-row">
                        {items
                          .filter((i) => i.slot.startsWith('Jewel'))
                          .map((i) => (
                            <button
                              key={`${i.slot}-${i.id}`}
                              {...inspectOnHover(inspect, i, '珠宝')}
                            >
                              {i.icon && <img src={i.icon} alt="" />}
                              <span>{t(i.name)}</span>
                            </button>
                          ))}
                      </div>
                    </section>
                  </div>
                )}
                {tab === '装备' && (
                  <SkillsPanel
                    game={game}
                    state={state}
                    build={build}
                    art={art}
                    busy={false}
                    act={act}
                    active={active}
                    dismissToken={skillTipVersion}
                    onInspect={() => setTip(undefined)}
                  />
                )}
                {treeVisited && (
                  <div className="pob-tree-slot" hidden={tab !== '天赋'}>
                    <PobTree
                      t={t}
                      jewels={treeJewels}
                      game={game}
                      state={state}
                      busy={busy}
                      act={act}
                      active={tab === '天赋' && active}
                    />
                  </div>
                )}
                {tab === '配置' && <PobConfig game={game} state={state} busy={busy} act={act} />}
              </div>
              <Sheet
                keepMounted
                open={marketOpen && tab === '装备' && active}
                onOpenChange={setMarketOpen}
                title="装备市集"
              >
                {tab === '装备' && (
                  <NativeTradePanel
                    game={game}
                    open={marketOpen && active}
                    onOpenChange={setMarketOpen}
                    slots={state.slots.slots
                      .filter((s) => s.shown && !s.inactive)
                      .map((s) => ({ id: s.slot, label: t(s.slot) }))}
                    slot={slot}
                    onSlotChange={(value) => {
                      setSlot(value);
                      setPreview(undefined);
                    }}
                    onPreview={previewTrade}
                    onOpenOfficial={openMarketPage}
                    onEquip={(id, target) => {
                      setPreview(undefined);
                      setTradeCandidate(undefined);
                      setFloatingOpen(false);
                      void act('trade_equip', { listingId: id, slot: target });
                    }}
                    onDragging={setTradeDragging}
                    busy={busy}
                    selectedId={tradeCandidate}
                    similarSearch={similarSearch}
                    preferredLeague={build.sourceCharacter?.league}
                    manual={
                      <>
                        {' '}
                        <Card
                          title="换装预览"
                          description="粘贴游戏复制的物品文本或 PoB 英文物品文本"
                        >
                          <div className="pob-side-body">
                            <label>
                              替换部位
                              <Select
                                value={slot}

                                onChange={(e) => {
                                  setSlot(e.target.value);
                                  setPreview(undefined);
                                }}
                              >
                                {state.slots.slots
                                  .filter((s) => s.shown && !s.inactive)
                                  .map((s) => (
                                    <option key={s.slot} value={s.slot}>
                                      {t(s.slot)}
                                    </option>
                                  ))}
                              </Select>
                            </label>
                            <textarea
                              aria-label="待替换装备文本"
                              rows={9}
                              maxLength={131072}
                              value={candidate}
                              onChange={(e) => {
                                setCandidate(e.target.value);
                                setTradeCandidate(undefined);
                                setPreview(undefined);
                              }}
                            />
                            <Button
                              disabled={!candidate.trim() || !slot}
                              onClick={() => {
                                setTradeCandidate(undefined);
                                void act('preview', { text: candidate, slot });
                              }}
                            >
                              计算替换差值
                            </Button>
                          </div>
                        </Card>
                      </>
                    }
                  />
                )}
              </Sheet>
            </div>
          </>
        )}
      </div>
      {active && state && (
        <FloatingPanel
          className="pob-dps-floating"
          layout="bottom"
          open={floatingOpen && active}
          onOpenChange={setFloatingOpen}
          summary={
            <>
              <span title={skillName || undefined}>
                {skillName && `${skillName} · `}
                {triggerRateUnavailable ? '平均击中' : preview ? '替换后 DPS' : 'DPS'}
                <strong>{formatStat(damageStats[damageKey])}</strong>
              </span>
              <span className="dps-bottom-metrics">
                {['TotalDPS', 'Life', 'Mana', 'EnergyShield', 'TotalEHP', 'CritChance'].map(
                  (key) => (
                    <span key={key}>
                      <small>{statLabels[key]}</small>
                      <b>
                        {key === 'TotalDPS' && triggerRateUnavailable
                          ? '未建模'
                          : formatStat(damageStats[key], key)}
                      </b>
                    </span>
                  ),
                )}
              </span>
              {canCompare && (
                <span
                  className={
                    (damageDelta?.to ?? 0) >= (damageDelta?.from ?? 0) ? 'positive' : 'negative'
                  }
                >
                  {damageDelta
                    ? `${damageDelta.to > damageDelta.from ? '+' : ''}${formatStat(damageDelta.to - damageDelta.from)}`
                    : '伤害无变化'}
                </span>
              )}
            </>
          }
        >
          <DpsDetails
            state={state}
            preview={preview}
            error={error}
            t={t}
            onCancel={() => {
              setPreview(undefined);
              setTradeCandidate(undefined);
              setTradeOffer(undefined);
            }}
            onSaveToList={
              preview && tradeOffer && tradeOffer.id === tradeCandidate
                ? () => saveToShopping(tradeOffer, preview, state)
                : undefined
            }
            onApply={() =>
              void act(
                tradeCandidate ? 'trade_equip' : 'equip',
                tradeCandidate ? { listingId: tradeCandidate, slot } : { text: candidate, slot },
              )
            }
          />
        </FloatingPanel>
      )}
      <ShoppingList
        open={shoppingOpen && active}
        close={() => setShoppingOpen(false)}
        entries={shoppingEntries}
        change={changeShopping}
        openMarket={openMarketPage}
        t={t}
      />
      <Sheet
        title="当前方案 PoB 码"
        open={Boolean(exportCode) && active}
        onOpenChange={(open) => {
          if (!open) setExportCode('');
        }}
      >
        <div className="simulation-form">
          <Input
            readOnly
            aria-label="当前方案 PoB 码"
            value={exportCode}
            onFocus={(e) => e.target.select()}
          />
          <Button
            variant="outline"
            onClick={() =>
              void navigator.clipboard
                .writeText(exportCode)
                .catch(() => setError('请选中左侧导入码并手动复制'))
            }
          >
            复制
          </Button>
          <Button variant="ghost" onClick={() => setExportCode('')}>
            关闭
          </Button>
        </div>
      </Sheet>
      <OwnedEquipment
        open={ownedOpen && active}
        onOpenChange={(open) => {
          setOwnedOpen(open);
          if (!open) setTip(undefined);
        }}
        items={ownedItems}
        equipped={equippedIds}
        onInspect={inspect}
        onEquip={(id) => {
          setTip(undefined);
          void act('equip_owned', { itemId: id });
        }}
      />
      {tip && (
        <GameTip
          title={tip.item.name}
          tone={itemTone(tip.item)}
          item
          hover
          point={tip.point}
          trigger={tip.trigger}
          onClose={() => setTip(undefined)}
        >
          <div className="equipment-tip-actions">
            <Button
              size="sm"
              variant={editingItem ? 'secondary' : 'outline'}
              onClick={() => setEditingItem(!editingItem)}
            >
              {editingItem ? '返回属性' : '编辑数值'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSimilarSearch({
                  key: Date.now(),
                  item: {
                    ...tip.item,
                    mods: tip.lines
                      ? [
                          {
                            label: '装备词缀',
                            lines: localizedTipLines(tip.lines, t)
                              .filter((l) => !l.sep)
                              .map((l) => t(l.text)),
                          },
                        ]
                      : tip.item.mods.map((g) => ({ ...g, lines: g.lines.map(t) })),
                    baseType: t(tip.item.baseType),
                  },
                });
                setMarketOpen(true);
                setOwnedOpen(false);
                setTip(undefined);
              }}
            >
              按词条查找同款
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const target = state?.slots.slots.find(
                  (s) => String(s.itemId) === tip.item.id && s.shown && !s.inactive,
                );
                if (target) {
                  setTip(undefined);
                  void act('unequip', { slot: target.slot });
                } else {
                  setTip(undefined);
                  void act('equip_owned', { itemId: Number(tip.item.id) });
                }
              }}
            >
              {equippedIds.has(tip.item.id) ? '卸下装备' : '穿戴装备'}
            </Button>
          </div>
          {editingItem && state ? (
            <ItemRollEditor
              game={game}
              itemId={Number(tip.item.id)}
              revision={state.revision}
              t={t}
              act={act}
              onDone={() => setEditingItem(false)}
            />
          ) : tip.lines ? (
            <PobTipContent lines={tip.lines} t={t} title={tip.item.name} />
          ) : (
            <ItemTipContent item={tip.item} />
          )}
        </GameTip>
      )}
    </div>
  );
}

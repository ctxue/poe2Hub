import { Button } from '../../components/ui';
import {
  damageRanges,
  displayedStats,
  formatStat,
  statLabels,
  type EngineSnapshot,
  type ItemPreview,
} from './pobEngine';
import type { Translate } from './pobLocale';
const groups: Record<string, string[]> = {
  伤害: ['AverageHit', 'TotalDPS', 'Speed', 'CritChance', 'CritMultiplier'],
  生存: ['Life', 'Mana', 'Spirit', 'EnergyShield', 'TotalEHP', 'EffectiveMovementSpeedMod'],
  防御: ['Armour', 'Evasion', 'FireResist', 'ColdResist', 'LightningResist', 'ChaosResist'],
  属性: ['Str', 'Dex', 'Int'],
};
export function DpsDetails({
  state,
  preview,
  error,
  t,
  onCancel,
  onApply,
  onSaveToList,
}: {
  state: EngineSnapshot;
  preview?: ItemPreview;
  error: string;
  t: Translate;
  onCancel: () => void;
  onApply: () => void;
  onSaveToList?: () => void;
}) {
  const stats = displayedStats(state, preview);
  const triggerRateUnavailable = stats.TriggerRateUnavailable === true;
  const damageKeys = triggerRateUnavailable
    ? ['AverageHit', 'TotalDPS', 'IgniteDPS', 'CritChance']
    : groups.伤害;
  const notes = [
    ...(triggerRateUnavailable
      ? ['PoB 未算出实际触发频率，持续击中 DPS 未知。点燃 DPS 是单个点燃生效时的伤害。']
      : []),
    ...(error ? [error] : []),
    ...(preview?.requirementsShort.length ? preview.requirementsShort : []),
    ...(preview?.warnings || []),
    ...(preview?.notCounted || []),
    ...(state.sidebar.notCounted?.count
      ? [`有 ${state.sidebar.notCounted.count} 条效果尚未被引擎完整识别，当前结果可能不完整`]
      : []),
    ...state.sidebar.warnings.map(t),
  ];
  const title = preview
    ? `${t(preview.replaces || '空槽位')} → ${t(preview.item)}`
    : '按当前技能、武器组和战斗配置计算';
  return (
    <section className="dps-details" aria-label="计算数据详情">
      <header>
        <p title={title}>{title}</p>
        <small>PoB {state.engineVersion} · 天赋 {state.build.treeVersion?.replace('_', '.')}</small>
      </header>
      <p className="text-xs text-muted-foreground">
        {state.sidebar.notCounted?.count || 0} 条效果未完整识别 · {state.sidebar.warnings.length} 条引擎提示
        {triggerRateUnavailable && ' · 触发频率未知'}
      </p>
      <dl className="pob-stats">
        {[...damageKeys, ...groups.生存, ...groups.防御, ...groups.属性].map((key) => (
          <div key={key}>
            <dt>{statLabels[key]}</dt>
            <dd>
              {key === 'TotalDPS' && triggerRateUnavailable
                ? '未建模'
                : formatStat(stats[key], key)}
            </dd>
          </div>
        ))}
      </dl>
      {triggerRateUnavailable && (
        <details className="dps-unsupported-details">
          <summary>查看非暴击击中范围（当前战斗配置）</summary>
          <p className="text-xs text-muted-foreground">
        {state.sidebar.notCounted?.count || 0} 条效果未完整识别 · {state.sidebar.warnings.length} 条引擎提示
        {triggerRateUnavailable && ' · 触发频率未知'}
      </p>
      <dl className="pob-stats">
            {damageRanges.map(([type, label]) => {
              const max = stats[`${type}Max`];
              if (typeof max !== 'number' || max <= 0) return null;
              return (
                <div key={type}>
                  <dt>{label}</dt>
                  <dd>
                    {formatStat(stats[`${type}Min`])} – {formatStat(max)}
                  </dd>
                </div>
              );
            })}
          </dl>
        </details>
      )}
      {notes.length > 0 && (
        <div className="dps-all-notes" aria-label="计算提醒">
          {notes.map((note, index) => (
            <p key={index}>{note}</p>
          ))}
        </div>
      )}
      {!!state.sidebar.notCounted?.count && (
        <details className="dps-unsupported-details">
          <summary>查看未完整识别的效果及来源</summary>
          <p>
            这些效果不等于全部影响当前技能伤害。涉及的条件与机制未被完整处理时，不能把当前 DPS
            当作完整实战结果。
          </p>
          {state.sidebar.notCounted.items.map((item) => (
            <section key={item.slot}>
              <strong>
                {t(item.slot)} · {t(item.name)}
              </strong>
              {item.lines.map((line, i) => (
                <p key={i}>{t(line)}</p>
              ))}
            </section>
          ))}
          {state.sidebar.notCounted.nodes.map((node) => (
            <section key={node.id}>
              <strong>
                {t(node.name)} · #{node.id}
              </strong>
              {node.lines.map((line, i) => (
                <p key={i}>{t(line)}</p>
              ))}
            </section>
          ))}
        </details>
      )}
      {preview && (
        <footer>
          <span className="pob-preview-warning">
            {preview.requirementsShort.length
              ? `${preview.requirementsShort.length} 项穿戴条件未满足`
              : '临时预览，尚未应用'}
          </span>
          <Button size="sm" variant="outline" onClick={onCancel}>
            取消预览
          </Button>
          {onSaveToList && (
            <Button size="sm" variant="outline" onClick={onSaveToList}>
              加入清单
            </Button>
          )}
          <Button size="sm" disabled={preview.requirementsShort.length > 0} onClick={onApply}>
            应用到临时构筑
          </Button>
        </footer>
      )}
    </section>
  );
}

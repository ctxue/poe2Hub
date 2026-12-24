import { useSyncExternalStore } from 'react';
import { Cpu } from 'lucide-react';
import { command, desktop } from '../../lib/desktop';
import { Button } from '../../components/ui';
import { Switch } from '../../components/ui/switch';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '../../components/ui/card';

type Info = { season:{tree:string;locale:string;bridge:string}; current: string; previous?: string; tree: string; latest?: string; notes: string };
const key = 'poe2hub.engine.';
let state = {
  info: undefined as Info | undefined,
  busy: '',
  message: '',
  error: '',
  checked: globalThis.localStorage?.getItem(key + 'checked') || '',
  auto: globalThis.localStorage?.getItem(key + 'auto') === 'true',
  check: globalThis.localStorage?.getItem(key + 'check') !== 'false',
};
const listeners = new Set<() => void>();
function update(p: Partial<typeof state>) {
  state = { ...state, ...p };
  listeners.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const actions = {
  status: '读取版本',
  check: '检查更新',
  install: '下载并验证',
  verify: '校验引擎',
  rollback: '回退版本',
};
async function run(action: keyof typeof actions) {
  if (state.busy) return;
  update({ busy: actions[action], error: '', message: '' });
  const timer =
    action === 'install'
      ? setInterval(() => {
          void command<{ done: number; total: number }>('engine_update', { action: 'progress' })
            .then(({ done, total }) => {
              if (state.busy && total)
                update({ busy: done === total ? '运行兼容性测试' : `同步文件 ${done} / ${total}` });
            })
            .catch(() => {});
        }, 600)
      : undefined;
  try {
    const info = await command<Info>('engine_update', { action });
    const online = action === 'check' || action === 'install';
    if (online) {
      const checked = new Date().toLocaleString('zh-CN');
      localStorage.setItem(key + 'checked', checked);
      update({ checked });
    }
    if (action === 'rollback') {
      localStorage.setItem(key + 'auto', 'false');
      update({ auto: false });
    }
    const changed = state.info && state.info.current !== info.current;
    update({
      info: online ? info : { ...info, latest: state.info?.latest, notes: state.info?.notes || '' },
      message: changed
        ? '版本已切换。返回角色页后将用新引擎重算，若构筑不兼容则保留原计算会话。'
        : action === 'verify'
          ? '启动、技能、装备和天赋测试通过'
          : online && info.current === info.latest
            ? '已是最新正式版'
            : '',
    });
  } catch (e) {
    update({ error: String(e) });
  } finally {
    clearInterval(timer);
    update({ busy: '' });
  }
}
let started = false;
export async function initEngine() {
  if (started || !desktop) return;
  started = true;
  await run('status');
  if (state.check) await run(state.auto ? 'install' : 'check');
}
export function useEngineVersion() {
  return useSyncExternalStore(
    subscribe,
    () => state.info?.current,
    () => undefined,
  );
}
export function EngineSettings() {
  const { info, busy, error, message, checked, auto, check } = useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
  return (
    <Card className="settings-appearance mt-4">
      <CardHeader className="settings-appearance-heading flex-row items-start gap-3 space-y-0">
        <Cpu size={19} />
        <div>
          <CardTitle>计算引擎</CardTitle>
          <CardDescription>Path of Building Community · PoE2</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4 text-xs">
        <div className="flex flex-wrap gap-5">
          <strong>已选 v{info?.current || '—'}</strong>
          <span>最新 {info?.latest || '未检查'}</span>
          <span>天赋树 {info?.tree.replace('_', '.') || '—'}</span>
          <span>上次检查 {checked || '—'}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!!busy || (info?.current === info?.latest && !!info)}
            onClick={() => run('install')}
          >
            独立更新引擎
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('check')}>
            检查更新
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('verify')}>
            重新校验
          </Button>
          {info?.previous && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('rollback')}>
              切换至 v{info.previous}
            </Button>
          )}
        </div>
        {(busy || error || message) && (
          <p role="status" className={error ? 'text-red-400' : 'text-muted-foreground'}>
            {busy ? busy + '…' : error || message}
          </p>
        )}
        {info?.notes && (
          <details>
            <summary className="cursor-pointer">查看上游更新日志</summary>
            <div className="max-h-48 overflow-auto whitespace-pre-wrap break-all py-2">
              {info.notes}
            </div>
          </details>
        )}
        <label className="flex items-center justify-between">
          启动时检查正式版
          <Switch
            checked={check}
            onCheckedChange={(v) => {
              localStorage.setItem(key + 'check', String(v));
              update({ check: v });
            }}
          />
        </label>
        <label className="flex items-center justify-between">
          自动下载并启用通过本机测试的正式版
          <Switch
            disabled={!check}
            checked={auto}
            onCheckedChange={(v) => {
              localStorage.setItem(key + 'auto', String(v));
              update({ auto: v });
            }}
          />
        </label>
        {info && <details>
          <summary className="cursor-pointer">赛季与适配数据 · {info.season.tree.replace('_','.')}</summary>
          <div className="grid gap-2 py-3 text-muted-foreground">
            <span>本地图集 {info.season.tree.replace('_','.')} · 国服词典 {info.season.locale.slice(0,8)} · PoB 桥接 {info.season.bridge.slice(0,8)}</span>
            {info.tree!==info.season.tree && <span className="text-amber-400">引擎和本地图集版本不同，新赛季贴图及国服词条可能不完整。</span>}
          </div>
        </details>}
        <div className="grid gap-1 text-muted-foreground leading-relaxed">
          <p>
            引擎更新直接从 GitHub 下载并运行上游 Lua
            代码，包含技能、装备、词缀与天赋计算数据。失败时保留原版本。
          </p>
          <p>
            国服翻译、分享接口、天赋图集和过滤器适配随应用更新。市集与通货赛季由各自的数据源提供。
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

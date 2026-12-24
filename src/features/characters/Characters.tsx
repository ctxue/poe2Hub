import { createPortal } from 'react-dom';
import { SimulationCreator } from './Simulation';
import { useMessage } from '../../lib/useMessage';
import { decodePobCode, parsePobXml, importKind, MAX_POB_INPUT, type PobBuild } from './pob';
import { Plans } from './Plans';
import { PobViewer } from './PobViewer';
import { pobAction } from './pobEngine';
import { useContext, useRef, useState } from 'react';
import { PricePreview } from '../price/preview';
import { FlaskConical, ArrowLeft, UserRound } from 'lucide-react';
import { Button, Input } from '../../components/ui';
import { command } from '../../lib/desktop';
import type { SearchEquipment } from '../market/search';
import { parseCharacter } from './model';

export function Characters({
  toolbar,
  modeToolbar,
  active,
  game = 'poe2',
  openMarketPage,
}: {
  toolbar: HTMLDivElement | null;
  modeToolbar: HTMLDivElement | null;
  game?: 'poe1' | 'poe2';
  active: boolean;
  onSearch: (item: SearchEquipment) => void;
  openMarketPage: (url: string) => void;
}) {
  const [links, setLinks] = useState({ poe1: '', poe2: localStorage.getItem('role-share') || '' });
  const link = links[game];
  const [builds, setBuilds] = useState<Partial<Record<'poe1' | 'poe2', PobBuild>>>({});
  const [simulations, setSimulations] = useState<typeof builds>({});
  const [modes, setModes] = useState({ poe1: false, poe2: false });
  const [reselect, setReselect] = useState({ poe1: false, poe2: false });
  const choosing = reselect[game];
  const choose = (value: boolean) => setReselect((prev) => ({ ...prev, [game]: value }));
  const simulating = modes[game];
  const setMode = (value: boolean) => setModes((prev) => ({ ...prev, [game]: value }));
  function restore(build: PobBuild) {
    const setter = build.simulation ? setSimulations : setBuilds;
    setter((prev) => ({ ...prev, [game]: build }));
    setMode(!!build.simulation);
    choose(false);
    setError('');
    if (!build.simulation) setLinks((prev) => ({ ...prev, [game]: '' }));
  }
  const pob = simulating ? simulations[game] : builds[game];
  const check = useContext(PricePreview);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState({ poe1: '', poe2: '' });
  const error = errors[game];
  const setError = (value: string) => setErrors((previous) => ({ ...previous, [game]: value }));

  useMessage(error, `import-${game}`, active);
  const importing = useRef(false);
  async function importShare() {
    if (importing.current) return;
    importing.current = true;
    setPending(true);
    setError('');
    const destination = game;
    try {
      const source = /^https:\/\/pobb\.in\//i.test(link.trim())
        ? await command<string>('engine_update', { action: 'share', url: link.trim() })
        : link;
      if (source !== link || importKind(source) === 'pob') {
        const build = parsePobXml(await decodePobCode(source));
        const expected = destination === 'poe1' ? 'PoE1' : 'PoE2';
        if (build.game !== expected)
          throw new Error(`此码属于 ${build.game}，请在系统菜单切换至对应游戏后导入`);
        setBuilds((previous) => ({ ...previous, [destination]: build }));
        return;
      }
      if (destination !== 'poe2')
        throw new Error('PoE1 目前支持 PoB 导入码；WeGame 角色分享链接请在 PoE2 模式导入');
      const snapshot = await command<unknown>('read_role', { input: link.trim() });
      const result = parseCharacter(snapshot);
      try {
        localStorage.setItem('role-share', link.trim());
      } catch {
        /* Import still works without storage. */
      }
      try {
        const converted = await pobAction<{
          xml: string;
          warnings: string[];
          skillNames: string[][];
        }>('poe2', 'wegame', {
          snapshot,
        });
        const build = parsePobXml(converted.xml);
        build.warnings = converted.warnings;
        build.sourceCharacter = result;
        build.gemSources = {};
        converted.skillNames.forEach((names, index) =>
          names.forEach((name, gem) => {
            const item = gem === 0 ? result.skills[index] : result.skills[index]?.socketed[gem - 1];
            if (item) build.gemSources![name.replace(/ Support$/, '').toLowerCase()] = item;
          }),
        );
        setBuilds((previous) => ({ ...previous, poe2: build }));
      } catch (error) {
        setBuilds((previous) => ({ ...previous, poe2: undefined }));
        setError(`分享快照已读取，计算转换失败：${String(error)}`);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      importing.current = false;
      setPending(false);
    }
  }
  return (
    <section className="characters-workspace" hidden={!active} aria-busy={pending}>
      {modeToolbar &&
        createPortal(
          <>
            <div className="simulation-bar" inert={!active || !simulating}>
              <span>
                <FlaskConical size={15} />
                模拟模式
              </span>
              <div className="toolbar-optional" inert={!pob}>
                <div>
                  <Button variant="ghost" size="sm" onClick={() => choose(!choosing)}>
                    {choosing ? '取消' : '更换职业'}
                  </Button>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  choose(false);
                  setMode(false);
                }}
              >
                <ArrowLeft size={14} />
                返回普通模式
              </Button>
            </div>
            <Button
              type="button"
              variant="outline"
              className="simulation-entry"
              inert={!active || simulating}
              disabled={pending}
              onClick={() => setMode(true)}
            >
              <FlaskConical size={14} /> 模拟模式
            </Button>
          </>,
          modeToolbar,
        )}
      {toolbar &&
        createPortal(
          <form
            className="character-import"
            inert={!active || simulating}
            onSubmit={(event) => {
              event.preventDefault();
              if (active && !simulating) void importShare();
            }}
          >
            <div className="input-row">
              <label htmlFor="role-share">链接 / PoB 码</label>
              <Input
                id="role-share"
                value={link}
                onChange={(event) =>
                  setLinks((previous) => ({ ...previous, [game]: event.target.value }))
                }
                disabled={pending}
                placeholder={
                  game === 'poe1' ? '粘贴 PoE1 PoB 导入码' : '粘贴 WeGame、pobb.in 链接或 PoE2 构筑码'
                }
                maxLength={MAX_POB_INPUT}
                required
              />
              <Button disabled={pending || !link.trim()}>{pending ? '读取中…' : '导入'}</Button>
            </div>
          </form>,
          toolbar,
        )}
      {(['poe1', 'poe2'] as const).map((mode) => (
        <SimulationCreator
          key={mode}
          game={mode}
          open={active && game === mode && simulating && (!simulations[mode] || choosing)}
          replacing={Boolean(simulations[mode])}
          onCreate={(build) => {
            setSimulations((prev) => ({ ...prev, [mode]: build }));
            choose(false);
          }}
        />
      ))}
      {[builds, simulations].map((collection, index) =>
        Object.entries(collection).map(([mode, build]) => {
          const visible =
            game === mode && simulating === (index === 1) && !(simulating && choosing);
          return (
            build && (
              <div
                key={mode}
                className="pob-workspace-slot"
                hidden={!visible}
                inert={pending || !visible}
              >
                <PobViewer
                  restore={restore}
                  build={build}
                  active={visible && active}
                  openMarketPage={openMarketPage}
                />
              </div>
            )
          );
        }),
      )}
      {!simulating && !pending && !pob && (
        <div className="character-empty">
          <UserRound size={32} />
          {check && <div role="status">导入构筑或新建模拟后，将自动预览刚才的物品。
            <Button variant="ghost" size="sm" onClick={check.consume}>取消试穿</Button>
          </div>}
          <h2>{game === 'poe1' ? '导入 PoE1 构筑' : '导入角色或构筑'}</h2>
          <p>粘贴{game === 'poe2' ? '分享链接或 ' : ''}PoB 码，查看全部导入数据。</p>
          <Plans game={game} active={active} restore={restore} />
        </div>
      )}
    </section>
  );
}

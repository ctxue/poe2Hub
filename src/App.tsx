import { initEngine } from './features/settings/EngineSettings';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Filter, Minus, Square, Copy, X, RefreshCw, ScanSearch } from 'lucide-react';
import { PricePreview, type TryOn } from './features/price/preview';
import { shortcutsEnabled } from './features/price/usePriceCheck';
import { useMessage } from './lib/useMessage';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ChartNoAxesCombined } from 'lucide-react';
import { listen } from '@tauri-apps/api/event';
import { equipmentSearchUrl, type SearchEquipment } from './features/market/search';
import { FileInput, LogIn, Settings as SettingsIcon, ShoppingBag, UserRound, Wrench } from 'lucide-react';
import { Button } from './components/ui';
import { observeResizeMotion } from './lib/resizeMotion';
import { command, desktop, type SessionStatus } from './lib/desktop';
import { AlertService } from './features/currency/alerts';
import { AccountMenu } from './features/account/AccountMenu';
import { MarketLogin } from './features/account/MarketLogin';
import { toast } from './lib/message';
import { EmbeddedPanel } from './features/market/EmbeddedPanel';
import { Settings } from './features/settings/Settings';
import { applyAppearance, readAppearance } from './lib/appearance';
const Currency = lazy(() => import('./features/currency/Currency'));
const Loot = lazy(() => import('./features/loot/Loot'));
const PriceCheck = lazy(() => import('./features/price/PriceCheck'));
const Characters = lazy(() => import('./features/characters/Characters').then(({ Characters }) => ({ default: Characters })));
const Tools = lazy(() => import('./features/tools/Tools').then(({ Tools }) => ({ default: Tools })));
let sessionRequest: Promise<SessionStatus> | undefined;
function restoreSession() {
  return sessionRequest ??= command<SessionStatus>('session_status', { restoreSession: true })
    .finally(() => { sessionRequest = undefined; });
}
const pages = [
  { id: 'currency', title: '通货', icon: ChartNoAxesCombined },
  { id: 'characters', title: '角色', icon: UserRound },
  { id: 'market', title: '市集', icon: ShoppingBag },
  { id: 'price', title: '查价', icon: ScanSearch },
  { id: 'loot', title: '过滤', icon: Filter },
  { id: 'tools', title: '工具', icon: Wrench },
] as const;
function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  const win = getCurrentWindow();
  useEffect(() => {
    let mounted = true;
    const sync = async () => {
      const value = await win.isMaximized();
      if (mounted) setMaximized(value);
    };
    void sync();
    const stop = win.onResized(sync);
    return () => {
      mounted = false;
      void stop.then((fn) => fn());
    };
  }, []);
  return (
    <div className="window-actions">
      <button title="最小化" aria-label="最小化" onClick={() => void win.minimize()}>
        <Minus size={15} />
      </button>
      <button
        title={maximized ? '还原' : '最大化'}
        aria-label={maximized ? '还原' : '最大化'}
        onClick={() => void win.toggleMaximize()}
      >
        {maximized ? <Copy size={13} /> : <Square size={12} />}
      </button>
      <button title="关闭" aria-label="关闭" onClick={() => void win.close()}>
        <X size={16} />
      </button>
    </div>
  );
}

export function App() {
  useEffect(() => { void initEngine(); }, []);
  const [appearance, setAppearance] = useState(readAppearance);
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const [modeToolbar, setModeToolbar] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = document.getElementById('root');
    if (root) return observeResizeMotion(root);
  }, []);
  const game = 'poe2';
  const [page, setCurrentPage] = useState<(typeof pages)[number]['id'] | 'settings'>(pages[0].id);
  const [charactersVisited, setCharactersVisited] = useState(false);
  const [priceVisited, setPriceVisited] = useState(shortcutsEnabled);
  const [tryOn, setTryOn] = useState<TryOn>();
  function setPage(next: typeof page) {
    if (next === 'characters') setCharactersVisited(true);
    else setTryOn(undefined);
    if (next === 'price') setPriceVisited(true);
    setCurrentPage(next);
  }
  const [account, setAccount] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(desktop);
  useEffect(() => {
    if (!desktop) return;
    let mounted = true;
    void restoreSession().then(
      (status) => {
        if (mounted && status.authenticated) setAccount(status.accountName);
      },
      () => {},
    ).finally(() => {
      if (mounted) setRestoring(false);
    });
    return () => { mounted = false; };
  }, []);
  const [pending, setPending] = useState<'login' | 'market' | null>(null);
  const [loginVersion, setLoginVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loginDelayed, setLoginDelayed] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  useEffect(() => {
    if (!desktop) return;
    const unlisten = listen('market-login-required', () => {
      setAccount(null);
      setPending(null);
      setError('');
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  const [marketDestination, setMarketDestination] = useState<string>();
  useEffect(() => {
    if (!desktop || !pending) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const revision = generation.current;
    async function poll() {
      try {
        const status = await command<SessionStatus>('session_status', { finishLogin: true });
        if (cancelled || generation.current !== revision) return;
        if (status.authenticated && status.accountName) {
          setAccount(status.accountName);
          if (pending === 'login') setPage(pages[0].id);
          else toast.success('官方账号已登录');
          setLoginVersion((v) => v + 1);
          setPending(null);
          setError('');
          return;
        }
        if (status.windowClosed) {
          setPending(null);
          setError('登录窗口已关闭，未确认登录，请重新授权');
          return;
        }
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
      if (!cancelled) timer = setTimeout(() => void poll(), 1500);
    }
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pending]);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setLoginDelayed(true), 90000);
    return () => clearTimeout(timer);
  }, [pending]);
  async function run(job: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await job();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  useMessage(error, 'app-error');
  function startLogin(source: 'login' | 'market') {
    void run(async () => {
      await command('open_destination', { target: pending ? 'login' : source });
      if (!pending) {
        setLoginDelayed(false);
        setPending(source);
      }
    });
  }
  const [offline, setOffline] = useState(false);
  const needsLogin = !account && !offline;
  const showLogin = needsLogin && page !== 'settings';
  const settingsButton = (
    <Button variant="ghost" size="icon" className="sidebar-settings" title="设置" aria-label="设置"
      aria-current={page === 'settings' ? 'page' : undefined} onClick={() => setPage('settings')}>
      <SettingsIcon size={18} />
    </Button>
  );
  const loginScreen = (
    <div className="login-screen">
      {settingsButton}
      <section className="login-box">
        <h1>poeHub</h1>
        <p>使用官方账号继续</p>
        <Button
          disabled={busy}
          aria-describedby="login-privacy"
          onClick={() => startLogin('login')}
        >
          <LogIn size={16} />
          {pending ? '查看登录窗口' : '官方账号登录'}
        </Button>
        <div className="login-privacy" id="login-privacy">
          <Button
            variant="outline"
            className="guest-import"
            onClick={() => {
              setPage('characters');
              setOffline(true);
            }}
          >
            <FileInput size={16} /> 无需登录，直接导入构筑
          </Button>
          <p>
            登录在腾讯官方页面完成。poeHub 不读取你的账号密码，也不向自建服务器上传账号或角色数据。
          </p>
          <details>
            <summary>登录与隐私说明</summary>
            <p>
              为确认登录状态和访问官方市集，应用会在本机读取、使用官方登录会话与账号昵称。登录会话由本机
              WebView 保存。
            </p>
            <p>
              角色数据仅在你主动导入分享链接后向 WeGame
              请求。你可以在账号菜单中退出登录并清除官方登录会话。
            </p>
          </details>
        </div>
        {pending && (
          <small role="status">
            {loginDelayed
              ? '尚未收到登录结果，请检查官方窗口中的手机确认、安全验证或二维码过期提示。'
              : '请在官方窗口完成登录，成功后将自动进入应用。'}
          </small>
        )}
      </section>
    </div>
  );
  return (
    <>
      <header className="desktop-bar" data-tauri-drag-region="deep">
        <div className="desktop-bar-start">
          <div className="desktop-brand">
            <img src="/brand/32x32.png" alt="" draggable={false} />
            poe2Hub
          </div>
          <div className="toolbar-tools mode-toolbar" ref={setModeToolbar} />
        </div>
        <div className="toolbar-tools" ref={setToolbar} />
        {desktop && <WindowControls />}
      </header>
      <AlertService game={game} />
      {restoring ? (
        <div className="login-screen">
          <span className="inline-flex items-center gap-2" role="status">
            <RefreshCw className="motion-safe:animate-spin" size={18} aria-hidden="true" />
            正在检查登录状态…
          </span>
        </div>
      ) : showLogin && loginScreen}
      <div className="app" hidden={restoring || showLogin}>
        <aside className="app-sidebar">
          <nav aria-label="主导航">
            {pages.map((p) => (
              <Button
                variant="ghost"
                disabled={needsLogin || !account && (p.id === 'market' || p.id === 'tools')}
                key={p.id}
                className={page === p.id ? 'active' : ''}
                aria-current={page === p.id ? 'page' : undefined}
                onClick={() => {
                  setError('');
                  setPage(p.id);
                }}
              >
                <p.icon size={19} />
                {p.title}
              </Button>
            ))}
          </nav>
          <div className="sidebar-bottom">
          {account ? (
            <AccountMenu
              name={account}
              busy={busy}
              logout={() =>
                void run(async () => {
                  generation.current++;
                  setPending(null);
                  await command('logout');
                  setAccount(null);
                })
              }
            />
          ) : (
            <button
              className="offline-avatar sidebar-login"
              title="官方账号登录"
              aria-label={page === 'settings' && needsLogin ? '返回登录页' : undefined}
              onClick={() => {
                setOffline(false);
                if (page === 'settings') setPage('currency');
              }}
            >
              <LogIn size={16} />
              <span>登录</span>
            </button>
          )}
          {settingsButton}
          </div>
        </aside>
        <main>
          <div
            className={`content ${page === 'market' ? 'market-content' : page === 'characters' ? 'characters-content' : ''}`}
          >
            <MarketLogin.Provider
              value={{
                open: () => startLogin('market'),
                pending: !!pending,
                completed: loginVersion,
              }}
            >
              {charactersVisited && <Suspense fallback={page === 'characters' ? <p role="status">正在加载角色工作区…</p> : null}>
              <PricePreview.Provider value={tryOn ? { pending: tryOn, consume: () => setTryOn(undefined) } : null}>
              <Characters
                toolbar={toolbar}
                modeToolbar={modeToolbar}
                active={!restoring && !needsLogin && page === 'characters'}
                game={game}
                openMarketPage={(url) => {
                  setMarketDestination(url);
                  setPage('market');
                }}
                onSearch={(item: SearchEquipment) => {
                  setMarketDestination(equipmentSearchUrl(item));
                  setPage('market');
                }}
              />
              </PricePreview.Provider>
              </Suspense>}
              {!restoring && !needsLogin && priceVisited && (
                <Suspense fallback={page === 'price' ? <p role="status">正在加载查价…</p> : null}>
                  <PriceCheck
                    active={page === 'price'}
                    market={(url) => {
                      if (!account) { startLogin('market'); return; }
                      setMarketDestination(url);
                      setPage('market');
                    }}
                    preview={(item) => {
                      setTryOn(item);
                      setPage('characters');
                    }}
                  />
                </Suspense>
              )}
            </MarketLogin.Provider>
            {!restoring && !needsLogin && page === 'currency' && (
              <Suspense fallback={<p>正在加载图表…</p>}>
                <Currency key={game} game={game} />
              </Suspense>
            )}
            {!restoring && !needsLogin && page === 'market' && (
              <EmbeddedPanel target="market" destination={marketDestination} onError={setError} />
            )}
            {!restoring && !needsLogin && page === 'loot' && (
              <Suspense fallback={<p role="status">正在加载过滤器…</p>}><Loot /></Suspense>
            )}
            {!restoring && !needsLogin && page === 'tools' && (
              <Suspense fallback={<p role="status">正在加载工具…</p>}><Tools
                open={(target) =>
                  void run(async () => {
                    await command('open_destination', { target });
                  })
                }
              /></Suspense>
            )}
            {!restoring && page === 'settings' && (
              <Settings appearance={appearance} onAppearanceChange={(next) => {
                setAppearance(next);
                applyAppearance(next, true);
              }} />
            )}
          </div>
        </main>
      </div>
    </>
  );
}

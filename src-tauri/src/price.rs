use serde::{Deserialize, Serialize};
use std::sync::{mpsc, Mutex};
use tauri::Manager;

#[cfg(windows)]
mod platform;

#[derive(Default)]
pub struct PriceState {
    worker: Mutex<Option<mpsc::Sender<Action>>>,
    ready: Mutex<Option<mpsc::SyncSender<()>>>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    enabled: bool,
    key: u32,
    ocr: bool,
    seconds: u64,
}

#[derive(Serialize, Deserialize)]
pub struct Tip {
    item: String,
    value: String,
    detail: String,
    hint: String,
    note: String,
    loading: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    market: Option<TipMarket>,
}

#[derive(Serialize, Deserialize)]
struct TipMarket {
    url: String,
    listings: Vec<serde_json::Value>,
    draft: serde_json::Value,
    league: String,
}

// The overlay has no general navigation or system opener permission.
fn price_url(raw: &str) -> Result<url::Url, String> {
    let url = super::market::parse(raw)?;
    let parts: Vec<_> = url.path().split('/').collect();
    let valid = match parts.as_slice() {
        ["", "trade2", ""] => true,
        ["", "trade2", "search", "poe2", league, id] => {
            !league.is_empty()
                && !id.is_empty()
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        }
        _ => false,
    };
    if !valid || url.query().is_some() || url.fragment().is_some() {
        return Err("仅支持国服市集首页或查价结果页".into());
    }
    Ok(url)
}

#[tauri::command]
pub async fn price_market(window: tauri::Webview, url: String) -> Result<(), String> {
    if !is_tip(window.label()) {
        super::authorize(&window)?;
    }
    let url = price_url(&url)?;
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
        .map_err(|_| "无法打开默认浏览器，请检查浏览器设置".to_string())?;

    Ok(())
}

#[tauri::command]
pub fn price_resize(window: tauri::Webview, height: i32) -> Result<(), String> {
    if !is_tip(window.label()) || height <= 0 {
        return Err("Invalid overlay size".into());
    }
    #[cfg(windows)]
    {
        let hwnd = window.window().hwnd().map_err(|_| "Missing overlay")?;
        platform::resize(hwnd.0, height);
    }
    Ok(())
}

#[tauri::command]
pub fn price_drag(window: tauri::Webview, offset_x: i32, offset_y: i32) -> Result<(), String> {
    if !is_tip(window.label()) {
        return Err("仅查价浮窗可用".into());
    }
    #[cfg(windows)]
    {
        let view = window.window();
        let hwnd = view.hwnd().map_err(|_| "浮窗不可用")?;
        let (x, y) = platform::drag_position(hwnd.0, offset_x, offset_y)?;
        view.set_position(tauri::PhysicalPosition::new(x, y))
            .map_err(|_| "浮窗移动失败".into())
    }
    #[cfg(not(windows))]
    Err("仅支持 Windows".into())
}

#[tauri::command]
pub fn price_dismiss(window: tauri::Webview) -> Result<(), String> {
    if !is_tip(window.label()) {
        return Err("仅查价浮窗可用".into());
    }
    dispatch(
        window.app_handle(),
        Action::Dismiss(window.label().to_owned()),
    )
}

pub(super) fn is_tip(label: &str) -> bool {
    label == TIP
        || label
            .strip_prefix("price-tip-")
            .is_some_and(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
}

#[tauri::command]
pub async fn price_pin(window: tauri::Webview) -> Result<(), String> {
    if !is_tip(window.label()) {
        return Err("Invalid window".into());
    }
    let (tx, rx) = mpsc::channel();
    dispatch(
        window.app_handle(),
        Action::Pin(window.label().to_owned(), tx),
    )?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv().map_err(|_| "Overlay unavailable".to_string())
    })
    .await
    .map_err(|e| e.to_string())??
}

enum Action {
    Dismiss(String),
    Pin(String, mpsc::Sender<Result<(), String>>),
    Configure(Settings, mpsc::Sender<Result<bool, String>>),
    Present(u64, Tip),
    Test(Tip, u64),
}

pub(crate) const TIP: &str = "price-tip";

#[tauri::command]
pub fn price_ready(
    window: tauri::Webview,
    state: tauri::State<'_, PriceState>,
) -> Result<(), String> {
    if !is_tip(window.label()) {
        return Err("仅查价浮窗可用".into());
    }
    if let Some(tx) = state.ready.lock().map_err(|_| "浮窗初始化失败")?.take() {
        let _ = tx.try_send(());
    }
    Ok(())
}

#[cfg(windows)]
fn window_for_tip(app: &tauri::AppHandle, label: &str) -> Result<tauri::WebviewWindow, String> {
    if let Some(view) = app.get_webview_window(label) {
        return Ok(view);
    }
    let (ready, loaded) = mpsc::sync_channel(1);
    *app.state::<PriceState>()
        .ready
        .lock()
        .map_err(|_| "浮窗初始化失败")? = Some(ready);
    let view = tauri::WebviewWindowBuilder::new(
        app,
        label,
        tauri::WebviewUrl::App("price-tip.html".into()),
    )
    .visible(false)
    .focused(false)
    .title("查价")
    .decorations(false)
    .resizable(false)
    .inner_size(336., 120.)
    .always_on_top(true)
    .skip_taskbar(true)
    .transparent(true)
    .shadow(false)
    .on_navigation(|u| {
        u.path() == "/price-tip.html"
            && matches!(
                u.host_str(),
                Some("tauri.localhost" | "127.0.0.1" | "localhost")
            )
    })
    .build()
    .map_err(|_| "无法创建查价浮窗")?;
    // Wait for the actual renderer, not just WebView2's navigation completion.
    // This runs on a blocking worker, never the UI/event-loop thread.
    if loaded
        .recv_timeout(std::time::Duration::from_secs(6))
        .is_err()
    {
        let _ = view.destroy();
        return Err("浮窗加载超时，请重试".into());
    }
    Ok(view)
}

fn dispatch(app: &tauri::AppHandle, action: Action) -> Result<(), String> {
    #[cfg(windows)]
    {
        let state = app.state::<PriceState>();
        let mut worker = state.worker.lock().map_err(|_| "快捷键服务不可用")?;
        if worker.is_none() {
            if matches!(&action, Action::Configure(s, _) if !s.enabled) {
                if let Action::Configure(_, reply) = action {
                    let _ = reply.send(Ok(false));
                }
                return Ok(());
            }
            let view = window_for_tip(app, TIP)?;
            let (tx, rx) = mpsc::channel();
            let handle = app.clone();
            std::thread::Builder::new()
                .name("price-hotkeys".into())
                .spawn(move || platform::run(handle, view, rx))
                .map_err(|_| "无法启动快捷键服务")?;
            *worker = Some(tx);
        }
        worker
            .as_ref()
            .unwrap()
            .send(action)
            .map_err(|_| "查价服务已退出，请重启应用".into())
    }
    #[cfg(not(windows))]
    {
        let _ = (app, action);
        Err("快捷查价仅支持 Windows".into())
    }
}

#[tauri::command]
pub async fn price_configure(
    app: tauri::AppHandle,
    window: tauri::Webview,
    settings: Settings,
) -> Result<bool, String> {
    super::authorize(&window)?;
    if !(1..=11).contains(&settings.key) || !(3..=15).contains(&settings.seconds) {
        return Err("请选择有效的快捷键和浮窗时间".into());
    }
    let (tx, rx) = mpsc::channel();
    tauri::async_runtime::spawn_blocking(move || {
        dispatch(&app, Action::Configure(settings, tx))?;
        rx.recv_timeout(std::time::Duration::from_secs(8))
            .map_err(|_| "快捷键设置超时".to_string())?
    })
    .await
    .map_err(|_| "启动查价服务失败")?
}

#[tauri::command]
pub async fn price_tip(
    app: tauri::AppHandle,
    window: tauri::Webview,
    id: Option<u64>,
    seconds: Option<u64>,
    tip: Tip,
) -> Result<(), String> {
    super::authorize(&window)?;
    if let Some(market) = &tip.market {
        price_url(&market.url)?;
        if market.listings.len() > 10
            || serde_json::to_vec(market).map_or(usize::MAX, |v| v.len()) > 262144
        {
            return Err("浮窗挂单过多".into());
        }
    }
    if [&tip.item, &tip.value, &tip.detail, &tip.hint, &tip.note]
        .iter()
        .any(|s| s.len() > 1024)
    {
        return Err("查价提示过长".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        dispatch(
            &app,
            match id {
                Some(id) => Action::Present(id, tip),
                None => Action::Test(tip, seconds.unwrap_or(5).clamp(3, 15)),
            },
        )
    })
    .await
    .map_err(|_| "查价浮窗显示失败")?
}

#[tauri::command]
pub async fn price_clipboard(window: tauri::Webview) -> Result<String, String> {
    super::authorize(&window)?;
    #[cfg(windows)]
    return platform::read_item();
    #[cfg(not(windows))]
    Err("请手动粘贴物品文本".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_opens_only_official_market_and_search_results() {
        let root = "https://poe.game.qq.com/trade2/";
        assert!(price_url(root).is_ok());
        assert!(price_url(&format!("{root}search/poe2/永久/r4U_X-9")).is_ok());
        for bad in [
            "https://evil.example/trade2/",
            "file:///trade2/",
            "https://poe.game.qq.com/login",
        ] {
            assert!(price_url(bad).is_err());
        }
        for bad in [
            "settings",
            "search/poe2//abc",
            "search/poe2/a/b?next=abc",
            "search/poe2/a/b#c",
            "search/poe2/a/b%2Fc",
        ] {
            assert!(price_url(&format!("{root}{bad}")).is_err());
        }
    }
}

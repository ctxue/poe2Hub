use tauri::{LogicalPosition, LogicalSize, Manager, WebviewUrl};
#[derive(Default)]
pub struct PanelState {
    pub market_url: std::sync::Mutex<Option<String>>,
    pub active: std::sync::Mutex<Option<String>>,
}

pub fn hide(app: &tauri::AppHandle) {
    if let Ok(mut active) = app.state::<PanelState>().active.lock() {
        *active = None;
    }
    if let Some(view) = app.get_webview("market-panel") {
        let _ = view.hide();
    }
}

pub fn show(
    app: &tauri::AppHandle,
    target: &str,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    destination: Option<String>,
) -> Result<(), String> {
    if target != "market" {
        return Err("未知页面".into());
    }
    let market_url = crate::market::parse(
        destination
            .as_deref()
            .unwrap_or("https://poe.game.qq.com/trade2/"),
    )?
    .to_string();
    let (label, url, profile) = ("market-panel", market_url.as_str(), "official");
    if [x, y, width, height].iter().any(|v| !v.is_finite())
        || x < 0.0
        || y < 0.0
        || width < 1.0
        || height < 1.0
    {
        return Err("页面尺寸无效".into());
    }
    let switching = app
        .state::<PanelState>()
        .active
        .lock()
        .map_err(|_| "页面状态不可用")?
        .as_deref()
        != Some(label);
    let position = LogicalPosition::new(x, y);
    let size = LogicalSize::new(width, height);
    if let Some(view) = app.get_webview(label) {
        if app
            .state::<PanelState>()
            .market_url
            .lock()
            .map_err(|_| "市集状态不可用")?
            .as_deref()
            != Some(url)
        {
            view.navigate(url.parse().map_err(|_| "市集地址无效")?)
                .map_err(|_| "打开市集失败")?;
            *app.state::<PanelState>()
                .market_url
                .lock()
                .map_err(|_| "市集状态不可用")? = Some(url.to_string());
        }
        view.set_bounds(tauri::Rect {
            position: position.into(),
            size: size.into(),
        })
        .map_err(|_| "调整页面失败")?;
        if switching
            && view
                .url()
                .map(|url| crate::market::allowed(&url))
                .unwrap_or(false)
        {
            view.show().map_err(|_| "显示页面失败")?;
        }
        *app.state::<PanelState>()
            .active
            .lock()
            .map_err(|_| "页面状态不可用")? = Some(label.to_string());
        return Ok(());
    }
    let parent = app.get_window("main").ok_or("主窗口不存在")?;
    let data_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "本地目录不可用")?
        .join("webview")
        .join(profile);
    let popup_app = app.clone();
    let bridge_app = app.clone();
    let page_app = app.clone();
    let script = format!(
        "{}\n{}",
        include_str!("market-corners.js"),
        include_str!("market-address.js")
    );
    let builder =
        tauri::webview::WebviewBuilder::new(label, WebviewUrl::External(url.parse().unwrap()));
    parent
        .add_child(
            builder
                .data_directory(data_dir)
                .background_color(tauri::window::Color(9, 9, 11, 255))
                .initialization_script(&script)
                .on_navigation(move |url| {
                    let allowed = crate::market::allowed(url);
                    if allowed {
                        return true;
                    }
                    if crate::market::auth_transition(url) {
                        if let Some(view) = bridge_app.get_webview("market-panel") {
                            let _ = view.hide();
                        }
                        return true;
                    }
                    if url.host_str() == Some("poe.game.qq.com") && url.path().starts_with("/login")
                    {
                        crate::market::login_required(&bridge_app);
                    } else {
                        crate::market::blocked(&bridge_app);
                    }
                    false
                })
                .on_page_load(move |view, payload| {
                    if payload.event() == tauri::webview::PageLoadEvent::Finished
                        && crate::market::allowed(payload.url())
                    {
                        let active = page_app
                            .state::<PanelState>()
                            .active
                            .lock()
                            .map(|value| value.as_deref() == Some("market-panel"))
                            .unwrap_or(false);
                        if active {
                            let _ = view.show();
                        }
                    }
                })
                .on_new_window(move |url, _features| {
                    if crate::market::allowed(&url) {
                        let app = popup_app.clone();
                        let _ = popup_app.run_on_main_thread(move || {
                            if let Some(view) = app.get_webview("market-panel") {
                                let _ = view.navigate(url);
                            }
                        });
                    } else {
                        crate::market::blocked(&popup_app);
                    }
                    tauri::webview::NewWindowResponse::Deny
                }),
            position,
            size,
        )
        .map_err(|_| "内嵌页面创建失败")?;
    *app.state::<PanelState>()
        .market_url
        .lock()
        .map_err(|_| "市集状态不可用")? = Some(url.to_string());
    *app.state::<PanelState>()
        .active
        .lock()
        .map_err(|_| "页面状态不可用")? = Some(label.to_string());
    Ok(())
}

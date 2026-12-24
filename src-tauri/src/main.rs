#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auth;
mod currency;
mod loot;
mod market;
mod native_trade;
mod panel;
mod pob;
mod engine_update;
mod pob_locale;
mod price;
mod profile;
mod windows;

use tauri::{Manager, Webview as WebviewWindow};
const APP_ICON: tauri::image::Image<'static> = tauri::include_image!("../public/brand/128x128.png");
const TRAY_ICON: tauri::image::Image<'static> = tauri::include_image!("../public/brand/32x32.png");

// Custom commands also check the caller: remote webviews must never operate the host.
fn authorize(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("不允许此窗口调用本地功能".into())
    }
}

#[tauri::command]
async fn open_destination(
    app: tauri::AppHandle,
    window: WebviewWindow,
    target: String,
) -> Result<(), String> {
    authorize(&window)?;
    windows::open(&app, &target)
}

#[tauri::command]
async fn session_status(
    app: tauri::AppHandle,
    window: WebviewWindow,
    finish_login: Option<bool>,
    restore_session: Option<bool>,
) -> Result<auth::Status, String> {
    authorize(&window)?;
    if restore_session == Some(true) {
        windows::open(&app, "session")?;
        let result = auth::check(&app, false).await;
        if let Some(view) = app.get_webview_window("official") {
            let _ = view.destroy();
        }
        return result;
    }
    auth::check(&app, finish_login.unwrap_or(false)).await
}

#[tauri::command]
async fn logout(app: tauri::AppHandle, window: WebviewWindow) -> Result<(), String> {
    authorize(&window)?;
    if let Some(view) = app.get_webview("market-panel") {
        let _ = view.clear_all_browsing_data();
        let _ = view.close();
    }
    windows::open(&app, "session")?;
    *app.state::<auth::AuthState>()
        .0
        .lock()
        .map_err(|_| "会话状态不可用")? = None;
    if let Some(official) = app.get_webview_window("official") {
        official
            .clear_all_browsing_data()
            .map_err(|_| "清除会话失败，请重试")?;
        official
            .navigate("https://poe.game.qq.com/login".parse().unwrap())
            .map_err(|_| "清除后导航失败")?;
        let _ = official.destroy();
    } else {
        return Err("请先打开官方登录窗口，再清除浏览数据".into());
    }
    Ok(())
}

#[tauri::command]
async fn set_panel(
    app: tauri::AppHandle,
    window: WebviewWindow,
    target: Option<String>,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
    closing_target: Option<String>,
    destination: Option<String>,
) -> Result<(), String> {
    authorize(&window)?;
    if let Some(target) = target {
        if app
            .state::<auth::AuthState>()
            .0
            .lock()
            .map_err(|_| "会话状态不可用")?
            .is_none()
        {
            return Err("请先登录".into());
        }
        panel::show(
            &app,
            &target,
            x.unwrap_or(0.0),
            y.unwrap_or(0.0),
            width.unwrap_or(1.0),
            height.unwrap_or(1.0),
            destination,
        )
    } else {
        if let Some(target) = closing_target {
            let label = match target.as_str() {
                "market" => "market-panel",
                _ => return Err("未知页面".into()),
            };
            if let Some(view) = app.get_webview(label) {
                let _ = view.hide();
            }
            if let Ok(mut active) = app.state::<panel::PanelState>().active.lock() {
                if active.as_deref() == Some(label) {
                    *active = None;
                }
            }
        } else {
            panel::hide(&app);
        }
        Ok(())
    }
}

#[tauri::command]
async fn read_role(window: WebviewWindow, input: String) -> Result<profile::RoleSnapshot, String> {
    authorize(&window)?;
    profile::read(&input).await
}

#[tauri::command]
async fn save_pob_xml(
    window: WebviewWindow,
    game: String,
    xml: String,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    authorize(&window)?;
    pob::checked_xml(&game, &xml)?;
    tauri::async_runtime::spawn_blocking(move || {
        let selected = window
            .dialog()
            .file()
            .set_parent(&window.window())
            .set_title("导出当前构筑 XML")
            .set_file_name(format!("poehub-{game}-build.xml"))
            .add_filter("PoB 构筑 XML", &["xml"])
            .blocking_save_file();
        let Some(selected) = selected else {
            return Ok(None);
        };
        let path = selected.into_path().map_err(|_| "保存路径无效")?;
        std::fs::write(&path, xml.as_bytes()).map_err(|error| format!("无法保存 XML · {error}"))?;
        Ok(Some(path.display().to_string()))
    })
    .await
    .map_err(|_| "XML 导出中断")?
}

#[tauri::command]
fn set_mica_alt(window: tauri::WebviewWindow, enabled: bool) -> bool {
    if window.label() != "main" {
        return false;
    }
    #[cfg(windows)]
    {
        if enabled {
            return window_vibrancy::apply_tabbed(&window, Some(true)).is_ok();
        }
        let _ = window_vibrancy::clear_tabbed(&window);
    }
    #[cfg(not(windows))]
    let _ = enabled;
    false
}

fn main() {
    tauri::Builder::default()
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                for (label, tip) in window.app_handle().webview_windows() {
                    if !label.starts_with("price-tip") {
                        continue;
                    }
                    let _ = tip.destroy();
                }
            }
        })
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                window.set_icon(APP_ICON.clone())?;
            }
            let show =
                tauri::menu::MenuItem::with_id(app, "show", "打开 poeHub", true, None::<&str>)?;
            let quit = tauri::menu::MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = tauri::menu::Menu::with_items(app, &[&show, &quit])?;
            tauri::tray::TrayIconBuilder::with_id("poehub-tray")
                .icon(TRAY_ICON.clone())
                .tooltip("poeHub")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        tauri::tray::TrayIconEvent::Click {
                            button: tauri::tray::MouseButton::Left,
                            button_state: tauri::tray::MouseButtonState::Up,
                            ..
                        }
                    ) {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .manage(auth::AuthState::default())
        .manage(loot::State::default())
        .manage(panel::PanelState::default())
        .manage(pob::PobState::default())
        .manage(native_trade::TradeState::default())
        .manage(price::PriceState::default())
        .invoke_handler(tauri::generate_handler![
            open_destination,
            session_status,
            logout,
            read_role,
            set_panel,
            set_mica_alt,
            native_trade::native_trade,
            price::price_configure,
            price::price_clipboard,
            price::price_tip,
            price::price_resize,
            price::price_pin,
            price::price_market,
            price::price_dismiss,
            price::price_drag,
            price::price_ready,
            currency::currency_data,
            currency::price_alert,
            loot::loot_prices,
            loot::loot_filter,
            loot::loot_filter_source,
            loot::loot_filter_preview,
            pob::pob_action,
            engine_update::engine_update,
            save_pob_xml
        ])
        .run(tauri::generate_context!())
        .expect("无法启动poeHub");
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg(test)]
mod icon_tests {
    use super::*;
    #[test]
    fn window_and_tray_embed_transparent_mirror_icons() {
        assert_eq!((APP_ICON.width(), APP_ICON.height()), (128, 128));
        assert_eq!((TRAY_ICON.width(), TRAY_ICON.height()), (32, 32));
        for icon in [&APP_ICON, &TRAY_ICON] {
            let pixels = icon.rgba().chunks_exact(4);
            assert!(pixels.clone().any(|pixel| pixel[3] == 0));
            assert!(pixels
                .clone()
                .any(|pixel| pixel[3] == 255 && pixel[2] > pixel[0]));
        }
    }
}

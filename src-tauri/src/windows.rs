use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
static POPUP_ID: AtomicU64 = AtomicU64::new(0);

pub fn open(app: &AppHandle, target: &str) -> Result<(), String> {
    let (label, title, url) = match target {
        "login" | "session" => (
            "official",
            "官方账号 · 腾讯",
            "https://poe.game.qq.com/login",
        ),
        "market" => (
            "official",
            "官方市集 · 降临",
            "https://poe.game.qq.com/trade2/",
        ),
        "wiki" => ("tool-wiki", "PoE2 编年史", "https://poe2db.tw/cn/"),
        "tree-source" => (
            "tool-tree-source",
            "天赋数据来源 · WeGame",
            "https://www.wegame.com.cn/helper/poe2/",
        ),
        "community" => (
            "tool-community",
            "踩蘑菇资料站",
            "https://poe2cn.caimogu.cc/tools.html",
        ),
        "pob" => (
            "tool-pob",
            "Path of Building 2",
            "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2",
        ),
        "pob-config-source" => (
            "tool-pob-config",
            "PoB 2 配置来源",
            "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/v0.26.0/src/Modules/ConfigOptions.lua",
        ),
        "exchange" => (
            "tool-exchange",
            "Exiled Exchange 2",
            "https://github.com/Kvan7/Exiled-Exchange-2",
        ),
        "poe2-wiki" => (
            "tool-poe2-wiki",
            "Path of Exile 2 Wiki",
            "https://www.poe2wiki.net/",
        ),
        "maxroll" => ("tool-maxroll", "Maxroll", "https://maxroll.gg/poe2"),
        "mobalytics" => (
            "tool-mobalytics",
            "Mobalytics",
            "https://mobalytics.gg/poe-2",
        ),
        "official-poe2" => (
            "tool-official-poe2",
            "Path of Exile 2",
            "https://pathofexile2.com/",
        ),
        "pob-archives" => (
            "tool-pob-archives",
            "PoB Archives",
            "https://pobarchives.com/",
        ),
        "craft-of-exile" => (
            "tool-craft-of-exile",
            "Craft of Exile",
            "https://www.craftofexile.com/",
        ),
        "filterblade" => (
            "tool-filterblade",
            "FilterBlade",
            "https://www.filterblade.xyz/?game=Poe2",
        ),
        "poecurrency" => (
            "tool-poecurrency",
            "国服通货行情",
            "https://poecurrency.top/",
        ),
        "poecurrency-token" => (
            "tool-poecurrency-token",
            "获取行情 API Token",
            "https://poecurrency.top/donate.html",
        ),
        "poe-ninja" => ("tool-poe-ninja", "poe.ninja", "https://poe.ninja/poe2"),
        "poe2scout" => ("tool-poe2scout", "PoE2Scout", "https://poe2scout.com/"),
        _ => return Err("未知工具入口".into()),
    };
    let url: url::Url = url.parse().map_err(|_| "入口地址无效")?;
    if label != "official" {
        return tauri_plugin_opener::open_url(url.as_str(), None::<&str>)
            .map_err(|error| format!("无法用默认浏览器打开页面：{error}"));
    }
    if let Some(window) = app.get_webview_window(label) {
        // Reopening a pending login must preserve its QR code and authorization callback.
        if target != "login" && target != "session" {
            window.navigate(url).map_err(|_| "打开页面失败")?;
        }
        if target == "session" {
            return window.hide().map_err(|_| "隐藏会话窗口失败".into());
        }
        window.show().map_err(|_| "显示窗口失败")?;
        return window.set_focus().map_err(|_| "聚焦窗口失败".into());
    }
    let data_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| "无法获取本地目录")?
        .join("webview")
        .join("official");
    let popup_app = app.clone();
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(url));
    let window = builder
        .visible(target != "session")
        .title(title)
        .inner_size(1100.0, 800.0)
        .data_directory(data_dir)
        .on_navigation(|url| url.scheme() == "https")
        .on_new_window(move |url, features| {
            if url.scheme() != "https" {
                return tauri::webview::NewWindowResponse::Deny;
            }
            let label = format!("{label}-popup-{}", POPUP_ID.fetch_add(1, Ordering::Relaxed));
            match WebviewWindowBuilder::new(&popup_app, label, WebviewUrl::External(url))
                .title("官方页面")
                .window_features(features)
                .on_navigation(|url| url.scheme() == "https")
                .build()
            {
                Ok(window) => tauri::webview::NewWindowResponse::Create { window },
                Err(_) => tauri::webview::NewWindowResponse::Deny,
            }
        })
        .build()
        .map_err(|_| "创建官网窗口失败，请检查 WebView2 是否安装")?;
    if label == "official" && target != "session" {
        // Keep the webview alive for the final account check if the user
        // closes it between the authorization callback and the next poll.
        let handle = app.clone();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if let Some(view) = handle.get_webview_window("official") {
                    if view.hide().is_ok() {
                        api.prevent_close();
                    }
                }
            }
        });
    }
    Ok(())
}

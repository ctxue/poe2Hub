use regex::Regex;
use serde::Serialize;
use std::{sync::Mutex, time::Duration};
use tauri::Manager;
#[derive(Default)]
pub struct AuthState(pub Mutex<Option<String>>);
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub authenticated: bool,
    pub account_name: Option<String>,
    pub window_closed: bool,
}
fn account(html: &str) -> Option<String> {
    let bar = html.split("id=\"statusBar\"").nth(1)?;
    let tags = Regex::new(r"</?div\b[^>]*>").ok()?;
    let mut depth = 1;
    let mut end = None;
    for tag in tags.find_iter(bar) {
        if tag.as_str().starts_with("</") {
            depth -= 1;
        } else {
            depth += 1;
        }
        if depth == 0 {
            end = Some(tag.start());
            break;
        }
    }
    let bar = &bar[..end?];
    if bar.contains("loggedOut") {
        return None;
    }
    let re =
        Regex::new(r#"href=["'](?:https://poe\.game\.qq\.com)?/account/view-profile/([^"'/?]+)"#)
            .ok()?;
    let encoded = re.captures(bar)?.get(1)?.as_str();
    let name = percent_encoding::percent_decode_str(encoded)
        .decode_utf8()
        .ok()?
        .into_owned();
    Some(match name.rsplit_once('-') {
        Some((name, tag)) if !tag.is_empty() && tag.chars().all(|c| c.is_ascii_digit()) => {
            format!("{name}#{tag}")
        }
        _ => name,
    })
}
pub async fn check(app: &tauri::AppHandle, finish_login: bool) -> Result<Status, String> {
    // Only a check started after a manual close should finalize cancellation.
    // An earlier in-flight request may still contain pre-login cookies.
    let closed = finish_login
        && !app
            .get_webview_window("official")
            .is_some_and(|view| view.is_visible().unwrap_or(true));
    let result = read_account(app, finish_login).await;
    let success = matches!(&result, Ok(Some(_)));
    if finish_login && (success || closed) {
        for (label, view) in app.webview_windows() {
            if label == "official" || label.starts_with("official-popup-") {
                let _ = view.destroy();
            }
        }
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.set_focus();
        }
    }
    Ok(Status {
        authenticated: success,
        account_name: result?,
        window_closed: closed,
    })
}

async fn read_account(
    app: &tauri::AppHandle,
    finish_login: bool,
) -> Result<Option<String>, String> {
    let header = if let Some(view) = app.get_webview("official") {
        view.cookies_for_url("https://poe.game.qq.com/".parse().unwrap())
            .map_err(|_| "无法读取官网会话")?
            .iter()
            .map(|c| format!("{}={}", c.name(), c.value()))
            .collect::<Vec<_>>()
            .join("; ")
    } else if finish_login {
        return Ok(None);
    } else {
        app.state::<AuthState>()
            .0
            .lock()
            .map_err(|_| "会话不可用")?
            .clone()
            .unwrap_or_default()
    };
    if header.is_empty() {
        return Ok(None);
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 5
                && attempt.url().scheme() == "https"
                && attempt.url().host_str() == Some("poe.game.qq.com")
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| "初始化网络失败")?;
    let html = client
        .get("https://poe.game.qq.com/")
        .header(reqwest::header::COOKIE, &header)
        .send()
        .await
        .map_err(|_| "连接官网失败")?
        .text()
        .await
        .map_err(|_| "读取官网失败")?;
    let name = account(&html);
    if finish_login && app.get_webview("official").is_none() {
        return Ok(None);
    }
    if name.is_some() {
        *app.state::<AuthState>()
            .0
            .lock()
            .map_err(|_| "会话不可用")? = Some(header);
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identifies_only_the_signed_in_status_bar() {
        let html = r#"<div id="statusBar"><div><a href="/account/view-profile/test-1234">test</a></div></div><a href="/account/view-profile/other-5678">other</a>"#;
        assert_eq!(account(html).as_deref(), Some("test#1234"));
        assert_eq!(
            account(
                r#"<div id="statusBar"><div class="loggedOut">登录</div></div><a href="/account/view-profile/other-5678">other</a>"#
            ),
            None
        );
    }
}

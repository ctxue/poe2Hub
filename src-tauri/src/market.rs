use tauri::{Emitter, Manager};
use url::Url;

/// Navigation policy for the embedded market, including redirects and popups.
pub fn allowed(url: &Url) -> bool {
    if url.scheme() != "https"
        || url.host_str() != Some("poe.game.qq.com")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return false;
    }
    let raw = url.path().to_ascii_lowercase();
    if ["%2f", "%5c", "%25"].iter().any(|part| raw.contains(part)) {
        return false;
    }
    let Ok(path) = percent_encoding::percent_decode_str(url.path()).decode_utf8() else {
        return false;
    };
    let route = path.split('/').nth(2).unwrap_or("");
    (path == "/trade2" || path.starts_with("/trade2/"))
        && ["", "search", "exchange", "history", "settings"].contains(&route)
        && !path.chars().any(|c| c == '\\' || c.is_control())
        && !path.split('/').any(|part| part == "." || part == "..")
}

pub fn parse(input: &str) -> Result<Url, String> {
    if input.len() > 32768 {
        return Err("市集地址过长".into());
    }
    let url = Url::parse(input.trim()).map_err(|_| "市集地址无效")?;
    if !allowed(&url) {
        return Err("只能打开 https://poe.game.qq.com/trade2/ 下的市集页面".into());
    }
    Ok(url)
}

// The market performs this first-party PKCE exchange before it can search.
// It is an internal transition, never an address the user may browse to.
pub fn auth_transition(url: &Url) -> bool {
    if url.scheme() != "https"
        || url.host_str() != Some("poe.game.qq.com")
        || url.path() != "/oauth/authorize"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return false;
    }
    let params: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
    if params.get("client_id").map(String::as_str) != Some("internal")
        || params.get("code_challenge_method").map(String::as_str) != Some("S256")
        || !params.contains_key("code_challenge")
        || !params.contains_key("state")
    {
        return false;
    }
    let Some(redirect) = params.get("redirect_uri") else {
        return false;
    };
    let Ok(decoded) = percent_encoding::percent_decode_str(redirect).decode_utf8() else {
        return false;
    };
    Url::parse(&decoded)
        .map(|url| allowed(&url))
        .unwrap_or(false)
}
pub fn blocked(app: &tauri::AppHandle) {
    if let Some(view) = app.get_webview("market-panel") {
        let _ = view.eval("window.dispatchEvent(new Event('poe2hub-market-recover'));");
    }
}
pub fn login_required(app: &tauri::AppHandle) {
    if let Some(view) = app.get_webview("market-panel") {
        let _ = view.hide();
    }
    let _ = app.emit_to("main", "market-login-required", ());
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn permits_market_routes_and_search_parameters() {
        for path in [
            "/trade2",
            "/trade2/",
            "/trade2/settings",
            "/trade2/search/poe2/%E6%B0%B8%E4%B9%85?q=%7B%7D#filters",
        ] {
            assert!(parse(&format!("https://poe.game.qq.com{path}")).is_ok());
        }
    }
    #[test]
    fn permits_only_the_official_internal_authorization_returning_to_market() {
        let mut auth = Url::parse("https://poe.game.qq.com/oauth/authorize").unwrap();
        auth.query_pairs_mut()
            .append_pair("client_id", "internal")
            .append_pair("code_challenge_method", "S256")
            .append_pair("code_challenge", "test-challenge")
            .append_pair("state", "test-state")
            .append_pair("redirect_uri", "https%3A%2F%2Fpoe.game.qq.com%2Ftrade2%2F");
        assert!(!allowed(&auth)); // Never user-browsable.
        assert!(auth_transition(&auth)); // Hidden technical transition is necessary.
        let mut evil = auth.clone();
        evil.set_query(Some("client_id=internal&code_challenge_method=S256&code_challenge=test&state=test&redirect_uri=https%3A%2F%2Fevil.example%2Ftrade2%2F"));
        assert!(!auth_transition(&evil));
        assert!(!auth_transition(
            &Url::parse("https://poe.game.qq.com/oauth/authorize?client_id=internal").unwrap()
        ));
    }
    #[test]
    fn rejects_external_pages_and_path_bypasses() {
        for input in [
            "https://example.com/",
            "https://poe.game.qq.com/trade2/unknown-page",
            "https://poe.game.qq.com/login",
            "https://poe.game.qq.com/trade20/",
            "https://poe.game.qq.com.evil.example/trade2/",
            "https://evil@poe.game.qq.com/trade2/",
            "http://poe.game.qq.com/trade2/",
            "https://poe.game.qq.com:444/trade2/",
            "javascript:alert(1)",
            "file:///trade2/index.html",
            "data:text/html,test",
            "https://poe.game.qq.com/trade2/../login",
            "https://poe.game.qq.com/trade2/%2e%2e/login",
            "https://poe.game.qq.com/trade2/%2e%2e%2flogin",
            "https://poe.game.qq.com/trade2/%252e%252e/login",
            "https://poe.game.qq.com/trade2/%5clogin",
        ] {
            assert!(parse(input).is_err(), "unexpectedly allowed: {input}");
        }
    }
}

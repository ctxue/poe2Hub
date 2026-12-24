use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::Manager;

#[derive(Default)]
pub struct TradeState(Mutex<Cache>);
#[derive(Default)]
struct Cache {
    catalog: HashMap<String, (Instant, Value)>,
    searches: HashMap<String, (Instant, String, Vec<String>)>,
    items: HashMap<String, (Instant, Value)>,
    busy: bool,
    until: Option<Instant>,
}
const TTL: Duration = Duration::from_secs(1800);
fn api(game: &str) -> Result<&'static str, String> {
    match game {
        "poe1" => Ok("trade"),
        "poe2" => Ok("trade2"),
        _ => Err("未知游戏".into()),
    }
}
fn url(game: &str, segments: &[&str]) -> Result<url::Url, String> {
    let mut url = url::Url::parse("https://poe.game.qq.com/api/").unwrap();
    url.path_segments_mut()
        .unwrap()
        .pop_if_empty()
        .extend([api(game)?])
        .extend(segments.iter().copied());
    Ok(url)
}
impl TradeState {
    pub fn item(&self, game: &str, id: &str) -> Result<Value, String> {
        self.0
            .lock()
            .map_err(|_| "市集会话不可用")?
            .items
            .get(&format!("{game}:{id}"))
            .filter(|(time, _)| time.elapsed() < TTL)
            .map(|(_, item)| item.clone())
            .ok_or_else(|| "装备结果已过期，请重新搜索后预览".into())
    }
}
fn cookie(app: &tauri::AppHandle) -> String {
    for name in ["market-panel", "official"] {
        if let Some(view) = app.get_webview(name) {
            if let Ok(cookies) = view.cookies_for_url("https://poe.game.qq.com/".parse().unwrap()) {
                let header = cookies
                    .iter()
                    .map(|c| format!("{}={}", c.name(), c.value()))
                    .collect::<Vec<_>>()
                    .join("; ");
                if !header.is_empty() {
                    return header;
                }
            }
        }
    }
    app.state::<super::auth::AuthState>()
        .0
        .lock()
        .ok()
        .and_then(|s| s.clone())
        .unwrap_or_default()
}
async fn request(
    app: &tauri::AppHandle,
    game: &str,
    segments: &[&str],
    body: Option<&Value>,
    query: Option<&str>,
) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "初始化市集失败")?;
    let mut endpoint = url(game, segments)?;
    if let Some(query) = query {
        endpoint.query_pairs_mut().append_pair("query", query);
    }
    let mut request = if let Some(body) = body {
        client.post(endpoint).json(body)
    } else {
        client.get(endpoint)
    };
    let cookies = cookie(app);
    request = request
        .header("User-Agent", "poeHub/0.1")
        .header("Accept", "application/json")
        .header("Referer", "https://poe.game.qq.com/trade2/");
    if !cookies.is_empty() {
        request = request.header(reqwest::header::COOKIE, cookies);
    }
    let response = request
        .send()
        .await
        .map_err(|_| "连接官方市集失败，请稍后重试")?;
    if response.status().as_u16() == 429 {
        let seconds = response
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(60)
            .clamp(1, 3600);
        if let Ok(mut cache) = app.state::<TradeState>().0.lock() {
            cache.until = Some(Instant::now() + Duration::from_secs(seconds));
        }
        return Err(format!("官方市集限流，请在 {seconds} 秒后重试"));
    }
    if [401, 403].contains(&response.status().as_u16()) {
        return Err("请先登录官方账号；若仍无法搜索，请在官网市集完成一次授权后重试".into());
    }
    if response.content_length().unwrap_or(0) > 16_000_000 {
        return Err("市集响应过大".into());
    }
    let status = response.status();
    let bytes = response.bytes().await.map_err(|_| "读取市集失败")?;
    if bytes.len() > 16_000_000 {
        return Err("市集响应过大".into());
    }
    let value: Value =
        serde_json::from_slice(&bytes).map_err(|_| "官方市集返回了非 JSON 内容，请检查登录状态")?;
    if !status.is_success() || value.get("error").is_some() {
        return Err(value
            .pointer("/error/message")
            .and_then(Value::as_str)
            .unwrap_or("官方市集暂时不可用")
            .chars()
            .take(300)
            .collect());
    }
    Ok(value)
}

fn allows_price_query(label: &str, game: &str, action: &str) -> bool {
    super::price::is_tip(label)
        && game == "poe2"
        && matches!(action, "catalog" | "search" | "fetch")
}

#[tauri::command]
pub async fn native_trade(
    app: tauri::AppHandle,
    window: tauri::Webview,
    game: String,
    action: String,
    params: Value,
) -> Result<Value, String> {
    // The local price card only needs PoE2 read operations, with the same session and limits.
    if !allows_price_query(window.label(), &game, &action) {
        super::authorize(&window)?;
    }
    api(&game)?;
    if params.to_string().len() > 65_536 {
        return Err("搜索条件过多".into());
    }
    {
        let state = app.state::<TradeState>();
        let mut cache = state.0.lock().map_err(|_| "市集会话不可用")?;
        if action == "catalog" && params["refresh"] != true {
            if let Some((time, catalog)) = cache.catalog.get(&game) {
                if time.elapsed() < Duration::from_secs(21600) {
                    return Ok(catalog.clone());
                }
            }
        }
        if cache.busy {
            return Err("市集正在处理请求，请稍后重试".into());
        }
        if let Some(until) = cache.until.filter(|t| *t > Instant::now()) {
            return Err(format!(
                "请在 {} 秒后重试",
                until.duration_since(Instant::now()).as_secs() + 1
            ));
        }
        cache.busy = true;
    }
    let result = run(&app, &game, &action, &params).await;
    if let Ok(mut cache) = app.state::<TradeState>().0.lock() {
        cache.busy = false;
    }
    result
}
async fn run(
    app: &tauri::AppHandle,
    game: &str,
    action: &str,
    params: &Value,
) -> Result<Value, String> {
    match action {
        "catalog" => {
            let mut catalog = serde_json::Map::new();
            for kind in ["leagues", "filters", "stats", "items", "static"] {
                catalog.insert(
                    kind.into(),
                    request(app, game, &["data", kind], None, None).await?["result"].clone(),
                );
            }
            let catalog = Value::Object(catalog);
            app.state::<TradeState>()
                .0
                .lock()
                .map_err(|_| "市集会话不可用")?
                .catalog
                .insert(game.into(), (Instant::now(), catalog.clone()));
            Ok(catalog)
        }
        "search" => {
            let league = params["league"]
                .as_str()
                .filter(|s| !s.is_empty() && s.len() < 256)
                .ok_or("请选择赛季")?;
            let catalog = app
                .state::<TradeState>()
                .0
                .lock()
                .map_err(|_| "市集会话不可用")?
                .catalog
                .get(game)
                .map(|(_, v)| v.clone())
                .ok_or("请先加载市集筛选数据")?;
            if !catalog["leagues"]
                .as_array()
                .is_some_and(|ls| ls.iter().any(|l| l["id"] == league))
            {
                return Err("赛季已失效，请刷新筛选数据".into());
            }
            let query = &params["query"];
            if !query["query"].is_object() || !query["sort"].is_object() {
                return Err("搜索条件无效".into());
            }
            let segments = if game == "poe2" {
                vec!["search", "poe2", league]
            } else {
                vec!["search", league]
            };
            let value = request(app, game, &segments, Some(query), None).await?;
            let id = value["id"].as_str().ok_or("官方未返回搜索编号")?;
            let ids = value["result"]
                .as_array()
                .ok_or("官方未返回搜索结果")?
                .iter()
                .filter_map(Value::as_str)
                .take(10000)
                .map(String::from)
                .collect::<Vec<_>>();
            {
                let state = app.state::<TradeState>();
                let mut cache = state.0.lock().map_err(|_| "市集会话不可用")?;
                cache
                    .searches
                    .retain(|_, (time, _, _)| time.elapsed() < TTL);
                if cache.searches.len() >= 12 {
                    cache.searches.clear();
                }
                cache
                    .searches
                    .insert(format!("{game}:{id}"), (Instant::now(), league.into(), ids));
                cache.until = Some(Instant::now() + Duration::from_secs(1));
            }
            Ok(
                json!({"id":id, "total":value["total"], "count":value["result"].as_array().unwrap().len()}),
            )
        }
        "fetch" => {
            let id = params["id"].as_str().ok_or("搜索已失效")?;
            let offset = params["offset"]
                .as_u64()
                .filter(|n| *n <= 10000)
                .ok_or("分页无效")? as usize;
            let ids = app
                .state::<TradeState>()
                .0
                .lock()
                .map_err(|_| "市集会话不可用")?
                .searches
                .get(&format!("{game}:{id}"))
                .filter(|(time, _, _)| time.elapsed() < TTL)
                .map(|(_, _, ids)| {
                    ids.iter()
                        .skip(offset)
                        .take(10)
                        .cloned()
                        .collect::<Vec<_>>()
                })
                .ok_or("搜索已过期，请重新搜索")?;
            if ids.is_empty() {
                return Ok(json!({"result":[]}));
            }
            let value = request(app, game, &["fetch", &ids.join(",")], None, Some(id)).await?;
            let mut listings = Vec::new();
            let state = app.state::<TradeState>();
            let mut cache = state.0.lock().map_err(|_| "市集会话不可用")?;
            cache.items.retain(|_, (time, _)| time.elapsed() < TTL);
            if cache.items.len() > 1000 {
                cache.items.clear();
            }
            for listing in value["result"].as_array().ok_or("装备结果格式无效")? {
                let Some(key) = listing["id"]
                    .as_str()
                    .filter(|key| ids.iter().any(|id| id == key))
                else {
                    continue;
                };
                let mut item = listing["item"].clone();
                if !item.is_object() {
                    continue;
                }
                if item["id"].as_str().is_none_or(str::is_empty) {
                    item["id"] = Value::String(key.to_owned());
                }
                cache
                    .items
                    .insert(format!("{game}:{key}"), (Instant::now(), item.clone()));
                // Seller identifiers and whisper tokens stay out of the local UI.
                listings.push(json!({"id":key,"item":item,"price":listing["listing"]["price"],"indexed":listing["listing"]["indexed"]}));
            }
            cache.until = Some(Instant::now() + Duration::from_secs(1));
            Ok(json!({"result":listings}))
        }
        _ => Err("未知市集操作".into()),
    }
}
#[cfg(test)]
mod tests {
    #[test]
    fn repricing_after_pinning_only_allows_market_reads() {
        for label in ["price-tip", "price-tip-1", "price-tip-27"] {
            for action in ["catalog", "search", "fetch"] {
                assert!(super::allows_price_query(label, "poe2", action));
            }
            assert!(!super::allows_price_query(label, "poe1", "search"));
            assert!(!super::allows_price_query(label, "poe2", "login"));
        }
        for label in ["price-tip-", "price-tip-other", "trade"] {
            assert!(!super::allows_price_query(label, "poe2", "search"));
        }
    }

    use super::*;
    #[test]
    fn endpoints_cannot_escape_official_api_and_cache_is_game_scoped() {
        assert_eq!(
            url("poe2", &["search", "poe2", "a/b?x"]).unwrap().as_str(),
            "https://poe.game.qq.com/api/trade2/search/poe2/a%2Fb%3Fx"
        );
        assert!(url("other", &["search"]).is_err());
        let state = TradeState::default();
        state.0.lock().unwrap().items.insert(
            "poe2:listing".into(),
            (Instant::now(), json!({"name":"test"})),
        );
        assert!(state.item("poe1", "listing").is_err());
        assert!(state.item("poe2", "listing").is_ok());
    }
}

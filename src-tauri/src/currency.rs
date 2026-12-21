use serde::Deserialize;
use serde_json::Value;
use std::time::Duration;

#[tauri::command]
pub fn price_alert(window: tauri::Webview, body: String) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;
    super::authorize(&window)?;
    window
        .notification()
        .builder()
        .title("poeHub · 通货到价提醒")
        .body(body.chars().take(240).collect::<String>())
        .show()
        .map_err(|e| e.to_string())
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketOptions {
    season: Option<String>,
    token: Option<String>,
    category: Option<String>,
    page: Option<u32>,
    filter: Option<String>,
    search: Option<String>,
    start: Option<String>,
    end: Option<String>,
}

#[tauri::command]
pub async fn currency_data(
    window: tauri::Webview,
    game: String,
    kind: String,
    hours: Option<u16>,
    item_name: Option<String>,
    item_names: Option<Vec<String>>,
    options: Option<MarketOptions>,
) -> Result<Value, String> {
    super::authorize(&window)?;
    let version = match game.as_str() {
        "poe1" => "1",
        "poe2" => "2",
        _ => return Err("未知游戏".into()),
    };
    let options = std::sync::Arc::new(options.unwrap_or_default());
    if options
        .token
        .as_ref()
        .is_some_and(|t| t.is_empty() || t.len() > 512 || !t.bytes().all(|b| b.is_ascii_graphic()))
    {
        return Err("API Token 格式无效".into());
    }
    if let Some(names) = item_names {
        if kind != "history"
            || names.is_empty()
            || names.len() > 5
            || names.iter().any(|name| name.is_empty() || name.len() > 256)
        {
            return Err("走势对比参数无效".into());
        }
        let mut tasks = Vec::with_capacity(names.len());
        let client = client(true)?;
        let hours = hours.unwrap_or(24);
        for name in names {
            let client = client.clone();
            let options = options.clone();
            tasks.push(tauri::async_runtime::spawn(async move {
                let result = fetch(&client, version, "history", hours, Some(&name), &options).await;
                (name, result)
            }));
        }
        let mut series = serde_json::Map::new();
        for task in tasks {
            let (name, result) = task.await.map_err(|_| "走势下载中断")?;
            series.insert(name, result.unwrap_or(Value::Null));
        }
        return Ok(Value::Object(series));
    }
    fetch(
        &client(kind == "history")?,
        version,
        &kind,
        hours.unwrap_or(24),
        item_name.as_deref(),
        &options,
    )
    .await
}

fn client(history: bool) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(4))
        .read_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(if history { 25 } else { 8 }))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "行情服务初始化失败".into())
}

async fn fetch(
    client: &reqwest::Client,
    version: &str,
    kind: &str,
    hours: u16,
    item_name: Option<&str>,
    options: &MarketOptions,
) -> Result<Value, String> {
    let path = match kind {
        "seasons" => "season_list",
        "summary" if options.token.is_some() => "summary_validate",
        "summary" => "summary",
        "history" if options.token.is_some() => "db/price_validate",
        "history" => "db/price",
        "latest" => "db/latest",
        "items" => "db/items",
        "currencies" => "db/currencies",
        "overlay" => "overlay",
        "token" if options.token.is_some() => "check-token",
        _ => return Err("未知行情请求".into()),
    };
    // No official account cookies or character data go to the price provider.
    let mut request = client.get(format!("https://poecurrency.top/api/{path}"));
    if !matches!(kind, "seasons" | "token") {
        request = request.query(&[("version", version)]);
        if let Some(season) = &options.season {
            request = request.query(&[("season", season)]);
        }
    }
    if let Some(token) = &options.token {
        request = request.header("X-API-Token", token);
    }
    if let Some(category) = &options.category {
        request = request.query(&[("category_label", category)]);
    }
    if let Some(name) = item_name {
        request = request.query(&[(
            if kind == "items" {
                "item_names"
            } else {
                "item_name"
            },
            name,
        )]);
    }
    if kind == "items" {
        request = request.query(&[
            ("page", options.page.unwrap_or(1).clamp(1, 1000)),
            ("limit", 16),
        ]);
        if let Some(filter @ ("hot" | "abnormal")) = options.filter.as_deref() {
            request = request.query(&[("filter", filter)]);
        }
        if let Some(search) = &options.search {
            request = request.query(&[("search", search)]);
        }
    }
    if kind == "history" {
        request = request.query(&[
            ("hours", hours.clamp(24, 720)),
            ("limit", if item_name.is_some() { 1000 } else { 10000 }),
        ]);
        if let Some(start) = &options.start {
            request = request.query(&[("start", start)]);
        }
        if let Some(end) = &options.end {
            request = request.query(&[("end", end)]);
        }
    }
    let mut response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            "请求超时"
        } else {
            "无法连接国服行情服务"
        }
    })?;
    if !response.status().is_success() {
        return Err(format!("行情服务暂不可用（{}）", response.status()));
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| {
        let reason = if e.is_timeout() {
            "下载超时"
        } else {
            "下载中断"
        };
        format!("{reason}（已接收 {} KB）", data.len() / 1024)
    })? {
        if data.len() + chunk.len() > 16_000_000 {
            return Err("行情数据过大".into());
        }
        data.extend_from_slice(&chunk);
    }
    let mut decoded: Value = serde_json::from_slice(&data).map_err(|_| "无法识别行情数据")?;
    if kind == "history" {
        let rows = decoded.as_array_mut().ok_or("行情走势格式无效")?;
        for row in rows {
            if let Some(fields) = row.as_object_mut() {
                fields.retain(|key, _| {
                    matches!(
                        key.as_str(),
                        "item_name"
                            | "currency_unit"
                            | "datetime"
                            | "category_label"
                            | "buy1"
                            | "sell1"
                    )
                });
            }
        }
    }
    Ok(decoded)
}

use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;

const BASE: &str = "https://www.wegame.com.cn/api/v1/wegame.pallas.poe2.Profile/";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleSnapshot {
    pub role: Value,
    pub equipments: Value,
    skills: Value,
    talent_tree: Value,
    jewels: Value,
    panel_attr: Value,
    warnings: Vec<String>,
}

pub fn share_code(input: &str) -> Result<String, String> {
    let input = input.trim();
    let code = if input.starts_with("https://") {
        let url = url::Url::parse(input).map_err(|_| "分享链接格式不正确")?;
        if url.host_str() != Some("www.wegame.com.cn") || !url.path().starts_with("/helper/poe2/") {
            return Err("请使用 WeGame《降临》助手的角色分享链接".into());
        }
        url.fragment()
            .and_then(|f| f.strip_prefix("/share/"))
            .ok_or("链接中未找到角色分享码")?
            .split('?')
            .next()
            .unwrap_or("")
            .to_owned()
    } else {
        input.to_owned()
    };
    if code.is_empty()
        || code.len() > 512
        || !code
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_=%.".contains(c))
    {
        return Err("分享码格式不正确，请复制完整的角色分享链接".into());
    }
    Ok(code)
}

async fn request(client: &reqwest::Client, method: &str, body: Value) -> Result<Value, String> {
    let response = client
        .post(format!("{BASE}{method}"))
        .json(&body)
        .send()
        .await
        .map_err(|_| "连接 WeGame 失败，请检查网络后重试")?;
    match response.status().as_u16() {
        401 | 403 => return Err("官方接口拒绝访问，请检查角色分享权限或重新生成分享链接".into()),
        429 => return Err("请求过于频繁，请稍后再试".into()),
        200..=299 => {}
        code => return Err(format!("官方接口暂时不可用（HTTP {code}）")),
    }
    if response.content_length().unwrap_or(0) > 8_000_000 {
        return Err("角色数据过大".into());
    }
    let value: Value = response
        .json()
        .await
        .map_err(|_| "官方返回了非 JSON 数据，接口可能发生变化")?;
    if let Some(code) = value.pointer("/result/error_code").and_then(Value::as_i64) {
        if code != 0 {
            return Err(format!("官方角色接口返回错误（{code}），请检查分享权限"));
        }
    }
    for field in ["code", "ret", "retcode", "result"] {
        if let Some(code) = value.get(field).and_then(Value::as_i64) {
            if code != 0 {
                return Err(format!(
                    "官方角色接口返回错误（{code}），请检查分享码和隐私设置"
                ));
            }
        }
    }
    Ok(value)
}

pub async fn read(input: &str) -> Result<RoleSnapshot, String> {
    let code = share_code(input)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "初始化网络失败")?;
    let info = request(
        &client,
        "GetRoleInfo",
        json!({"share_code":code,"area":0,"from_src":"poe2_helper"}),
    )
    .await?;
    let role = info
        .get("role")
        .ok_or("未返回角色信息，请检查分享码；官方接口也可能发生变化")?
        .clone();
    let id = role
        .get("role_id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
        .ok_or("官方返回的角色 ID 无效")?;
    let body = json!({"area":role.get("area").and_then(Value::as_u64).unwrap_or(0),
        "openid":role.get("openid").and_then(Value::as_str).unwrap_or(""),
        "role_id":id,"share_code":code,"from_src":"poe2_helper"});
    // Keep requests sequential to avoid bursting the unofficially documented endpoint.
    let equipments = request(&client, "GetEquipments", body.clone()).await?;
    let skills = request(&client, "GetSkills", body.clone()).await?;
    let talent_tree = request(&client, "GetTalentTree", body.clone()).await?;
    let jewels = request(&client, "GetJewels", body.clone()).await?;
    let mut warnings = Vec::new();
    let panel_attr = match request(&client, "GetPanelAttr", body).await {
        Ok(value) if value.get("life").is_some() => value,
        Ok(_) => {
            warnings.push("官方未返回角色面板属性".into());
            Value::Null
        }
        Err(error) => {
            warnings.push(format!("角色面板暂不可用：{error}"));
            Value::Null
        }
    };
    Ok(RoleSnapshot {
        role,
        equipments,
        skills,
        talent_tree,
        jewels,
        panel_attr,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_only_poe2_share_links() {
        assert_eq!(
            share_code(
                "https://www.wegame.com.cn/helper/poe2/?hcfrom=WeGame.helper#/share/abc-123"
            )
            .unwrap(),
            "abc-123"
        );
        assert!(share_code("https://evil.example/helper/poe2/#/share/abc").is_err());
        assert!(share_code("https://www.wegame.com.cn/helper/poe1/#/share/abc").is_err());
        assert!(share_code("").is_err());
        assert!(share_code("../../private").is_err());
    }

    #[test]
    #[ignore = "requires a public WeGame share link and network"]
    fn reads_live_share() {
        let input = std::env::var("POE2_TEST_SHARE").expect("set POE2_TEST_SHARE");
        let snapshot = tauri::async_runtime::block_on(read(&input)).unwrap();
        assert!(snapshot.role["name"].as_str().is_some());
        assert!(snapshot.equipments["equipments"].is_array());
        assert!(snapshot.skills["skills"].is_array());
        assert!(snapshot.talent_tree["talent_tree"]["hashes"].is_array());
        assert!(snapshot.jewels["jewel_data"].is_string());
        assert!(snapshot.panel_attr["life"].as_str().is_some());
    }
}

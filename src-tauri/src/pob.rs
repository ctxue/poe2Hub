use pob_engine::{EngineConfig, EngineHandle};
use serde_json::{json, Value};
use std::{collections::HashMap, path::PathBuf, sync::Mutex};
use tauri::Manager;

#[derive(Default)]
pub struct PobState(Mutex<HashMap<String, Session>>);
struct Session {
    root: PathBuf,
    engine: EngineHandle,
    preview_engine: Option<EngineHandle>,
    original: String,
    revision: u64,
    budget: [u64; 3],
    original_budget: [u64; 3],
    simulation: bool,
}
fn call(engine: &EngineHandle, method: &str, params: Value) -> Result<Value, String> {
    engine.call(method, params).map(|o| o.result).map_err(|e| {
        e.to_string()
            .split("\nstack traceback:")
            .next()
            .unwrap_or("PoB 计算失败")
            .trim_start_matches("lua: runtime error: ")
            .to_owned()
    })
}
fn calculation_worker(
    session: &mut Session,
    _resources: &std::path::Path,
    user: &std::path::Path,
    _game: &str,
) -> Result<EngineHandle, String> {
    if session.preview_engine.is_none() {
        let worker = EngineHandle::spawn(EngineConfig {
            pob_root: session.root.clone(),
            user_dir: user.join("preview"),
            cache_dir: None,
            data_dir: None,
        });
        worker
            .wait_ready()
            .map_err(|e| format!("预览引擎启动失败：{e}"))?;
        session.preview_engine = Some(worker);
    }
    Ok(session.preview_engine.as_ref().unwrap().clone())
}
fn preview_build(
    session: &mut Session,
    resources: &std::path::Path,
    user: &std::path::Path,
    game: &str,
    mut arguments: Value,
) -> Result<Value, String> {
    let worker = calculation_worker(session, resources, user, game)?;
    let saved = call(&session.engine, "save_build_xml", json!({}))?;
    call(
        &worker,
        "load_build_xml",
        json!({"xml":saved["xml"],"name":"poeHub 换装预览"}),
    )?;
    arguments["apply"] = json!(true);
    let mut result = call(&worker, "poehub_trade_item", arguments)?;
    // Compare against the actual live build, keeping its edits and undo stack untouched.
    let before = call(&session.engine, "get_stats", json!({}))?["stats"].clone();
    let mut delta = serde_json::Map::new();
    for (key, value) in before.as_object().ok_or("构筑计算结果无效")? {
        if let (Some(from), Some(to)) = (value.as_f64(), result["after"][key].as_f64()) {
            if (to - from).abs() > 1e-6 {
                delta.insert(key.clone(), json!({"from":from,"to":to}));
            }
        }
    }
    result["before"] = before;
    result["delta"] = Value::Object(delta);
    Ok(result)
}
fn replace_build(engine: &EngineHandle, method: &str, params: Value) -> Result<Value, String> {
    let backup = call(engine, "save_build_xml", json!({}))?;
    match call(engine, method, params) {
        Ok(value) => Ok(value),
        Err(error) => {
            call(
                engine,
                "load_build_xml",
                json!({"xml":backup["xml"],"name":"poeHub 构筑"}),
            )
            .map_err(|restore| format!("导入失败：{error}；恢复失败：{restore}"))?;
            Err(error)
        }
    }
}
pub(crate) fn checked_xml(game: &str, xml: &str) -> Result<(), String> {
    let lower = xml.to_ascii_lowercase();
    if xml.len() > 2 * 1024 * 1024 || lower.contains("<!doctype") || lower.contains("<!entity") {
        return Err("构筑 XML 不合法或超过 2 MB".into());
    }
    let valid = match game {
        "poe1" => xml.contains("<PathOfBuilding>") || xml.contains("<PathOfBuilding "),
        "poe2" => xml.contains("<PathOfBuilding2>") || xml.contains("<PathOfBuilding2 "),
        _ => false,
    };
    if !valid {
        return Err("构筑与当前游戏不匹配".into());
    }
    Ok(())
}
fn snapshot(session: &Session) -> Result<Value, String> {
    let e = &session.engine;
    Ok(json!({
        "revision": session.revision,
        "engineVersion":super::engine_update::version(&session.root),
        "pointBudget":session.budget,
        "simulation":session.simulation,
        "build": call(e,"get_build",json!({}))?,
        "stats": call(e,"get_stats",json!({}))?,
        "sidebar": call(e,"get_sidebar",json!({}))?,
        "items": call(e,"get_items",json!({}))?,
        "slots": call(e,"poehub_list_slots",json!({}))?,
        "skills": call(e,"get_skills",json!({}))?,
        "tree": call(e,"poehub_tree_state",json!({}))?,
        "config": call(e,"get_config",json!({}))?,
        "configVisibility":call(e,"config_visibility",json!({}))?["visibility"]
    }))
}
fn number(params: &Value, key: &str, max: u64) -> Result<u64, String> {
    params[key]
        .as_u64()
        .filter(|n| *n > 0 && *n <= max)
        .ok_or_else(|| format!("无效参数 {key}"))
}
fn text<'a>(params: &'a Value, key: &str, max: usize) -> Result<&'a str, String> {
    params[key]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= max)
        .ok_or_else(|| format!("无效参数 {key}"))
}

#[tauri::command]
pub async fn pob_action(
    app: tauri::AppHandle,
    window: tauri::Webview,
    game: String,
    action: String,
    mut params: Value,
) -> Result<Value, String> {
    super::authorize(&window)?;
    if !["poe1", "poe2"].contains(&game.as_str()) {
        return Err("未知游戏".into());
    }
    if ["trade_preview", "trade_equip"].contains(&action.as_str()) {
        let id = text(&params, "listingId", 128)?;
        let item = app
            .state::<super::native_trade::TradeState>()
            .item(&game, id)?;
        params["tradeItem"] = item;
    }
    let packaged = app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("pob");
    let resources = if cfg!(debug_assertions) && !packaged.join("poe2/manifest.xml").is_file() {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources")
    } else {
        packaged
    };
    let user = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("calculations")
        .join(&game);
    tauri::async_runtime::spawn_blocking(move || {
        execute(
            &app.state::<PobState>(),
            &resources,
            &user,
            &game,
            &action,
            &params,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

fn execute(
    state: &PobState,
    resources: &std::path::Path,
    user: &std::path::Path,
    game: &str,
    action: &str,
    params: &Value,
) -> Result<Value, String> {
    if action == "locale" {
        let mut entries = serde_json::Map::new();
        for name in ["items", "uniques", "gems", "stats", "passives", "aliases"] {
            if name == "aliases"
                && !resources
                    .join("locale")
                    .join(game)
                    .join("aliases.json")
                    .is_file()
            {
                continue;
            }
            let value: Value = serde_json::from_slice(
                &std::fs::read(
                    resources
                        .join("locale")
                        .join(game)
                        .join(format!("{name}.json")),
                )
                .map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            entries.extend(
                value["entries"]
                    .as_object()
                    .ok_or("中文词典不可用")?
                    .clone(),
            );
        }
        return Ok(Value::Object(entries));
    }
    let mut sessions = state.0.lock().map_err(|_| "计算会话不可用")?;
    // Each game has two live builds. Revisions are unique across both so
    // queued edits always reach their original build, even after switching.
    let simulation_key = format!("{game}:simulation");
    let simulated = sessions.get(&simulation_key);
    let next_revision = sessions.get(game).into_iter().chain(simulated)
        .map(|s| s.revision).max().unwrap_or(0) + 1;
    let simulation = match action {
        "classes" | "create" => true,
        "load" => params["simulation"].as_bool().unwrap_or(false),
        "wegame" => false,
        _ => simulated.is_some_and(|s| s.revision != 0 && Some(s.revision) == params["revision"].as_u64()),
    };
    let key = if simulation { simulation_key.as_str() } else { game };
    let simulation_user = user.join("simulation");
    let user = if simulation { simulation_user.as_path() } else { user };
    if ["load", "wegame", "classes", "create"].contains(&action) {
        let xml = if action == "load" {
            text(&params, "xml", 2 * 1024 * 1024)?.to_owned()
        } else {
            String::new()
        };
        if action == "load" {
            checked_xml(&game, &xml)?;
        }
        if action == "wegame"
            && (game != "poe2" || params["snapshot"].to_string().len() > 8_000_000)
        {
            return Err("WeGame 快照无效".into());
        }
        if !sessions.contains_key(key) {
            pob_engine::install_tls_provider();
            let root = if game == "poe2" {
                super::engine_update::active(resources, user)
            } else { resources.join(game) };
            let engine = EngineHandle::spawn(EngineConfig {
                pob_root: root.clone(),
                user_dir: user.join("profile"),
                cache_dir: Some(user.join("cache").join(super::engine_update::version(&root))),
                data_dir: None,
            });
            engine
                .wait_ready()
                .map_err(|e| format!("PoB 引擎启动失败：{e}"))?;
            sessions.insert(
                key.to_owned(),
                Session {
                    root,
                    engine,
                    preview_engine: None,
                    original: String::new(),
                    revision: 0,
                    budget: [0; 3],
                    original_budget: [0; 3],
                    simulation: false,
                },
            );
        }
        let s = sessions.get_mut(key).unwrap();
        if action == "classes" {
            return call(&s.engine, "list_classes", json!({}));
        }
        if action == "create" {
            let level = number(params, "level", 100)?;
            let class_id = params["classId"]
                .as_u64()
                .filter(|id| *id <= 20)
                .ok_or("无效职业")?;
            replace_build(
                &s.engine,
                "new_build",
                json!({"name":"模拟角色","level":level,"classId":class_id,"ascendClassId":params["ascendClassId"].as_u64().unwrap_or(0)}),
            )?;
            s.revision = next_revision;
            return call(&s.engine, "save_build_xml", json!({}));
        }
        if action == "wegame" {
            let locale = super::pob_locale::Locale::load(&resources.join("locale/poe2"))?;
            let (character, mut warnings) = locale.character(&params["snapshot"])?;
            let imported = replace_build(
                &s.engine,
                "poehub_import_character",
                json!({"data":character.to_string()}),
            )?;
            let current = super::engine_update::tree(&s.root);
            if imported["treeVersion"] != current {
                warnings.push(format!("分享数据匹配旧版天赋树 {}，已保留对应节点；数值使用当前 PoB {current} 规则，请核对旧装备与未识别词缀。", imported["treeVersion"].as_str().unwrap_or("未知")));
            }
            warnings.push("WeGame 未提供天赋版本号，已按节点匹配选择版本，请核对天赋树。".into());
            let saved = call(&s.engine, "save_build_xml", json!({}))?;
            s.revision = next_revision;
            let skill_names: Vec<Vec<String>> = character["skills"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|skill| {
                    std::iter::once(skill)
                        .chain(skill["socketedItems"].as_array().into_iter().flatten())
                        .map(|gem| gem["typeLine"].as_str().unwrap_or("").to_owned())
                        .collect()
                })
                .collect();
            return Ok(json!({"xml":saved["xml"],"warnings":warnings,"skillNames":skill_names}));
        }
        replace_build(
            &s.engine,
            "load_build_xml",
            json!({"xml":xml,"name":"poeHub 构筑"}),
        )?;
        s.original = xml;
        s.simulation = params["simulation"].as_bool().unwrap_or(false);
        s.budget = if s.simulation {
            simulation_budget(&s.engine, params)?
        } else {
            point_cost(&call(&s.engine, "poehub_tree_state", json!({}))?)
        };
        s.original_budget = s.budget;
        s.revision = next_revision;
        return snapshot(s);
    }
    let s = sessions.get_mut(key).ok_or("请先导入构筑")?;
    if params["revision"].as_u64() != Some(s.revision) {
        return Err("构筑已变化，请重新操作".into());
    }
    match action {
        "reload_engine" if game == "poe2" => {
            let root = super::engine_update::active(resources,user);
            if root == s.root { return snapshot(s); }
            // Only replace the live session once its complete XML has recalculated.
            let saved = call(&s.engine, "save_build_xml", json!({}))?;
            let engine = EngineHandle::spawn(EngineConfig {
                pob_root: root.clone(),
                user_dir: user.join("profile"),
                cache_dir: Some(user.join("cache").join(super::engine_update::version(&root))),
                data_dir: None,
            });
            engine.wait_ready().map_err(|e|format!("新引擎加载失败，保留原构筑：{e}"))?;
            call(&engine,"load_build_xml",json!({"xml":saved["xml"]}))?;
            let candidate = Session {
                root,engine,preview_engine:None, original:s.original.clone(),
                revision:next_revision, budget:s.budget,original_budget:s.original_budget,simulation:s.simulation
            };
            let result=snapshot(&candidate)?;
            *s=candidate;
            return Ok(result);
        }
        "classes" => return call(&s.engine, "list_classes", json!({})),
        "gems" => return call(&s.engine, "list_gems", json!({"limit":3000,"maxLevel":0})),
        "simulation_settings" => {
            if !s.simulation {
                return Err("请先创建模拟角色".into());
            }
            let saved = call(&s.engine, "save_build_xml", json!({}))?;
            let result = (|| -> Result<[u64; 3], String> {
                call(
                    &s.engine,
                    "set_level",
                    json!({"level":number(params,"level",100)?}),
                )?;
                if let Some(id) = params["ascendClassId"].as_u64() {
                    let classes = call(&s.engine, "list_classes", json!({}))?;
                    let current = call(&s.engine, "get_build", json!({}))?;
                    let valid = id == 0
                        || classes["classes"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .any(|c| {
                                c["name"] == current["className"]
                                    && c["ascendancies"]
                                        .as_array()
                                        .into_iter()
                                        .flatten()
                                        .any(|a| a["id"].as_u64() == Some(id))
                            });
                    if !valid {
                        return Err("升华职业无效".into());
                    }
                    call(
                        &s.engine,
                        "select_class",
                        json!({"ascendClassId":id,"strict":true}),
                    )?;
                }
                let budget = simulation_budget(&s.engine, params)?;
                let used = point_cost(&call(&s.engine, "poehub_tree_state", json!({}))?);
                if used.iter().zip(budget).any(|(used, max)| *used > max) {
                    return Err("已分配天赋超过新点数上限，请先退点再调整等级或预算".into());
                }
                Ok(budget)
            })();
            match result {
                Ok(budget) => s.budget = budget,
                Err(error) => {
                    call(&s.engine, "load_build_xml", json!({"xml":saved["xml"]}))?;
                    return Err(error);
                }
            }
        }
        "simulation_limits" => {
            return call(
                &s.engine,
                "stage_limits",
                json!({"level":number(params,"level",100)?}),
            )
        }
        "skill_rules" => return call(&s.engine, "poehub_skill_rules", params.clone()),
        "valid_supports" => {
            return call(
                &s.engine,
                "list_valid_supports",
                json!({"groupIndex":number(params,"groupIndex",500)?,"limit":0}),
            )
        }
        "remove_skill_group" => {
            call(
                &s.engine,
                "remove_socket_group",
                json!({"index":number(params,"groupIndex",500)?}),
            )?;
        }
        "add_skill" => {
            let gem = text(params, "name", 160)?;
            call(
                &s.engine,
                "poehub_validate_skill_add",
                json!({"name":gem,"groupIndex":params["groupIndex"].as_u64().unwrap_or(0)}),
            )?;
            let saved = call(&s.engine, "save_build_xml", json!({}))?;
            let result = (|| -> Result<(), String> {
                let group = if let Some(group) = params["groupIndex"]
                    .as_u64()
                    .filter(|id| *id > 0 && *id <= 500)
                {
                    group
                } else {
                    call(&s.engine, "add_socket_group", json!({"label":gem}))?["groupIndex"]
                        .as_u64()
                        .ok_or("无法创建技能组")?
                };
                call(
                    &s.engine,
                    "add_gem",
                    json!({"groupIndex":group,"nameSpec":gem,"strict":true}),
                )?;
                Ok(())
            })();
            if let Err(error) = result {
                call(&s.engine, "load_build_xml", json!({"xml":saved["xml"]}))?;
                return Err(error);
            }
        }
        "remove_gem" => {
            call(
                &s.engine,
                "poehub_remove_gem",
                json!({"groupIndex":number(params,"groupIndex",500)?,"gemIndex":number(params,"gemIndex",100)?}),
            )?;
        }
        "replace_gem" => {
            let mut arguments = json!({"groupIndex":number(params,"groupIndex",500)?,"gemIndex":number(params,"gemIndex",100)?});
            if let Some(id) = params["gemId"]
                .as_str()
                .filter(|id| !id.is_empty() && id.len() <= 200)
            {
                arguments["gemId"] = json!(id);
            } else {
                arguments["name"] = json!(text(params, "name", 160)?);
            }
            call(&s.engine, "poehub_replace_gem", arguments)?;
        }
        "skill_dps" => {
            let worker = calculation_worker(s, resources, user, game)?;
            let saved = call(&s.engine, "save_build_xml", json!({}))?;
            call(&worker, "load_build_xml", json!({"xml":saved["xml"]}))?;
            let mut result = call(&worker, "poehub_skill_dps", json!({}))?;
            result["revision"] = json!(s.revision);
            return Ok(result);
        }
        "tree_layout" => return call(&s.engine, "poehub_tree_layout", json!({})),
        "tree_art" => return call(&s.engine, "poehub_tree_art", json!({})),
        "config_options" => return call(&s.engine, "list_config_options", json!({})),
        "config_mods" => return call(&s.engine, "get_custom_mods", json!({})),
        "gem_tooltip" => {
            return call(
                &s.engine,
                "gem_tooltip",
                json!({"groupIndex":number(params,"groupIndex",500)?,"gemIndex":number(params,"gemIndex",100)?}),
            )
        }
        "item_tooltip" => {
            return call(
                &s.engine,
                "item_tooltip",
                json!({"itemId":number(params,"itemId",u32::MAX as u64)?,"slotName":false,"statDifferences":false}),
            )
        }
        "path_advice" => {
            let stat = text(params, "stat", 32)?;
            if !matches!(stat,"CombinedDPS" | "Life" | "EnergyShield" | "TotalEHP") {
                return Err("未知收益目标".into());
            }
            return call(
                &s.engine,
                "poehub_path_advice",
                json!({"stat":stat,"depth":number(params,"depth",5)?}),
            );
        }
        "node_path" => {
            return call(
                &s.engine,
                "node_path",
                json!({"id":number(params,"id",u32::MAX as u64)?}),
            )
        }
        "node_info" => {
            return call(
                &s.engine,
                "node_info",
                json!({"id":number(&params,"id",u32::MAX as u64)?}),
            )
        }
        "tree_click" | "mastery" | "node_option" | "tree_undo" | "tree_redo" => {
            call(
                &s.engine,
                "checkpoint",
                json!({"label":"poehub-tree-transaction"}),
            )?;
            let method = if action == "mastery" {
                "select_mastery"
            } else if action == "node_option" {
                "select_node_option"
            } else if action == "tree_click" {
                "poehub_tree_click"
            } else {
                action
            };
            let arguments = if action == "mastery" {
                json!({"id":number(&params,"id",u32::MAX as u64)?,"effect":number(&params,"effect",u32::MAX as u64)?})
            } else if action == "node_option" {
                json!({"id":number(&params,"id",u32::MAX as u64)?,"option":number(&params,"option",u32::MAX as u64)?})
            } else if action == "tree_click" {
                json!({"id":number(&params,"id",u32::MAX as u64)?,"attribute":number(&params,"attribute",3)?})
            } else {
                json!({})
            };
            let result = call(&s.engine, method, arguments)?;
            let cost = point_cost(&call(&s.engine, "poehub_tree_state", json!({}))?);
            if cost
                .iter()
                .zip(s.budget)
                .any(|(used, budget)| *used > budget)
            {
                call(
                    &s.engine,
                    "rollback",
                    json!({"label":"poehub-tree-transaction"}),
                )?;
                return Err("超出导入角色可用天赋点，请先取消其他节点".into());
            }
            s.revision = next_revision;
            let mut view = snapshot(s)?;
            view["interaction"] = result;
            return Ok(view);
        }
        "trade_preview" | "trade_equip" => {
            let locale = super::pob_locale::Locale::load(&resources.join("locale").join(game))?;
            let (item, warnings) = locale.trade_item(&params["tradeItem"])?;
            let slot = text(&params, "slot", 128)?;
            let auto_slot = action == "trade_preview" && params["autoSlot"] == true;
            let arguments = json!({"item":item,"slot":slot,"apply":true,"autoSlot":auto_slot});
            // Check the post-swap stats on the isolated worker before touching
            // the live build, including its equipment inventory and undo history.
            let mut result = preview_build(s, resources, user, game, arguments.clone())?;
            if action == "trade_preview" {
                result["warnings"] = json!(warnings);
                return Ok(result);
            }
            let missing = result["requirementsShort"].as_array().ok_or("无法确认穿戴条件")?;
            if !missing.is_empty() {
                let reason = missing.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" ");
                return Err(format!("未穿戴。{reason}"));
            }
            call(&s.engine, "poehub_trade_item", arguments)?;
        }
        "preview" | "equip" => {
            let input = text(&params, "text", 128 * 1024)?;
            let translated;
            let raw = if input
                .chars()
                .any(|c| ('\u{3400}'..='\u{9fff}').contains(&c))
            {
                translated = super::pob_locale::Locale::load(&resources.join("locale").join(game))?
                    .item_text(input)?;
                &translated
            } else {
                input
            };
            let slot = text(&params, "slot", 128)?;
            let auto_slot = action == "preview" && params["autoSlot"] == true;
            let arguments = json!({"text":raw,"slot":slot,"apply":true,"autoSlot":auto_slot});
            let preview = if action == "preview" {
                preview_build(s, resources, user, game, arguments)?
            } else {
                call(&s.engine, "poehub_trade_item", arguments)?
            };
            if action == "preview" {
                return Ok(preview);
            }
        }
        "main_skill" => {
            call(
                &s.engine,
                "set_main_skill",
                json!({"index":number(&params,"index",500)?}),
            )?;
        }
        "active_skill" => {
            call(
                &s.engine,
                "set_socket_group",
                json!({"index":number(params,"groupIndex",500)?,"mainActiveSkill":number(params,"index",100)?}),
            )?;
        }
        "item_rolls" => {
            return call(
                &s.engine,
                "poehub_item_rolls",
                json!({"itemId":number(params,"itemId",u32::MAX as u64)?}),
            )
        }
        "edit_roll" => {
            let section = text(params, "section", 16)?;
            if !["implicit", "explicit", "enchant"].contains(&section) {
                return Err("无效词条分组".into());
            }
            call(
                &s.engine,
                "poehub_edit_roll",
                json!({"itemId":number(params,"itemId",u32::MAX as u64)?,"section":section,"index":number(params,"index",100)?,"option":number(params,"option",2000)?}),
            )?;
        }
        "equip_owned" => {
            call(
                &s.engine,
                "poehub_equip_owned",
                json!({"itemId":number(params,"itemId",u32::MAX as u64)?}),
            )?;
        }
        "unequip" => {
            call(
                &s.engine,
                "unequip_item",
                json!({"slot":text(params,"slot",128)?}),
            )?;
        }
        "weapon_set" => {
            call(
                &s.engine,
                "poehub_set_weapon_set",
                json!({"set":number(&params,"set",if game == "poe2" { 3 } else { 2 })?}),
            )?;
        }
        "gem" => {
            let level = number(&params, "level", 100)?;
            let quality = params["quality"]
                .as_u64()
                .filter(|q| *q <= 100)
                .ok_or("无效品质")?;
            let mut arguments = json!({"groupIndex":number(&params,"groupIndex",500)?,"gemIndex":number(&params,"gemIndex",100)?,"level":level,"quality":quality,"enabled":params["enabled"].as_bool().ok_or("无效宝石状态")?,"strict":true});
            if params.get("nameSpec").is_some() {
                arguments["nameSpec"] = json!(text(params, "nameSpec", 160)?);
            }
            call(&s.engine, "set_gem", arguments)?;
        }
        "config" => {
            let var = text(&params, "var", 100)?;
            if !params["value"].is_null()
                && !params["value"].is_boolean()
                && !params["value"].is_number()
                && !params["value"].as_str().is_some_and(|s| s.len() <= 200)
            {
                return Err("无效配置值".into());
            }
            call(
                &s.engine,
                "set_config",
                json!({"var":var,"value":params["value"],"strict":true}),
            )?;
        }
        "config_select_set" => {
            let id = number(&params, "id", u32::MAX as u64)?;
            call(&s.engine, "select_config_set", json!({ "id": id }))?;
        }
        "config_set_mod" => {
            let index = number(&params, "index", 10_000)?;
            let mut args = json!({ "index": index });
            if let Some(title) = params["title"].as_str().filter(|title| title.len() <= 200) {
                args["title"] = json!(title);
            }
            if let Some(enabled) = params["enabled"].as_bool() {
                args["enabled"] = json!(enabled);
            }
            if let Some(text) = params["text"].as_str().filter(|text| text.len() <= 65_536) {
                args["text"] = json!(text);
            }
            if args.as_object().is_some_and(|fields| fields.len() == 1) {
                return Err("无效词缀组配置".into());
            }
            call(&s.engine, "set_custom_mod_block", args)?;
        }
        "config_add_mod" => {
            call(&s.engine, "add_custom_mod_block", json!({}))?;
        }
        "config_remove_mod" => {
            let index = number(&params, "index", 10_000)?;
            call(&s.engine, "delete_custom_mod_block", json!({ "index": index }))?;
        }
        "reset" => {
            s.budget = s.original_budget;
            call(
                &s.engine,
                "load_build_xml",
                json!({"xml":s.original,"name":"poeHub 构筑"}),
            )?;
        }
        "export" => return call(&s.engine, "save_build_xml", json!({})),
        "export_code" => return call(&s.engine, "save_build_code", json!({})),
        "snapshot" => return snapshot(s),
        _ => return Err("不支持的计算操作".into()),
    }
    s.revision = next_revision;
    snapshot(s)
}

fn simulation_budget(engine: &EngineHandle, params: &Value) -> Result<[u64; 3], String> {
    let limits = call(engine, "stage_limits", json!({}))?;
    let build = call(engine, "get_build", json!({}))?;
    let level = build["level"].as_u64().unwrap_or(1).saturating_sub(1);
    let quest = params["questPoints"].as_u64().unwrap_or(0);
    let asc = params["ascendancyPoints"].as_u64().unwrap_or(0);
    let max = limits["passivePointsMax"].as_u64().unwrap_or(level);
    if quest > max.saturating_sub(level) {
        return Err(format!(
            "此等级的任务点最多可设为 {}，请核对任务进度",
            max.saturating_sub(level)
        ));
    }
    if asc > limits["maxAscendancyPoints"].as_u64().unwrap_or(0) || asc % 2 != 0 {
        return Err("升华点超过当前等级的规划范围，或不是偶数".into());
    }
    Ok([level + quest, asc, 0])
}

fn point_cost(tree: &Value) -> [u64; 3] {
    [
        "passivePointsSpent",
        "ascendancyPointsUsed",
        "secondaryAscendancyPointsUsed",
    ]
    .map(|key| tree[key].as_u64().unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "Uses a locally installed PoE2 engine and an isolated session"]
    fn switch_engine_with_live_build() {
        let resources=PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let dir=tempfile::tempdir().unwrap();
        let state=PobState::default();
        let user=dir.path();
        let run=|action, params| execute(&state,&resources,user,"poe2",action,&params).unwrap();
        let classes=run("classes",json!({}));
        let cls=classes["classes"].as_array().unwrap().iter().find(|s|s["name"]=="Witch").unwrap();
        let xml=run("create",json!({"level":90,"classId":cls["id"]}));
        let original=run("load",json!({"xml":xml["xml"]}));
        let before=run("add_skill",json!({"revision":original["revision"],"name":"Fireball"}));
        let dir=PathBuf::from(std::env::var("POB_UPDATE_TEST_DIR").unwrap());
        let isolated=user.join("engines");
        let selection=std::fs::read(dir.join("selection.json")).unwrap();
        let id=serde_json::from_slice::<Value>(&selection).unwrap()["current"].as_str().unwrap().to_owned();
        assert!(id.starts_with("engine-") && id.chars().all(|c|c.is_ascii_alphanumeric()||c=='-'));
        fn duplicate(source:&std::path::Path,target:&std::path::Path){
            std::fs::create_dir_all(target).unwrap();
            for file in std::fs::read_dir(source).unwrap(){
                let f=file.unwrap();let path=target.join(f.file_name());
                if f.file_type().unwrap().is_dir(){duplicate(&f.path(),&path);}else{std::fs::copy(f.path(),path).unwrap();}
            }
        }
        duplicate(&dir.join(&id),&isolated.join(&id));
        std::fs::write(isolated.join("selection.json"),selection).unwrap();
        let after=run("reload_engine",json!({"revision":before["revision"]}));
        assert_ne!(before["engineVersion"],after["engineVersion"]);
        assert_eq!(before["build"]["level"],after["build"]["level"]);
        assert!(after["skills"].to_string().contains("Fireball"));
        assert!(after["stats"]["stats"]["CombinedDPS"].as_f64().unwrap()>0.0);
    }
    #[test]
    fn validates_game_xml_and_blocks_entities() {
        assert!(checked_xml("poe1", "<PathOfBuilding></PathOfBuilding>").is_ok());
        assert!(checked_xml("poe2", "<PathOfBuilding2></PathOfBuilding2>").is_ok());
        assert!(checked_xml("poe2", "<PathOfBuilding></PathOfBuilding>").is_err());
        assert!(checked_xml("poe1", "<!DOCTYPE a><PathOfBuilding/>").is_err());
        assert!(text(&json!({"text":"x"}), "text", 0).is_err());
        assert!(number(&json!({"index":0}), "index", 500).is_err());
    }
    #[test]
    #[ignore = "requires POB_SHARE_SNAPSHOT and bundled engine"]
    fn imported_share_preserves_current_item_bases_after_round_trip() {
        let Ok(path) = std::env::var("POB_SHARE_SNAPSHOT") else {
            return;
        };
        pob_engine::install_tls_provider();
        let snapshot: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let user = std::env::temp_dir().join("poehub-share-regression");
        let state = PobState::default();
        let localized = execute(&state, &resources, &user, "poe2", "locale", &json!({})).unwrap();
        assert_eq!(localized["Radiant Focus"], "辉光法器");
        assert_eq!(localized["Searing Wand"], "灼热法杖");
        let imported = execute(
            &state,
            &resources,
            &user,
            "poe2",
            "wegame",
            &json!({"snapshot":snapshot}),
        )
        .unwrap();
        let loaded = execute(
            &state,
            &resources,
            &user,
            "poe2",
            "load",
            &json!({"xml":imported["xml"]}),
        )
        .unwrap();
        let items = loaded["items"]["items"].as_array().unwrap();
        for base in ["Radiant Focus", "Searing Wand", "Runeforged Votive Raiment"] {
            assert!(
                items.iter().any(|item| item["raw"]
                    .as_str()
                    .unwrap_or("")
                    .lines()
                    .any(|line| line.trim() == base)),
                "the imported build must retain {base}"
            );
        }
        assert!(loaded["build"]["level"].as_u64().unwrap() <= 100);
        assert!(loaded["stats"]["stats"].is_object());
        eprintln!("Share imported successfully: {} native items", items.len());
    }
    #[test]
    #[ignore = "requires POB_AUDIT_SNAPSHOT and bundled engine"]
    fn audit_current_calculation() {
        let Ok(path) = std::env::var("POB_AUDIT_SNAPSHOT") else {
            return;
        };
        pob_engine::install_tls_provider();
        let data: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let user = std::env::temp_dir().join("poehub-audit");
        let state = PobState::default();
        let imported = execute(
            &state,
            &resources,
            &user,
            "poe2",
            "wegame",
            &json!({"snapshot":data}),
        )
        .unwrap();
        let loaded = execute(
            &state,
            &resources,
            &user,
            "poe2",
            "load",
            &json!({"xml":imported["xml"]}),
        )
        .unwrap();
        let skill_dps = execute(&state, &resources, &user, "poe2", "skill_dps", &json!({"revision":loaded["revision"]})).unwrap();
        let imported_jewels = loaded["slots"]["slots"].as_array().unwrap().iter()
            .filter(|slot| slot["nodeId"].is_number() && slot["itemId"].as_u64().unwrap_or(0) > 0 && slot["inactive"] != true)
            .count();
        let source_jewels = data["jewels"]["jewel_data"].as_str()
            .and_then(|raw| serde_json::from_str::<Vec<Value>>(raw).ok()).unwrap_or_default();
        assert_eq!(imported_jewels, source_jewels.len(), "shared jewels must remain in active tree sockets");
        let mut report = json!({"skills":loaded["skills"],"skillDps":skill_dps,"notCounted":loaded["sidebar"]["notCounted"],"warnings":loaded["sidebar"]["warnings"],"conversionWarnings":imported["warnings"],"dps":loaded["stats"]["stats"]["CombinedDPS"]});
        if let Some(target) = loaded["skills"]["socketGroups"].as_array().into_iter().flatten().find(|group|
            group["gems"][0]["skillId"] == "TriggeredElementalDischargeOnConsumeIgnitePlayer"
        ) {
            let run = |action, params| execute(&state,&resources,&user,"poe2",action,&params).unwrap();
            let selected = run("main_skill", json!({"revision":loaded["revision"],"index":target["index"]}));
            assert_eq!(selected["stats"]["stats"]["TriggerRateUnavailable"], true);
            let demon = run("config", json!({"revision":selected["revision"],"var":"inDemonForm","value":true}));
            let stacked = run("config", json!({"revision":demon["revision"],"var":"demonFormStacks","value":10}));
            let ordinary = run("config", json!({"revision":stacked["revision"],"var":"enemyIsBoss","value":"None"}));
            let human = run("config", json!({"revision":ordinary["revision"],"var":"inDemonForm","value":false}));
            report["discharge"] = json!({
                "default":selected["stats"]["stats"],
                "demon10":stacked["stats"]["stats"],
                "ordinary":ordinary["stats"]["stats"],
                "human":human["stats"]["stats"],
                "config":stacked["config"]["config"],
            });
            let engine = state.0.lock().unwrap()["poe2"].engine.clone();
            if target["gems"][0]["level"] == 20 {
                if let Some(mastery) = target["gems"].as_array().into_iter().flatten()
                    .find(|gem| gem["skillId"] == "SupportFireMasteryPlayer" && gem["enabled"] == true)
                {
                    if loaded["engineVersion"] == "0.26.0" {assert_eq!(selected["stats"]["stats"]["FireMinBase"].as_f64(), Some(348.0),
                        "the wand's level 20 skill reaches level 21 with Fire Mastery");}
                    let toggle_mastery = |enabled| call(&engine, "set_gem", json!({
                        "groupIndex":target["index"], "gemIndex":mastery["index"], "enabled":enabled
                    })).unwrap();
                    toggle_mastery(false);
                    let base = call(&engine, "get_stats", json!({"fields":["FireMinBase"]})).unwrap();
                    if loaded["engineVersion"] == "0.26.0" {assert_eq!(base["stats"]["FireMinBase"].as_f64(), Some(301.0));}
                    let without = base["stats"]["FireMinBase"].as_f64().unwrap();
                    toggle_mastery(true);
                    let enabled = call(&engine, "get_stats", json!({"fields":["FireMinBase"]})).unwrap();
                    let with = enabled["stats"]["FireMinBase"].as_f64().unwrap();
                    report["discharge"]["fireMastery"] = json!({"on":with,"off":without});
                    assert!(with >= without && without > 0.0);
                    if loaded["engineVersion"] == "0.28.0" {
                        // Native skill data caps the fire minimum at 1325 (level 30).
                        assert_eq!(with, 1325.0);
                        if with == without { assert_eq!(without, 1325.0); }
                    }
                }
            }
            call(&engine, "calc_skill", json!({"group":target["index"],"activeSkill":1})).unwrap();
            call(&engine, "set_config", json!({"var":"inDemonForm","value":true})).unwrap();
            call(&engine, "calc_mode", json!({"mode":"BUFFED"})).unwrap();
            let sections = call(&engine, "calc_sections", json!({})).unwrap();
            let hit = sections["sections"].as_array().into_iter().flatten()
                .flat_map(|section| section["subSections"].as_array().into_iter().flatten())
                .flat_map(|section| section["rows"].as_array().into_iter().flatten())
                .find(|row| row["label"] == "Skill Average Hit")
                .map(|row| row["cells"][0]["text"].clone())
                .unwrap_or(Value::Null);
            report["discharge"]["buffedAverageHit"] = hit;
        }
        assert!(
            report["warnings"]
                .as_array()
                .unwrap()
                .iter()
                .all(|w| !w.as_str().unwrap_or("").contains("too many gem groups")),
            "item-granted skills must not consume normal skill slots"
        );
        assert!(
            report["notCounted"]["items"]
                .as_array()
                .unwrap()
                .iter()
                .all(
                    |item| item["lines"].as_array().unwrap().iter().all(|line| !line
                        .as_str()
                        .unwrap_or("")
                        .contains("Extra Lightning Damage"))
                ),
            "extra lightning damage must be handled by the native parser"
        );
        let audit_directory = resources.join("../../.pob-downloads");
        std::fs::create_dir_all(&audit_directory).unwrap();
        std::fs::write(
            audit_directory.join("current-calculation-audit.json"),
            serde_json::to_string_pretty(&report).unwrap(),
        )
        .unwrap();
        eprintln!(
            "unparsed={} dps={}",
            report["notCounted"]["count"], report["dps"]
        );
    }

    #[test]
    #[ignore = "requires bundled PoB resources"]
    fn owned_equipment_and_bounded_rolls_round_trip() {
        pob_engine::install_tls_provider();
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let user = std::env::temp_dir().join("poehub-roll-check");
        for game in ["poe1", "poe2"] {
            let state = PobState::default();
            let catalog = execute(&state, &resources, &user, game, "classes", &json!({})).unwrap();
            let class = catalog["classes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|class| class["name"] == "Witch")
                .unwrap();
            let created = execute(
                &state,
                &resources,
                &user,
                game,
                "create",
                &json!({"classId":class["id"],"level":90}),
            )
            .unwrap();
            let loaded = execute(
                &state,
                &resources,
                &user,
                game,
                "load",
                &json!({"xml":created["xml"]}),
            )
            .unwrap();
            let base = if game == "poe1" {
                "Leather Belt"
            } else {
                "Rawhide Belt"
            };
            let item = json!({"id":"roll-test-belt","name":"Roll Test","typeLine":base,"baseType":base,"frameType":2,"ilvl":30,"properties":[],"requirements":[],"explicitMods":["+26 to maximum Life"]});
            let worn = execute(
                &state,
                &resources,
                &user,
                game,
                "trade_equip",
                &json!({"revision":loaded["revision"],"slot":"Belt","tradeItem":item}),
            )
            .unwrap();
            let item_id = worn["slots"]["slots"]
                .as_array()
                .unwrap()
                .iter()
                .find(|slot| slot["slot"] == "Belt")
                .unwrap()["itemId"]
                .as_u64()
                .unwrap();
            let rolls = execute(
                &state,
                &resources,
                &user,
                game,
                "item_rolls",
                &json!({"revision":worn["revision"],"itemId":item_id}),
            )
            .unwrap();
            let row = rolls["modifiers"]
                .as_array()
                .unwrap()
                .iter()
                .find(|row| row["options"].as_array().unwrap().len() > 1)
                .unwrap_or_else(|| panic!("no inferred tier for {game}: {rolls}"));
            let last = row["options"].as_array().unwrap().len();
            let edited=execute(&state,&resources,&user,game,"edit_roll",&json!({"revision":worn["revision"],"itemId":item_id,"section":row["section"],"index":row["index"],"option":last})).unwrap();
            assert!(
                edited["stats"]["stats"]["Life"].as_f64().unwrap()
                    >= worn["stats"]["stats"]["Life"].as_f64().unwrap()
            );
            assert!(execute(&state,&resources,&user,game,"edit_roll",&json!({"revision":edited["revision"],"itemId":item_id,"section":row["section"],"index":row["index"],"option":2000})).is_err());
            let removed = execute(
                &state,
                &resources,
                &user,
                game,
                "unequip",
                &json!({"revision":edited["revision"],"slot":"Belt"}),
            )
            .unwrap();
            assert!(
                removed["items"]["items"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|item| item["id"].as_u64() == Some(item_id)),
                "unequipping must retain the actual inventory item"
            );
            let restored = execute(
                &state,
                &resources,
                &user,
                game,
                "equip_owned",
                &json!({"revision":removed["revision"],"itemId":item_id}),
            )
            .unwrap();
            assert_eq!(
                restored["stats"]["stats"]["Life"],
                edited["stats"]["stats"]["Life"]
            );
            let still = execute(
                &state,
                &resources,
                &user,
                game,
                "item_rolls",
                &json!({"revision":restored["revision"],"itemId":item_id}),
            )
            .unwrap();
            assert!(
                still["modifiers"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|row| row["options"].as_array().unwrap().len() > 1),
                "saving an edited item must preserve its tier bounds"
            );
        }
    }

    #[test]
    #[ignore = "requires bundled PoE2 resources"]
    fn poe2_advice_does_not_edit_build() {
        pob_engine::install_tls_provider();
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let user = std::env::temp_dir().join("poehub-advice-check");
        let state = PobState::default();
        let run = |action: &str, params: Value| {
            execute(&state, &resources, &user, "poe2", action, &params).unwrap()
        };
        let classes = run("classes", json!({}));
        let warrior = classes["classes"].as_array().unwrap().iter()
            .find(|class| class["name"] == "Warrior").unwrap();
        let build = run("create", json!({"classId":warrior["id"],"level":90}));
        let s = run("load",json!({"xml":build["xml"],"simulation":true}));
        let rev = &s["revision"];
        let before = run("export",json!({"revision":rev}));
        let paths = run("path_advice",json!({"revision":rev,"stat":"Life","depth":5}));
        assert!(!paths["rows"].as_array().unwrap().is_empty());
        assert_eq!(before["xml"],run("export",json!({"revision":rev}))["xml"]);
    }

    #[test]
    #[ignore = "requires bundled PoE2 resources"]
    fn config_sets_and_custom_modifiers_round_trip_through_workspace() {
        pob_engine::install_tls_provider();
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let user = std::env::temp_dir().join("poehub-config-check");
        let state = PobState::default();
        let run = |action: &str, params: Value| {
            execute(&state, &resources, &user, "poe2", action, &params).unwrap()
        };
        let xml = r#"<PathOfBuilding2><Build targetVersion="0_1" level="90" className="Witch"/><Config activeConfigSet="1"><ConfigSet id="1" title="Default"/><ConfigSet id="2" title="Boss"/></Config></PathOfBuilding2>"#;
        let loaded = run("load", json!({"xml":xml}));
        let options = run("config_options", json!({"revision":loaded["revision"]}));
        let options = options["options"].as_array().unwrap();
        assert!(options.iter().any(|option| option["var"] == "enemyIsBoss"));
        assert!(options.iter().all(|option| [
            "check", "list", "count", "countAllowZero", "integer", "float", "text",
        ].contains(&option["type"].as_str().unwrap_or(""))));
        let boss = run("config_select_set", json!({"revision":loaded["revision"],"id":2}));
        assert_eq!(boss["config"]["activeConfigSet"], 2);
        let life = boss["stats"]["stats"]["Life"].as_f64().unwrap();
        let edited = run("config_set_mod", json!({
            "revision":boss["revision"], "index":1, "title":"Life",
            "text":"+25 to maximum Life", "enabled":true,
        }));
        assert!(edited["stats"]["stats"]["Life"].as_f64().unwrap() > life);
        let blocks = run("config_mods", json!({"revision":edited["revision"]}));
        assert_eq!(blocks["blocks"][0]["text"], "+25 to maximum Life");
        let saved = run("export", json!({"revision":edited["revision"]}));
        let restored = run("load", saved);
        assert_eq!(restored["config"]["activeConfigSet"], 2);
        assert_eq!(restored["stats"]["stats"]["Life"], edited["stats"]["stats"]["Life"]);
        let default = run("config_select_set", json!({"revision":restored["revision"],"id":1}));
        assert_eq!(default["stats"]["stats"]["Life"].as_f64().unwrap(), life);
    }

    #[test]
    #[ignore = "requires both bundled PoB engines"]
    fn simulated_characters_share_the_native_calculation_and_budget_rules() {
        pob_engine::install_tls_provider();
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let user = std::env::temp_dir().join("poehub-simulation-check");
        for game in ["poe1", "poe2"] {
            let state = PobState::default();
            let catalog = execute(&state, &resources, &user, game, "classes", &json!({})).unwrap();
            let class = catalog["classes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["name"] == "Witch")
                .unwrap();

            let created = execute(
                &state,
                &resources,
                &user,
                game,
                "create",
                &json!({"classId":class["id"],"level":90}),
            )
            .unwrap();
            let loaded = execute(
                &state,
                &resources,
                &user,
                game,
                "load",
                &json!({"xml":created["xml"],"simulation":true}),
            )
            .unwrap();
            let imported = execute(&state, &resources, &user, game, "load",
                &json!({"xml":created["xml"]})).unwrap();
            assert_ne!(loaded["revision"], imported["revision"]);
            assert_eq!(loaded["build"]["level"], 90);
            assert_eq!(loaded["pointBudget"][0], 89);
            assert_eq!(loaded["pointBudget"][1], 0);
            if game == "poe2" {
                let layout = execute(&state, &resources, &user, game, "tree_layout",
                    &json!({"revision":loaded["revision"]})).unwrap();
                assert_eq!(layout["centerArt"]["image"], "ClassesWitch");
            }
            let settings = execute(&state,&resources,&user,game,"simulation_settings",&json!({"revision":loaded["revision"],"level":90,"questPoints":2,"ascendancyPoints":2,"ascendClassId":class["ascendancies"][0]["id"]})).unwrap();
            assert_eq!(settings["pointBudget"][0], 91);
            assert_eq!(settings["pointBudget"][1], 2);
            if game == "poe2" {
                let layout = execute(&state, &resources, &user, game, "tree_layout",
                    &json!({"revision":settings["revision"]})).unwrap();
                assert_eq!(layout["centerArt"]["image"],
                    format!("Classes{}", settings["build"]["ascendClassName"].as_str().unwrap()));
                let boots = json!({"id":"test-flax","typeLine":"Flax Sandals",
                    "baseType":"Flax Sandals","frameType":0,"ilvl":60,"identified":true,
                    "properties":[],"requirements":[],"explicitMods":[]});
                let pasted = execute(&state,&resources,&user,game,"preview",&json!({
                    "revision":settings["revision"],"slot":"Helmet","autoSlot":true,
                    "text":"稀有度: 稀有\n风暴之履\n麻布鞋履\n--------\n物品等级: 80\n--------\n移动速度提高 30%\n+105 生命上限\n火焰抗性 +32%\n冰霜抗性 +28%"
                })).unwrap();
                assert_eq!(pasted["slot"], "Boots");
                assert!(pasted["after"]["Life"].as_f64().unwrap() > pasted["before"]["Life"].as_f64().unwrap(), "{pasted}");
                for build in [&settings, &imported] {
                    let revision = &build["revision"];
                    let current = build["stats"]["stats"]["Int"].as_f64().unwrap() as i64;
                    let error = execute(&state, &resources, &user, game, "trade_equip",
                        &json!({"revision":revision,"tradeItem":boots,"slot":"Boots"})).unwrap_err();
                    assert!(error.contains(&format!("智慧当前 {current}，需要 60，还差 {}", 60-current)), "{error}");
                    let unchanged = execute(&state, &resources, &user, game, "snapshot",
                        &json!({"revision":revision})).unwrap();
                    assert_eq!(unchanged["items"], build["items"]);
                    assert_eq!(unchanged["stats"], build["stats"]);
                }
            }
            let ring = json!({"id":"auto-ring-test","name":"","typeLine":"Iron Ring","baseType":"Iron Ring","frameType":0,"ilvl":1,"properties":[],"requirements":[],"implicitMods":["+10 to maximum Life"]});
            assert!(execute(&state, &resources, &user, game, "export",
                &json!({"revision":imported["revision"]})).is_ok());
            let ring_preview = execute(&state,&resources,&user,game,"trade_preview",&json!({"revision":settings["revision"],"tradeItem":ring,"slot":"Helmet","autoSlot":true})).unwrap();
            assert!(
                ["Ring 1", "Ring 2"].contains(&ring_preview["slot"].as_str().unwrap()),
                "native slot matching must put a ring into a ring slot"
            );
            assert!(
                execute(
                    &state,
                    &resources,
                    &user,
                    game,
                    "trade_preview",
                    &json!({"revision":settings["revision"],"tradeItem":ring,"slot":"Helmet"})
                )
                .is_err(),
                "explicit drag target remains strict"
            );
            let unchanged = execute(
                &state,
                &resources,
                &user,
                game,
                "snapshot",
                &json!({"revision":settings["revision"]}),
            )
            .unwrap();
            assert_eq!(
                unchanged["stats"]["stats"]["Life"], settings["stats"]["stats"]["Life"],
                "auto-preview must not mutate the live build"
            );
            let with_skill = execute(
                &state,
                &resources,
                &user,
                game,
                "add_skill",
                &json!({"revision":settings["revision"],"name":"Fireball"}),
            )
            .unwrap();
            assert!(with_skill["skills"]["socketGroups"]
                .as_array()
                .unwrap()
                .iter()
                .any(|g| g["gems"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|g| g["name"] == "Fireball")));
            assert!(
                with_skill["stats"]["stats"]["CombinedDPS"]
                    .as_f64()
                    .unwrap_or(0.0)
                    > 0.0
            );
            let skill_damage = execute(
                &state,
                &resources,
                &user,
                game,
                "skill_dps",
                &json!({"revision":with_skill["revision"]}),
            )
            .unwrap();
            assert!(execute(&state,&resources,&user,game,"add_skill",&json!({"revision":with_skill["revision"],"groupIndex":with_skill["skills"]["mainSocketGroup"],"name":"Fireball"})).is_err(), "active gems must not be appended as supports");
            assert!(execute(&state,&resources,&user,game,"simulation_settings",&json!({"revision":with_skill["revision"],"level":10000,"questPoints":0,"ascendancyPoints":0})).is_err(), "level must never exceed 100");
            let group = with_skill["skills"]["mainSocketGroup"].as_u64().unwrap();
            let supports = execute(
                &state,
                &resources,
                &user,
                game,
                "valid_supports",
                &json!({"revision":with_skill["revision"],"groupIndex":group}),
            )
            .unwrap();
            assert!(
                !supports["supports"].as_array().unwrap().is_empty(),
                "Fireball should have compatible native supports"
            );
            let dps = skill_damage["groups"]
                .as_array()
                .unwrap()
                .iter()
                .find(|g| g["index"].as_u64() == Some(group))
                .unwrap()["dps"]
                .as_f64()
                .unwrap();
            let expected = with_skill["stats"]["stats"]["CombinedDPS"]
                .as_f64()
                .unwrap();
            assert!(
                (dps - expected).abs() < 1e-6,
                "per-skill DPS must match native main-skill calculation"
            );
            if game == "poe2" {
                let preview = execute(&state, &resources, &user, game, "preview",
                    &json!({"revision":with_skill["revision"], "slot":"Ring 1",
                        "text":"Rarity: Rare\nSpell Test\nGold Ring\nItem Level: 80\nImplicits: 0\n30% increased Fire Damage"})).unwrap();
                assert_eq!(preview["before"]["CombinedDPS"], with_skill["stats"]["stats"]["CombinedDPS"]);
                assert!(preview["after"]["CombinedDPS"].as_f64().unwrap() > expected);
            }
            let live = execute(
                &state,
                &resources,
                &user,
                game,
                "snapshot",
                &json!({"revision":with_skill["revision"]}),
            )
            .unwrap();
            assert_eq!(
                live["skills"]["mainSocketGroup"],
                with_skill["skills"]["mainSocketGroup"]
            );
            assert_eq!(
                live["stats"]["stats"]["CombinedDPS"],
                with_skill["stats"]["stats"]["CombinedDPS"]
            );
            assert!(execute(&state,&resources,&user,game,"simulation_settings",&json!({"revision":with_skill["revision"],"level":90,"questPoints":999,"ascendancyPoints":2})).is_err());
            let still = execute(
                &state,
                &resources,
                &user,
                game,
                "snapshot",
                &json!({"revision":with_skill["revision"]}),
            )
            .unwrap();
            assert_eq!(still["pointBudget"], with_skill["pointBudget"]);
            assert_eq!(
                still["stats"]["stats"]["CombinedDPS"],
                with_skill["stats"]["stats"]["CombinedDPS"]
            );
            assert!(
                still["configVisibility"]
                    .as_object()
                    .unwrap()
                    .values()
                    .any(|value| value == true),
                "current build must retain visible config controls"
            );
            let worn = execute(
                &state,
                &resources,
                &user,
                game,
                "trade_equip",
                &json!({"revision":still["revision"],"tradeItem":ring,"slot":"Ring 1"}),
            )
            .unwrap();
            let removed = execute(
                &state,
                &resources,
                &user,
                game,
                "unequip",
                &json!({"revision":worn["revision"],"slot":"Ring 1"}),
            )
            .unwrap();
            assert_eq!(
                removed["slots"]["slots"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|slot| slot["slot"] == "Ring 1")
                    .unwrap()["itemId"],
                0
            );
            assert_eq!(
                removed["stats"]["stats"]["Life"],
                still["stats"]["stats"]["Life"]
            );
            // Skill combos: add a support, swap it, remove it, then swap the main
            // skill and remove it (which drops the now-empty group).
            let group_of = |snapshot: &Value| -> Value {
                snapshot["skills"]["socketGroups"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|row| row["index"].as_u64() == Some(group))
                    .cloned()
                    .unwrap()
            };
            let support_names: Vec<String> = supports["supports"]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|row| row["name"].as_str().map(str::to_owned))
                .collect();
            assert!(
                support_names.len() >= 2,
                "Fireball should have at least two compatible native supports"
            );
            let added_support = execute(
                &state,
                &resources,
                &user,
                game,
                "add_skill",
                &json!({"revision":removed["revision"],"groupIndex":group,"name":support_names[0]}),
            )
            .unwrap();
            let swapped_support = execute(
                &state,
                &resources,
                &user,
                game,
                "replace_gem",
                &json!({"revision":added_support["revision"],"groupIndex":group,"gemIndex":2,"name":support_names[1]}),
            )
            .unwrap();
            let gems_after_swap = group_of(&swapped_support)["gems"].as_array().unwrap().clone();
            assert_eq!(gems_after_swap.len(), 2);
            assert_eq!(gems_after_swap[1]["name"], support_names[1].as_str());
            assert!(
                execute(
                    &state,
                    &resources,
                    &user,
                    game,
                    "replace_gem",
                    &json!({"revision":swapped_support["revision"],"groupIndex":group,"gemIndex":2,"name":"Fireball"}),
                )
                .is_err(),
                "a support socket only accepts another support"
            );
            let dropped_support = execute(
                &state,
                &resources,
                &user,
                game,
                "remove_gem",
                &json!({"revision":swapped_support["revision"],"groupIndex":group,"gemIndex":2}),
            )
            .unwrap();
            assert_eq!(group_of(&dropped_support)["gems"].as_array().unwrap().len(), 1);

            let catalog = execute(
                &state,
                &resources,
                &user,
                game,
                "gems",
                &json!({"revision":dropped_support["revision"]}),
            )
            .unwrap();
            let next_main = catalog["gems"]
                .as_array()
                .unwrap()
                .iter()
                .find(|gem| {
                    gem["support"] == false
                        && gem["name"] != "Fireball"
                        && gem["granted"].is_null()
                        && gem["req_level"].as_u64().map_or(true, |level| level <= 90)
                })
                .unwrap();
            let swapped_main = execute(
                &state,
                &resources,
                &user,
                game,
                "replace_gem",
                &json!({"revision":dropped_support["revision"],"groupIndex":group,"gemIndex":1,"gemId":next_main["gemId"],"name":next_main["name"]}),
            )
            .unwrap();
            assert_eq!(group_of(&swapped_main)["gems"][0]["name"], next_main["name"]);
            assert_eq!(swapped_main["skills"]["mainSocketGroup"], group);
            let recalculated = execute(&state, &resources, &user, game, "skill_dps",
                &json!({"revision":swapped_main["revision"]})).unwrap();
            let row = recalculated["groups"].as_array().unwrap().iter()
                .find(|r| r["index"] == group).unwrap();
            assert_eq!(row["dps"], swapped_main["stats"]["stats"]["CombinedDPS"]);
            let removed_main = execute(
                &state,
                &resources,
                &user,
                game,
                "remove_gem",
                &json!({"revision":swapped_main["revision"],"groupIndex":group,"gemIndex":1}),
            )
            .unwrap();
            assert!(
                removed_main["skills"]["socketGroups"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .all(|row| row["index"].as_u64() != Some(group)),
                "removing the last gem removes the empty group"
            );
            let reset = execute(
                &state,
                &resources,
                &user,
                game,
                "reset",
                &json!({"revision":removed_main["revision"]}),
            )
            .unwrap();
            assert_eq!(reset["pointBudget"][0], 89);
            assert_eq!(reset["pointBudget"][1], 0);
            assert!(reset["simulation"].as_bool().unwrap());
        }
    }

    #[test]
    #[ignore = "Runs both complete PoB runtimes; set POB_SMOKE_XML to an optional local PoE1 build"]
    fn real_engines_calculate_and_preview_without_mutating() {
        pob_engine::install_tls_provider();
        for game in ["poe1", "poe2"] {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("resources")
                .join(game);
            let engine = EngineHandle::spawn(EngineConfig {
                pob_root: root,
                user_dir: std::env::temp_dir().join("poehub-engine-check").join(game),
                cache_dir: None,
                data_dir: None,
            });
            engine.wait_ready().unwrap();
            if game == "poe2" {
                let modern = r#"<PathOfBuilding2><Build targetVersion="0_1" level="90" className="Witch" ascendClassName="Blood Mage" mainSocketGroup="1"/><Skills><Skill enabled="true" mainActiveSkill="1"><Gem nameSpec="Frostbolt" level="20" quality="0" enabled="true"/></Skill></Skills></PathOfBuilding2>"#;
                call(&engine, "load_build_xml", json!({"xml":modern})).unwrap();
                assert_eq!(
                    call(&engine, "get_build", json!({})).unwrap()["treeVersion"],
                    "1_0"
                );
                let modern_layout = call(&engine, "poehub_tree_layout", json!({})).unwrap();
                let atlas: Value = serde_json::from_str(
                    &std::fs::read_to_string(
                        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                            .join("../public/pob/tree/poe2/1_0/data.json"),
                    )
                    .unwrap(),
                )
                .unwrap();
                let keys: std::collections::HashSet<String> = atlas["frames"]
                    .as_object()
                    .unwrap()
                    .keys()
                    .map(|key| key.to_lowercase())
                    .collect();
                let missing: Vec<_> = modern_layout["nodes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|node| {
                        !["OnlyImage", "ClassStart", "AscendClassStart", "Socket"]
                            .contains(&node["type"].as_str().unwrap_or(""))
                    })
                    .filter_map(|node| node["icon"].as_str())
                    .filter(|icon| !keys.contains(&icon.to_lowercase()))
                    .collect();
                eprintln!(
                    "1.0 missing icon keys ({}): {:?}",
                    missing.len(),
                    missing.iter().take(12).collect::<Vec<_>>()
                );
                assert!(
                    missing.len() < 10,
                    "1.0 tree must have complete node artwork"
                );
                let modern_stats = call(&engine, "get_stats", json!({})).unwrap();
                eprintln!(
                    "1.0 Frostbolt DPS: {}",
                    modern_stats["stats"]["CombinedDPS"]
                );
                assert!(modern_stats["stats"]["CombinedDPS"]
                    .as_f64()
                    .is_some_and(|v| v > 0.0));
                assert!(call(&engine, "poehub_set_weapon_set", json!({"set":3})).is_err());
                call(
                    &engine,
                    "set_config",
                    json!({"var":"customMods", "value":"Gain an additional Weapon Set"}),
                )
                .unwrap();
                assert_eq!(
                    call(&engine, "poehub_list_slots", json!({})).unwrap()["weaponSetCount"],
                    3
                );
                call(&engine, "poehub_set_weapon_set", json!({"set":3})).unwrap();
                assert_eq!(
                    call(&engine, "poehub_list_slots", json!({})).unwrap()["weaponSet"],
                    3
                );
                let saved = call(&engine, "save_build_xml", json!({})).unwrap();
                call(&engine, "load_build_xml", json!({"xml":saved["xml"]})).unwrap();
                assert_eq!(
                    call(&engine, "poehub_list_slots", json!({})).unwrap()["weaponSet"],
                    3
                );
                call(&engine, "poehub_set_weapon_set", json!({"set":1})).unwrap();
                if let Ok(path) = std::env::var("POB_SMOKE_WEGAME") {
                    let value: Value =
                        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
                    let locale = super::super::pob_locale::Locale::load(
                        &PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/locale/poe2"),
                    )
                    .unwrap();
                    let (character, warnings) = locale.character(&value).unwrap();
                    eprintln!(
                        "Jewel bases: {}",
                        json!(character["jewels"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .map(|j| (&j["name"], &j["typeLine"]))
                            .collect::<Vec<_>>())
                    );
                    eprintln!(
                        "Equipment bases: {}",
                        json!(character["equipment"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .map(|j| (&j["name"], &j["typeLine"]))
                            .collect::<Vec<_>>())
                    );
                    eprintln!("WeGame warnings: {}", json!(warnings));
                    let imported = call(
                        &engine,
                        "poehub_import_character",
                        json!({"data":character.to_string()}),
                    )
                    .unwrap();
                    eprintln!(
                        "Imported tree: {} matching {}",
                        imported["treeVersion"], imported["sourceTreeMatches"]
                    );
                    let items = call(&engine, "get_items", json!({})).unwrap();
                    let skills = call(&engine, "get_skills", json!({})).unwrap();
                    eprintln!(
                        "WeGame items={}, skills={}",
                        items["items"].as_array().unwrap().len(),
                        skills["socketGroups"].as_array().unwrap().len()
                    );
                    assert!(
                        items["items"].as_array().unwrap().len()
                            >= character["equipment"].as_array().unwrap().len()
                    );
                    assert!(!skills["socketGroups"].as_array().unwrap().is_empty());
                }
            }
            if game == "poe1" {
                if let Ok(path) = std::env::var("POB_SMOKE_XML") {
                    let xml = std::fs::read_to_string(path).unwrap();
                    call(
                        &engine,
                        "load_build_xml",
                        json!({"xml":xml,"name":"Local smoke test"}),
                    )
                    .unwrap();
                    let skills = call(&engine, "get_skills", json!({})).unwrap();
                    if let Some(group) =
                        skills["socketGroups"].as_array().unwrap().iter().find(|g| {
                            g["gems"].as_array().is_some_and(|gs| {
                                gs.iter().any(|gem| {
                                    gem["name"]
                                        .as_str()
                                        .is_some_and(|n| n.contains("Ethereal Knives"))
                                })
                            })
                        })
                    {
                        call(&engine, "set_main_skill", json!({"index":group["index"]})).unwrap();
                    }
                }
            }
            let stats = call(&engine, "get_stats", json!({})).unwrap();
            eprintln!(
                "{game}: Life={}, CombinedDPS={}",
                stats["stats"]["Life"], stats["stats"]["CombinedDPS"]
            );
            assert!(stats["stats"]["Life"].as_f64().is_some_and(|v| v > 0.0));
            let raw = format!(
                "Rarity: Rare\nTest Belt\n{}\nItem Level: 80\nImplicits: 0\n+50 to maximum Life",
                if game == "poe1" {
                    "Leather Belt"
                } else {
                    "Rawhide Belt"
                }
            );
            let trade_item = json!({"id":"poehub-test-listing", "name":"Test Trade Belt", "typeLine":if game == "poe1" {"Leather Belt"} else {"Rawhide Belt"}, "baseType":if game == "poe1" {"Leather Belt"} else {"Rawhide Belt"}, "frameType":2,"ilvl":80,"identified":true,"properties":[],"requirements":[],"implicitMods":[],"explicitMods":["+50 to maximum Life"],"craftedMods":["+10 to Dexterity"]});
            let resources_for_preview = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
            let user_for_preview = std::env::temp_dir().join("poehub-engine-check").join(game);
            let mut preview_session = Session {
                    root: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources").join(game),
                engine: engine.clone(),
                preview_engine: None,
                original: String::new(),
                revision: 1,
                budget: [0; 3],
                original_budget: [0; 3],
                simulation: false,
            };
            if game == "poe2" {
                let locale = super::super::pob_locale::Locale::load(
                    &resources_for_preview.join("locale/poe2"),
                )
                .unwrap();
                let (bow, warnings) = locale.trade_item(&json!({"id":"bow-parser-test","frameType":1,"name":"","typeLine":"双弦弓","baseType":"双弦弓","ilvl":40,"identified":true,"properties":[],"requirements":[],"implicitMods":["弓类攻击有 +50% 的溢出几率发射一个额外投射物"],"explicitMods":["每击中一名敌人获得 4 点生命"]})).unwrap();
                assert!(
                    warnings.is_empty(),
                    "bow stat translations must be complete"
                );
                let result = preview_build(
                    &mut preview_session,
                    &resources_for_preview,
                    &user_for_preview,
                    game,
                    json!({"item":bow,"slot":"Weapon 1"}),
                )
                .unwrap();
                assert!(
                    result["notCounted"].as_array().unwrap().is_empty(),
                    "bow projectile and life-on-hit mods must parse: {}",
                    result["notCounted"]
                );
                assert!(
                    !result["requirementsShort"].as_array().unwrap().is_empty(),
                    "level 10 character must see bow requirement warnings"
                );
            }
            let trade_before = call(&engine, "save_build_xml", json!({})).unwrap();
            let trade_preview = preview_build(
                &mut preview_session,
                &resources_for_preview,
                &user_for_preview,
                game,
                json!({"item":trade_item,"slot":"Belt"}),
            )
            .unwrap();
            assert!(
                trade_before == call(&engine, "save_build_xml", json!({})).unwrap(),
                "trade preview must not change the build"
            );
            assert!(preview_build(
                &mut preview_session,
                &resources_for_preview,
                &user_for_preview,
                game,
                json!({"item":trade_item,"slot":"Helmet"})
            )
            .is_err());
            assert!(
                trade_before == call(&engine, "save_build_xml", json!({})).unwrap(),
                "invalid drops must preserve the build"
            );
            let mut unknown_base = trade_item.clone();
            unknown_base["typeLine"] = json!("Unknown Trade Base");
            assert!(preview_build(
                &mut preview_session,
                &resources_for_preview,
                &user_for_preview,
                game,
                json!({"item":unknown_base,"slot":"Belt"})
            )
            .is_err());
            assert!(
                trade_before == call(&engine, "save_build_xml", json!({})).unwrap(),
                "unknown bases must preserve the build"
            );
            call(
                &engine,
                "poehub_trade_item",
                json!({"item":trade_item,"slot":"Belt","apply":true}),
            )
            .unwrap();
            let applied_trade = call(&engine, "get_stats", json!({})).unwrap();
            for (key, expected) in trade_preview["after"].as_object().unwrap() {
                if let Some(expected) = expected.as_f64() {
                    let actual = applied_trade["stats"][key].as_f64().unwrap();
                    assert!(
                        (actual - expected).abs() <= expected.abs().max(1.0) * 1e-9,
                        "{game} trade {key}: preview/apply mismatch"
                    );
                }
            }
            let raw_with_dex = format!("{}\n+10 to Dexterity", raw);
            let raw_preview = preview_build(
                &mut preview_session,
                &resources_for_preview,
                &user_for_preview,
                game,
                json!({"text":raw_with_dex,"slot":"Belt"}),
            )
            .unwrap();
            assert_eq!(
                trade_preview["after"]["Dex"], raw_preview["after"]["Dex"],
                "crafted stats must not be dropped during API import"
            );
            call(
                &engine,
                "load_build_xml",
                json!({"xml":trade_before["xml"]}),
            )
            .unwrap();
            let before = call(&engine, "save_build_xml", json!({})).unwrap();
            let preview = call(&engine, "preview_item", json!({"text":raw,"slot":"Belt"})).unwrap();
            eprintln!("{game} preview: {preview}");
            assert!(preview["delta"].is_object());
            let layout = call(&engine, "poehub_tree_layout", json!({})).unwrap();
            assert!(layout["nodes"].as_array().unwrap().len() > 1000);
            if game == "poe1" {
                let sprites = call(&engine, "poehub_tree_art", json!({})).unwrap();
                assert!(layout["startNodeId"].is_number());
                assert!(
                    sprites["extra"]["normalActive"]["coords"]
                        .as_object()
                        .is_some_and(|coords| coords
                            .contains_key("Art/2DArt/SkillIcons/passives/EternalEmpireBlank.dds")),
                    "timeless jewel atlas must be exported"
                );
                let masteries: Vec<_> = layout["nodes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|node| {
                        node["type"] == "Mastery"
                            && node["icon"]
                                .as_str()
                                .is_some_and(|icon| icon.contains("MasteryPassiveIcons"))
                    })
                    .collect();
                assert!(!masteries.is_empty(), "mastery artwork must be exported");
                for node in masteries {
                    let icon = node["icon"].as_str().unwrap();
                    assert!(
                        sprites["sprites"]
                            .as_object()
                            .unwrap()
                            .values()
                            .any(|sprite| sprite["coords"].get(icon).is_some()),
                        "missing mastery sprite: {icon}"
                    );
                }
            }
            let tooltip = call(
                &engine,
                "item_tooltip",
                json!({"raw":raw,"slotName":false,"statDifferences":false}),
            )
            .unwrap();
            assert!(!tooltip["lines"].as_array().unwrap().is_empty());
            assert!(!tooltip["lines"].to_string().contains("Unique ID:"));
            assert_eq!(before, call(&engine, "save_build_xml", json!({})).unwrap());
            call(&engine, "equip_item_raw", json!({"text":raw,"slot":"Belt"})).unwrap();
            assert_ne!(before, call(&engine, "save_build_xml", json!({})).unwrap());
            let applied = call(&engine, "get_stats", json!({})).unwrap();
            for (key, change) in preview["delta"].as_object().unwrap() {
                let expected = change["to"].as_f64().unwrap();
                let actual = applied["stats"][key].as_f64().unwrap();
                assert!(
                    (expected - actual).abs() <= expected.abs().max(1.0) * 1e-6,
                    "{game} {key}: preview {expected}, applied {actual}"
                );
            }
            call(
                &engine,
                "load_build_xml",
                json!({"xml":before["xml"],"name":"Local smoke test"}),
            )
            .unwrap();
            assert!(replace_build(
                &engine,
                "load_build_xml",
                json!({"xml":"<PathOfBuilding><Build","name":"Invalid"})
            )
            .is_err());
            let restored = call(&engine, "get_stats", json!({})).unwrap();
            assert_eq!(stats["stats"]["Life"], restored["stats"]["Life"]);
            let tree = call(&engine, "poehub_tree_state", json!({})).unwrap();
            let budget = point_cost(&tree);
            let state = PobState::default();
            state.0.lock().unwrap().insert(
                game.into(),
                Session {
                    root: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources").join(game),
                    engine: engine.clone(),
                    preview_engine: None,
                    original: before["xml"].as_str().unwrap().into(),
                    revision: 1,
                    budget,
                    original_budget: budget,
                    simulation: false,
                },
            );
            let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
            let user = std::env::temp_dir().join("poehub-engine-check").join(game);
            assert!(execute(
                &state,
                &resources,
                &user,
                game,
                "snapshot",
                &json!({"revision":0})
            )
            .is_err());
            if budget[0] > 0 {
                let nodes = layout["nodes"].as_array().unwrap();
                let allocated: std::collections::HashSet<u64> = tree["allocatedNodes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(Value::as_u64)
                    .collect();
                let next = nodes.iter().find(|n| {
                    n["allocated"] == false
                        && n["type"] == "Normal"
                        && n["ascendancy"].is_null()
                        && n["links"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .any(|id| id.as_u64().is_some_and(|id| allocated.contains(&id)))
                });
                if let Some(next) = next {
                    let route = execute(
                        &state,
                        &resources,
                        &user,
                        game,
                        "node_path",
                        &json!({"revision":1,"id":next["id"]}),
                    )
                    .unwrap();
                    assert!(
                        route["path"].as_array().unwrap().contains(&next["id"]),
                        "hover preview must include its target"
                    );
                    assert!(route["cost"].as_u64().unwrap() > 0);
                    assert_eq!(
                        point_cost(&call(&engine, "poehub_tree_state", json!({})).unwrap()),
                        budget,
                        "hover preview must not allocate points"
                    );
                    let result = execute(
                        &state,
                        &resources,
                        &user,
                        game,
                        "tree_click",
                        &json!({"revision":1,"id":next["id"],"attribute":1}),
                    );
                    assert!(
                        result.is_err(),
                        "allocation must respect imported point budget"
                    );
                    assert_eq!(
                        point_cost(&call(&engine, "poehub_tree_state", json!({})).unwrap()),
                        budget
                    );
                }
                let leaf = nodes
                    .iter()
                    .find(|n| {
                        n["allocated"] == true && n["type"] == "Normal" && n["ascendancy"].is_null()
                    })
                    .unwrap();
                let removed = execute(
                    &state,
                    &resources,
                    &user,
                    game,
                    "tree_click",
                    &json!({"revision":1,"id":leaf["id"],"attribute":1}),
                )
                .unwrap();
                assert!(point_cost(&removed["tree"])[0] < budget[0]);
                let undo = execute(
                    &state,
                    &resources,
                    &user,
                    game,
                    "tree_undo",
                    &json!({"revision":removed["revision"]}),
                )
                .unwrap();
                assert_eq!(point_cost(&undo["tree"]), budget);
            }
            let locale =
                super::super::pob_locale::Locale::load(&resources.join("locale").join(game))
                    .unwrap();
            let names: Value = serde_json::from_slice(
                &std::fs::read(resources.join("locale").join(game).join("items.json")).unwrap(),
            )
            .unwrap();
            let base = if game == "poe1" {
                "Leather Belt"
            } else {
                "Rawhide Belt"
            };
            let translated = locale
                .item_text(&format!(
                    "稀有度: 稀有\n测试腰带\n{}\n--------\n物品等级: 80\n--------\n生命上限 +50",
                    names["entries"][base].as_str().unwrap()
                ))
                .unwrap();
            assert!(call(
                &engine,
                "preview_item",
                json!({"text":translated,"slot":"Belt"})
            )
            .is_ok());
            let art = call(&engine, "poehub_tree_art", json!({})).unwrap();
            if game == "poe1" {
                assert!(art["sprites"].as_object().is_some_and(|s| !s.is_empty()));
            }
            engine.shutdown();
        }
    }
}

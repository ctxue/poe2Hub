use anyhow::{anyhow, ensure, Context, Result};
use reqwest::blocking::Client;
use semver::Version;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::Manager;

const REPO: &str = "PathOfBuildingCommunity/PathOfBuilding-PoE2";
use std::sync::atomic::{AtomicUsize, Ordering};
static TOTAL: AtomicUsize = AtomicUsize::new(0);
static DONE: AtomicUsize = AtomicUsize::new(0);
static LOCK: Mutex<()> = Mutex::new(());
pub fn version(root: &Path) -> String {
    fs::read_to_string(root.join("manifest.xml"))
        .unwrap_or_default()
        .split("number=\"")
        .nth(1)
        .unwrap_or("")
        .split('"')
        .next()
        .unwrap_or("")
        .to_owned()
}
pub fn tree(root: &Path) -> String {
    fs::read_to_string(root.join("TreeData/versions.lua"))
        .unwrap_or_default()
        .split('"')
        .rev()
        .nth(1)
        .unwrap_or("")
        .to_owned()
}
fn selection(dir: &Path) -> Value {
    fs::read(dir.join("selection.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(json!({}))
}
fn resolve(dir: &Path, base: &Path, key: &str) -> PathBuf {
    let v = selection(dir)[key].as_str().unwrap_or("").to_owned();
    if v.starts_with("engine-")
        && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        && dir.join(&v).join("manifest.xml").is_file()
    {
        dir.join(v)
    } else {
        base.to_owned()
    }
}
pub fn active(resources: &Path, user: &Path) -> PathBuf {
    #[cfg(test)]
    if let Ok(dir) = std::env::var("POB_OVERRIDE_TEST_ENGINE") {
        return PathBuf::from(dir);
    }
    let home = if user.ends_with("simulation") {
        user.parent().unwrap()
    } else {
        user
    };
    resolve(&home.join("engines"), &resources.join("poe2"), "current")
}
fn get(c: &Client, url: &str, max: u64) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    c.get(url)
        .send()?
        .error_for_status()?
        .take(max + 1)
        .read_to_end(&mut data)?;
    ensure!(data.len() as u64 <= max, "下载文件过大");
    Ok(data)
}
fn json_get(c: &Client, suffix: &str) -> Result<Value> {
    Ok(serde_json::from_slice(&get(
        c,
        &format!("https://api.github.com/repos/{REPO}/{suffix}"),
        16 << 20,
    )?)?)
}
fn sha(d: &[u8]) -> String {
    Sha256::digest(d)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn blob(d: &[u8]) -> String {
    let mut ctx = ring::digest::Context::new(&ring::digest::SHA1_FOR_LEGACY_USE_ONLY);
    ctx.update(format!("blob {}\0", d.len()).as_bytes());
    ctx.update(d);
    ctx.finish()
        .as_ref()
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect()
}
fn relative(path: &str) -> Option<&str> {
    let r = if let Some(r) = path.strip_prefix("src/") {
        r
    } else if path.starts_with("runtime/lua/") {
        &path[8..]
    } else if matches!(
        path,
        "manifest.xml" | "LICENSE.md" | "help.txt" | "changelog.txt"
    ) {
        path
    } else {
        return None;
    };
    if r.split('/').any(|p| {
        p.is_empty() || p.starts_with('.') || p.ends_with(['.', ' ']) || p.contains(['\\', ':'])
    }) || r.starts_with("Builds/")
        || r.starts_with("Export/")
    {
        return None;
    }
    if r.starts_with("TreeData/") && !(r.ends_with("/tree.lua") || r.ends_with("/tree.json")) {
        return None;
    }
    if matches!(
        r,
        "Settings.xml" | "HeadlessWrapper.lua" | "LaunchInstall.lua" | "_SimpleGraphic.def.lua"
    ) {
        return None;
    }
    ["lua", "json", "txt", "md", "xml"]
        .contains(&r.rsplit('.').next()?)
        .then_some(r)
}
fn adapt(r: &str, bytes: Vec<u8>) -> Result<Vec<u8>> {
    if !r.ends_with(".lua") {
        return Ok(bytes);
    }
    let mut s = String::from_utf8(bytes)?;
    if s.starts_with("#@ SimpleGraphic") {
        s = s.split_once('\n').ok_or(anyhow!("启动文件异常"))?.1.into()
    }
    if r == "Classes/SkillsTab.lua" {
        s=s.replace("countGroup = not provided","countGroup = not provided and not socketGroup.source and not socketGroup.sourceItem and not socketGroup.sourceNode");
    }
    if r == "Classes/ImportTab.lua" {
        let start = s
            .find("function ImportTabClass:ImportPassiveTreeAndJewels(")
            .ok_or(anyhow!("角色导入接口已变化"))?;
        let end = start
            + s[start..]
                .find("\nfunction ")
                .ok_or(anyhow!("无法识别导入接口"))?;
        let method = s[start..end].replace(
            "latestTreeVersion",
            "(charData.treeVersion or latestTreeVersion)",
        );
        s.replace_range(start..end, &method);
    }
    Ok(s.into_bytes())
}
fn prepare(
    c: &Client,
    base: &Path,
    out: &Path,
    commit: &str,
    listing: &Value,
    cache: &Path,
) -> Result<()> {
    ensure!(
        listing["truncated"] == false && listing["sha"] == commit,
        "GitHub 文件列表不完整"
    );
    let files = listing["tree"].as_array().ok_or(anyhow!("缺少文件列表"))?;
    let mut index = std::collections::BTreeMap::new();
    let total = AtomicUsize::new(0);
    let jobs: Vec<_> = files
        .iter()
        .filter(|v| v["type"] == "blob")
        .filter_map(|v| {
            let path = v["path"].as_str()?;
            Some((path, relative(path)?, v["sha"].as_str()?))
        })
        .collect();
    DONE.store(0, Ordering::Relaxed);
    TOTAL.store(jobs.len(), Ordering::Relaxed);
    let results = std::thread::scope(|scope| {
        let mut threads = vec![];
        for i in 0..6 {
            let jobs = &jobs;
            let total = &total;
            threads.push(scope.spawn(move || -> Result<Vec<(&str, String)>> {
                let mut done = vec![];
                for &(path, r, id) in jobs.iter().skip(i).step_by(6) {
                    ensure!(
                        id.len() == 40 && id.bytes().all(|b| b.is_ascii_hexdigit()),
                        "无效文件标识"
                    );
                    let mut bytes = None;
                    for file in [base.join(r), cache.join(id)] {
                        if let Ok(d) = fs::read(file) {
                            if blob(&d) == id {
                                bytes = Some(d);
                                break;
                            }
                        }
                    }
                    let d = match bytes {
                        Some(d) => d,
                        None => {
                            let url =
                                format!("https://raw.githubusercontent.com/{REPO}/{commit}/{path}");
                            let d = get(c, &url, 32 << 20).or_else(|_| get(c, &url, 32 << 20))?;
                            ensure!(blob(&d) == id, "文件校验失败 {r}");
                            fs::write(cache.join(id), &d)?;
                            d
                        }
                    };
                    let d = adapt(r, d)?;
                    ensure!(
                        total.fetch_add(d.len(), Ordering::Relaxed) + d.len() < 400 << 20,
                        "引擎资源过大"
                    );
                    let target = out.join(r);
                    fs::create_dir_all(target.parent().unwrap())?;
                    fs::write(target, &d)?;
                    done.push((r, sha(&d)));
                    DONE.fetch_add(1, Ordering::Relaxed);
                }
                Ok(done)
            }));
        }
        threads
            .into_iter()
            .map(|t| t.join().map_err(|_| anyhow!("下载线程退出"))?)
            .collect::<Result<Vec<_>>>()
    })?;
    for (r, hash) in results.into_iter().flatten() {
        index.insert(r.to_owned(), hash);
    }
    // The bridge uses quest data for budget estimates. Reuse only within the same season.
    let game = fs::read_to_string(out.join("GameVersions.lua"))?;
    let list = game
        .lines()
        .find(|l| l.starts_with("treeVersionList ="))
        .ok_or(anyhow!("无法确认赛季天赋树"))?;
    let versions = list.split_once('=').unwrap().1.trim();
    let upstream_tree = versions.split('"').rev().nth(1).ok_or(anyhow!("未找到赛季版本"))?;
    if tree(base) == upstream_tree && !out.join("Data/QuestRewards.lua").exists() && base.join("Data/QuestRewards.lua").exists() {
        let q = "Data/QuestRewards.lua";
        let m = "Modules/Data.lua";
        let data = fs::read(base.join(q))?;
        let mut module = fs::read_to_string(out.join(m))?;
        if !module.contains("data.questRewards =") {
            module.push_str("\ndata.questRewards = LoadModule(\"Data/QuestRewards\")\n");
            fs::write(out.join(m), &module)?;
            fs::write(out.join(q), &data)?;
            index.insert(q.into(), sha(&data));
            index.insert(m.into(), sha(module.as_bytes()));
        }
    }
    for v in versions.split('"').skip(1).step_by(2) {
        ensure!(
            index.contains_key(&format!("TreeData/{v}/tree.lua")),
            "缺少 {v} 天赋树"
        );
    }
    let data = format!("return {versions}\n");
    fs::write(out.join("TreeData/versions.lua"), &data)?;
    index.insert("TreeData/versions.lua".into(), sha(data.as_bytes()));
    fs::write(out.join("checksums.json"), serde_json::to_vec(&index)?)?;
    Ok(())
}
fn verify(root: &Path) -> Result<()> {
    if root.join("checksums.json").exists() {
        let files: std::collections::BTreeMap<String, String> =
            serde_json::from_slice(&fs::read(root.join("checksums.json"))?)?;
        for (path, hash) in files {
            ensure!(sha(&fs::read(root.join(&path))?) == hash, "文件损坏 {path}");
        }
    }
    pob_engine::install_tls_provider();
    let tmp = tempfile::tempdir()?;
    let engine = pob_engine::EngineHandle::spawn(pob_engine::EngineConfig {
        pob_root: root.into(),
        user_dir: tmp.path().into(),
        cache_dir: None,
        data_dir: None,
    });
    engine
        .wait_ready()
        .map_err(|e| anyhow!("引擎启动失败 {e}"))?;
    let run = |m: &str, p: Value| {
        engine
            .call(m, p)
            .map(|x| x.result)
            .map_err(|e| anyhow!("{m} {e}"))
    };
    let cls = run("list_classes", json!({}))?["classes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["name"] == "Witch")
        .ok_or(anyhow!("职业数据不兼容"))?["id"]
        .clone();
    run(
        "new_build",
        json!({"classId":cls,"level":90,"name":"Compatibility"}),
    )?;
    let group = run("add_socket_group", json!({"label":"Fireball"}))?["groupIndex"].clone();
    run(
        "add_gem",
        json!({"groupIndex":group,"nameSpec":"Fireball","strict":true}),
    )?;
    run("set_main_skill", json!({"index":group}))?;
    let xml = run("save_build_xml", json!({}))?;
    run("load_build_xml", json!({"xml":xml["xml"]}))?;
    for m in [
        "get_build",
        "get_skills",
        "get_sidebar",
        "poehub_tree_state",
        "get_config",
        "config_visibility",
        "poehub_list_slots",
    ] {
        run(m, json!({}))?;
    }
    let stats = run("get_stats", json!({}))?;
    ensure!(
        stats["stats"]["CombinedDPS"].as_f64().unwrap_or_default() > 0.,
        "技能计算异常"
    );
    let gear = run(
        "poehub_trade_item",
        json!({"slot":"Ring 1","text":"Rarity: Rare\nTest Ring\nGold Ring\nItem Level: 80\nImplicits: 0\n30% increased Fire Damage","apply":true}),
    )?;
    ensure!(
        gear["after"]["CombinedDPS"].as_f64() > stats["stats"]["CombinedDPS"].as_f64(),
        "装备计算异常"
    );
    ensure!(
        run("poehub_tree_layout", json!({}))?["nodes"]
            .as_array()
            .is_some_and(|a| a.len() > 1000),
        "天赋树异常"
    );
    engine.shutdown_and_join();
    Ok(())
}

fn run(dir: &Path, base: &Path, action: &str, url: Option<String>) -> Result<Value> {
    let c = Client::builder()
        .user_agent("poe2Hub-engine")
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(35))
        .build()?;
    if action == "share" {
        let input = url::Url::parse(url.as_deref().unwrap_or(""))?;
        let id = input.path().trim_matches('/');
        ensure!(
            input.scheme() == "https"
                && input.host_str() == Some("pobb.in")
                && !id.is_empty()
                && id.len() <= 128
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'),
            "仅支持 https://pobb.in/构筑ID"
        );
        return Ok(json!(String::from_utf8(get(
            &c,
            &format!("https://pobb.in/pob/{id}"),
            1000000
        )?)?));
    }
    let _lock = LOCK.lock().map_err(|_| anyhow!("更新进程异常"))?;
    TOTAL.store(0, Ordering::Relaxed);
    fs::create_dir_all(dir)?;
    let current = resolve(dir, base, "current");
    let mut next = current.clone();
    let mut latest = None;
    let mut notes = String::new();
    if matches!(action, "check" | "install") {
        let release = json_get(&c, "releases/latest")?;
        let tag = release["tag_name"]
            .as_str()
            .ok_or(anyhow!("无法获取正式版"))?;
        let v = Version::parse(tag.trim_start_matches('v'))?;
        ensure!(
            v.pre.is_empty() && release["prerelease"] == false,
            "非正式版本"
        );
        latest = Some(v.to_string());
        notes = release["body"]
            .as_str()
            .unwrap_or("")
            .chars()
            .take(5000)
            .collect();
        if action == "install" && v > Version::parse(&version(&current))? {
            let commit = json_get(&c, &format!("commits/{tag}"))?["sha"]
                .as_str()
                .unwrap_or("")
                .to_owned();
            ensure!(
                commit.len() == 40 && commit.bytes().all(|b| b.is_ascii_hexdigit()),
                "发布提交无效"
            );
            let prior = resolve(dir, base, "previous");
            if version(&prior) != v.to_string() {
                let stage = tempfile::Builder::new().prefix("engine-").tempdir_in(dir)?;
                let cache = dir.join("blobs");
                fs::create_dir_all(&cache)?;
                let list = json_get(&c, &format!("git/trees/{commit}?recursive=1"))?;
                prepare(&c, base, stage.path(), &commit, &list, &cache).context("准备资源")?;
                ensure!(version(stage.path()) == v.to_string(), "版本号校验失败");
                verify(stage.path()).context("兼容测试")?;
                next = stage.keep();
            } else {
                verify(&prior)?;
                next = prior;
            }
        }
    } else if action == "rollback" {
        next = resolve(dir, base, "previous");
        verify(&next)?;
    } else if action == "verify" {
        verify(&current)?;
    }
    if next != current {
        let key = |root: &Path| {
            if root == base {
                String::new()
            } else {
                root.file_name().unwrap().to_string_lossy().into_owned()
            }
        };
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        file.write_all(&serde_json::to_vec(
            &json!({"current":key(&next),"previous":key(&current)}),
        )?)?;
        file.as_file().sync_all()?;
        file.persist(dir.join("selection.json"))?;
    }
    let prior = resolve(dir, base, "previous");
    let season: Value = serde_json::from_str(include_str!("../../scripts/season.json"))?;
    Ok(
        json!({"season":season,"current":version(&next),"tree":tree(&next),"latest":latest,"notes":notes,"previous":(prior!=next).then(||version(&prior))}),
    )
}
#[tauri::command]
pub async fn engine_update(
    window: tauri::Webview,
    action: String,
    url: Option<String>,
) -> Result<Value, String> {
    super::authorize(&window)?;
    if action == "progress" {
        return Ok(
            json!({"done":DONE.load(Ordering::Relaxed),"total":TOTAL.load(Ordering::Relaxed)}),
        );
    }
    let dir = window
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("calculations/poe2/engines");
    let mut base = window
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("pob/poe2");
    if cfg!(debug_assertions) && !base.join("manifest.xml").exists() {
        base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/poe2")
    }
    tauri::async_runtime::spawn_blocking(move || {
        run(&dir, &base, &action, url).map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore]
    fn public_share() -> Result<()> {
        let code = run(
            Path::new("."),
            Path::new("."),
            "share",
            Some("https://pobb.in/h9FYdoZx-3h_".into()),
        )?;
        ensure!(
            code.as_str().unwrap().starts_with("eN"),
            "未返回 PoB 构筑码"
        );
        Ok(())
    }
    #[test]
    fn paths() {
        assert_eq!(relative("src/Modules/Calcs.lua"), Some("Modules/Calcs.lua"));
        for p in ["src/../x.lua", "src/C:/x.lua", "src/f.exe", "src/\\x.lua"] {
            assert!(relative(p).is_none());
        }
    }
    #[test]
    #[ignore]
    fn release_update() -> Result<()> {
        let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/poe2");
        let dir = PathBuf::from(std::env::var("POB_UPDATE_TEST_DIR")?);
        let result = run(&dir, &base, "install", None)?;
        println!("installed {}", result["current"]);
        ensure!(result["current"] == result["latest"], "Version mismatch");
        if result["previous"].is_string() {
            let old = run(&dir, &base, "rollback", None)?;
            assert_eq!(old["current"], result["previous"]);
            let new = run(&dir, &base, "rollback", None)?;
            assert_eq!(new["current"], result["current"]);
        }
        Ok(())
    }
}

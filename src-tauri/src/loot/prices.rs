use super::bundle::{number, read, reference, Bundle, Record, CN, EN};
use super::{atomic_write, ensure_closed};
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fs, path::Path};

const INDEX: &str = "_.index.bin";
const INDEX_MAX: usize = 230_000_000;
const PREFIX: &str = "poe2Hub_";
const NAME: usize = 32;
const PRICE: &str = r"^(?:0|[1-9][0-9]{0,8})(?:\.[0-9]{1,4})?[de]$";

pub(super) fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

struct Table<'a> {
    data: &'a [u8],
    count: usize,
    stride: usize,
    heap: usize,
}

impl<'a> Table<'a> {
    fn parse(data: &'a [u8]) -> Result<Self> {
        let count = number(data, 0)?;
        ensure!((1..=100_000).contains(&count), "物品数量无效");
        let stride = (40..=1024)
            .find(|w| {
                let p = 4 + count * w;
                data.get(p..p + 8) == Some(&[0xbb; 8])
            })
            .context("物品表结构已变化")?;
        Ok(Self {
            data,
            count,
            stride,
            heap: 4 + count * stride,
        })
    }

    fn string(&self, row: usize, col: usize) -> Result<String> {
        let offset = reference(self.data, 4 + row * self.stride + col)?;
        if offset == 0xfefefefefefefefe {
            return Ok(String::new());
        }
        ensure!(
            offset >= 8 && offset < self.data.len() as u64,
            "物品字符串偏移无效"
        );
        let data = self
            .data
            .get(self.heap + offset as usize..)
            .context("物品名称越界")?;
        let mut units = Vec::new();
        for c in data.chunks_exact(2).take(1024) {
            let ch = u16::from_le_bytes([c[0], c[1]]);
            if ch == 0 {
                return Ok(String::from_utf16(&units)?);
            }
            units.push(ch);
        }
        bail!("物品名称未结束")
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct Item {
    pub en: String,
    pub cn: String,
    pub gear: bool,
    #[serde(skip)]
    row: usize,
}

fn catalog(en: &[u8], cn: &[u8]) -> Result<Vec<Item>> {
    let en = Table::parse(en)?;
    let cn = Table::parse(cn)?;
    ensure!(
        en.count == cn.count && en.stride == cn.stride,
        "中英文物品版本不一致"
    );
    let mut items = Vec::new();
    let mut counts = HashMap::<String, usize>::new();
    for row in 0..en.count {
        let id = en.string(row, 0)?;
        ensure!(id == cn.string(row, 0)?, "中英文物品编号不一致");
        let Some(path) = id.strip_prefix("Metadata/Items/") else {
            continue;
        };
        let gear = match path.split('/').next().unwrap_or("") {
            "Armours" | "Weapons" | "Rings" | "Amulets" | "Belts" | "Quivers" | "Flasks"
            | "Jewels" => true,
            "Currency" | "MapFragments" | "SoulCores" | "Gem" | "Gems" | "Expedition"
            | "Ultimatum" | "Pinnacle" => false,
            _ => continue,
        };
        let en = en.string(row, NAME)?;
        let cn = cn.string(row, NAME)?;
        if en.is_empty()
            || cn.is_empty()
            || cn.contains(['<', '>', '\n', '\r'])
            || en.contains("[DNT")
        {
            continue;
        }
        *counts.entry(en.clone()).or_default() += 1;
        items.push(Item { en, cn, gear, row });
    }
    items.retain(|item| counts[&item.en] == 1);
    for (en, cn) in [
        ("Divine Orb", "神圣石"),
        ("Exalted Orb", "崇高石"),
        ("Mirror of Kalandra", "卡兰德的魔镜"),
    ] {
        ensure!(
            items.iter().any(|i| i.en == en && i.cn == cn),
            "名称表与原版不符，请先还原其他物价补丁或检查游戏版本"
        );
    }
    Ok(items)
}

#[derive(Deserialize)]
pub struct Label {
    pub en: String,
    pub cn: String,
    pub price: String,
}

fn labeled(original: &[u8], items: &[Item], labels: &[Label]) -> Result<Vec<u8>> {
    ensure!(
        (1..=3000).contains(&labels.len()),
        "没有可标价物品或条目过多"
    );
    let table = Table::parse(original)?;
    let mut lookup: HashMap<_, _> = items.iter().map(|i| (i.en.as_str(), i)).collect();
    let price = regex::Regex::new(PRICE)?;
    let mut data = original.to_vec();
    let mut changes = Vec::new();
    for label in labels {
        let item = lookup
            .remove(label.en.as_str())
            .context("物品不匹配或重复，请重新检测")?;
        ensure!(
            label.cn == item.cn
                && item.cn == table.string(item.row, NAME)?
                && price.is_match(&label.price)
                && label.price[..label.price.len() - 1].parse::<f64>()? > 0.0,
            "价签名称或价格不合法"
        );
        let text = format!("{}({})", item.cn, label.price);
        let pos = 4 + item.row * table.stride + NAME;
        let offset = (data.len() - table.heap) as u64;
        data[pos..pos + 8].copy_from_slice(&offset.to_le_bytes());
        for c in text.encode_utf16().chain([0, 0]) {
            data.extend_from_slice(&c.to_le_bytes())
        }
        changes.push((item.row, text));
    }
    let check = Table::parse(&data)?;
    for (row, text) in changes {
        ensure!(check.string(row, NAME)? == text, "价签读回失败")
    }
    Ok(data)
}

#[derive(Serialize)]
pub struct Scan {
    pub path: String,
    pub revision: String,
    pub installed: bool,
    pub applied: Option<HashMap<String, String>>,
    pub warning: Option<String>,
    pub items: Vec<Item>,
}

struct Source {
    index: Bundle,
    record: Record,
    source: Bundle,
    info: Scan,
}

fn index_bytes(root: &Path) -> Result<Vec<u8>> {
    read(&root.join(INDEX), INDEX_MAX as u64)
}

fn backup(cache: &Path, revision: &str) -> Result<Option<Vec<u8>>> {
    let key = cache.join(format!("{revision}.origin"));
    if !key.try_exists()? {
        return Ok(None);
    }
    let hash = String::from_utf8(read(&key, 64)?)?;
    ensure!(
        hash.len() == 64 && hash.bytes().all(|c| c.is_ascii_hexdigit()),
        "备份标识无效"
    );
    let original = read(&cache.join(format!("{hash}.backup")), INDEX_MAX as u64)?;
    ensure!(
        digest(&original) == hash,
        "备份校验失败，请通过 WeGame 修复"
    );
    Ok(Some(original))
}

// Read the actual price tags, including patches installed by earlier versions.
// A damaged or missing generated bundle must not prevent restoring the backup.
fn installed_table(root: &Path, current: Vec<u8>) -> Result<Vec<u8>> {
    let index = Bundle::unpack(current, INDEX_MAX)?;
    let record = Record::locate(&index.data, CN)?;
    drop(index);
    let hash = record
        .name
        .strip_prefix(PREFIX)
        .context("当前索引没有指向价签副本")?;
    let bundle = record.load(root)?;
    ensure!(
        hash.len() >= 16 && digest(&bundle.encoded).starts_with(hash),
        "价签副本校验失败"
    );
    Ok(record.table(&bundle).to_vec())
}

fn installed_prices(data: &[u8], items: &[Item]) -> Result<HashMap<String, String>> {
    let table = Table::parse(data)?;
    let format = regex::Regex::new(PRICE)?;
    let mut applied = HashMap::new();
    for i in items {
        ensure!(i.row < table.count, "价签副本版本不匹配");
        let text = table.string(i.row, NAME)?;
        if text == i.cn {
            continue;
        }
        let price = text
            .strip_prefix(&i.cn)
            .and_then(|s| s.strip_prefix('('))
            .and_then(|s| s.strip_suffix(')'))
            .filter(|s| format.is_match(s))
            .context("价签内容无法识别")?;
        applied.insert(i.en.clone(), price.to_owned());
    }
    Ok(applied)
}

fn load(root: &Path, cache: &Path, inspect: bool) -> Result<Source> {
    let current = index_bytes(root)?;
    let revision = digest(&current);
    let saved = backup(cache, &revision)?;
    let installed = saved.is_some();
    let (original, active) = match saved {
        Some(saved) => (saved, inspect.then(|| installed_table(root, current))),
        None => (current, None),
    };
    let index = Bundle::unpack(original, INDEX_MAX)?;
    let record = Record::locate(&index.data, CN)?;
    let en = Record::locate(&index.data, EN)?;
    ensure!(
        !record.name.starts_with(PREFIX),
        "索引已被修改且找不到对应备份，请通过 WeGame 修复"
    );
    ensure!(
        record.name.starts_with("Folders/data/")
            && record.name.ends_with("/balance.datc64")
            && record.name != en.name
            && (24..=64).contains(&record.name.len()),
        "国服资源布局不受支持"
    );
    let source = record.load(root)?;
    let english = en.load(root)?;
    let items = catalog(en.table(&english), record.table(&source))?;
    let (applied, warning) =
        match active.map(|result| result.and_then(|data| installed_prices(&data, &items))) {
            None => (None, None),
            Some(Ok(prices)) => (Some(prices), None),
            Some(Err(e)) => (
                None,
                Some(format!("无法核验游戏内价签，请先还原补丁再重新应用。{e}")),
            ),
        };
    let info = Scan {
        path: root.parent().context("无效安装目录")?.display().to_string(),
        revision,
        installed,
        applied,
        warning,
        items,
    };
    Ok(Source {
        index,
        record,
        source,
        info,
    })
}

pub fn scan(root: &Path, cache: &Path) -> Result<Scan> {
    Ok(load(root, cache, true)?.info)
}

fn save_new(path: &Path, bytes: &[u8]) -> Result<()> {
    if !path.try_exists()? {
        atomic_write(path, bytes, false)?
    }
    ensure!(
        read(path, bytes.len() as u64)? == bytes,
        "同名文件存在且内容不符，已停止"
    );
    Ok(())
}

// Only a resource referenced by the exact previous installation is eligible.
// A changed copy or an unrelated file with the same prefix is left alone.
fn obsolete_resource(root: &Path, previous: Vec<u8>) -> Option<std::path::PathBuf> {
    let index = Bundle::unpack(previous, INDEX_MAX).ok()?;
    let record = Record::locate(&index.data, CN).ok()?;
    let hash = record.name.strip_prefix(PREFIX)?;
    if !(16..=56).contains(&hash.len()) || !hash.bytes().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let path = root.join(format!("{}.bundle.bin", record.name));
    let data = read(&path, 70_000_000).ok()?;
    digest(&data).starts_with(hash).then_some(path)
}

fn commit(
    root: &Path,
    expected: &str,
    next: &[u8],
    installed: bool,
    check_closed: &dyn Fn() -> Result<()>,
) -> Result<()> {
    let current = index_bytes(root)?;
    ensure!(
        digest(&current) == expected,
        "游戏已更新或被其他工具修改，请重新检测"
    );
    check_closed()?;
    atomic_write(&root.join(INDEX), next, true)?;
    if installed {
        if let Some(path) = obsolete_resource(root, current) {
            // Successful restore/update does not depend on freeing disk space.
            let _ = fs::remove_file(path);
        }
    }
    Ok(())
}

pub fn apply(root: &Path, cache: &Path, revision: &str, labels: &[Label]) -> Result<()> {
    apply_checked(root, cache, revision, labels, &ensure_closed)
}

fn apply_checked(
    root: &Path,
    cache: &Path,
    revision: &str,
    labels: &[Label],
    check_closed: &dyn Fn() -> Result<()>,
) -> Result<()> {
    check_closed()?;
    let Source {
        index,
        record,
        source,
        info,
    } = load(root, cache, false)?;
    ensure!(revision == info.revision, "游戏资源发生变化，请重新检测");
    let name_table = labeled(record.table(&source), &info.items, labels)?;
    let mut contents = source.data.clone();
    contents.extend_from_slice(&name_table);
    let bundle = source.encode(&contents);
    let name = format!(
        "{PREFIX}{}",
        &digest(&bundle)[..record.name.len() - PREFIX.len()]
    );
    let mut data = index.data.clone();
    record.redirect(&mut data, &name, name_table.len())?;
    let new_index = index.encode(&data);
    let next = digest(&new_index);
    let hash = digest(&index.encoded);
    fs::create_dir_all(cache)?;
    save_new(&cache.join(format!("{hash}.backup")), &index.encoded)?;
    drop(index);
    let verified = Bundle::unpack(new_index, INDEX_MAX)?;
    ensure!(verified.data == data, "价签索引校验失败");
    let target = Record::locate(&verified.data, CN)?;
    ensure!(target.name == name, "名称表指向错误");
    let out = root.join(format!("{name}.bundle.bin"));
    drop(verified.data);
    drop(data);
    save_new(&cache.join(format!("{next}.origin")), hash.as_bytes())?;
    save_new(&out, &bundle)?;
    let check = target.load(root)?;
    ensure!(
        check.data == contents && target.table(&check) == name_table,
        "价签副本校验失败"
    );
    if next != revision {
        commit(
            root,
            revision,
            &verified.encoded,
            info.installed,
            check_closed,
        )?
    }
    Ok(())
}

pub fn restore(root: &Path, cache: &Path, revision: &str) -> Result<()> {
    restore_checked(root, cache, revision, &ensure_closed)
}

fn restore_checked(
    root: &Path,
    cache: &Path,
    revision: &str,
    check_closed: &dyn Fn() -> Result<()>,
) -> Result<()> {
    ensure!(
        revision.len() == 64 && revision.bytes().all(|c| c.is_ascii_hexdigit()),
        "请重新检测游戏版本"
    );
    let original = backup(cache, revision)?.context("找不到当前补丁对应的备份")?;
    commit(root, revision, &original, true, check_closed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{collections::HashSet, path::PathBuf};
    #[test]
    fn refuses_malformed_data() {
        for n in [0, 4, 65, 1024] {
            let d = vec![255; n];
            assert!(Table::parse(&d).is_err());
            assert!(Bundle::unpack(d.clone(), INDEX_MAX).is_err());
            assert!(Record::locate(&d, CN).is_err());
        }
    }

    // Reads the selected client, then operates only on a disposable copy.
    #[test]
    #[ignore = "requires a local WeGame installation"]
    fn client_copy_round_trip() -> Result<()> {
        let game =
            PathBuf::from(std::env::var_os("POE2_TEST_BUNDLES").context("set POE2_TEST_BUNDLES")?);
        let scratch = tempfile::tempdir()?;
        let cache = scratch.path().join("backups");
        let root = scratch.path().join("Bundles2");
        fs::create_dir(&root)?;
        let check_scratch = || {
            ensure!(
                root.canonicalize()?.parent() == Some(scratch.path().canonicalize()?.as_path()),
                "expected disposable folder"
            );
            Ok(())
        };
        let current = index_bytes(&game)?;
        let original = if let Some(dir) = std::env::var_os("POE2_TEST_CACHE") {
            let dir = PathBuf::from(dir);
            let state = scan(&game, &dir)?;
            if state.installed {
                let applied = state.applied.context("expected readable game labels")?;
                println!("read back {} installed price tags", applied.len());
                ensure!(!applied.is_empty());
                backup(&dir, &state.revision)?.context("expected backup")?
            } else {
                current
            }
        } else {
            current
        };
        let index = Bundle::unpack(original.clone(), INDEX_MAX)?;
        for key in [EN, CN] {
            let path = format!("{}.bundle.bin", Record::locate(&index.data, key)?.name);
            fs::create_dir_all(root.join(&path).parent().unwrap())?;
            fs::copy(game.join(&path), root.join(&path))?;
        }
        fs::write(root.join(INDEX), &original)?;
        drop(index);
        let catalog = scan(&root, &cache)?;
        let mut labels = Vec::new();
        if let Some(quotes) = std::env::var_os("POE2_TEST_QUOTES") {
            let groups: Vec<serde_json::Value> = serde_json::from_slice(&fs::read(quotes)?)?;
            let names: HashSet<_> = groups
                .iter()
                .flat_map(|g| g["items"].as_array().unwrap())
                .map(|item| {
                    (
                        item["engname"].as_str().unwrap(),
                        item["item_name"].as_str().unwrap(),
                    )
                })
                .collect();
            println!(
                "matched {} / {} quotes",
                catalog
                    .items
                    .iter()
                    .filter(|item| names.contains(&(item.en.as_str(), item.cn.as_str())))
                    .count(),
                names.len()
            );
        }
        for gear in [false, true] {
            let i = catalog
                .items
                .iter()
                .find(|item| {
                    if gear {
                        item.gear
                    } else {
                        item.en == "Divine Orb"
                    }
                })
                .unwrap();
            labels.push(Label {
                en: i.en.clone(),
                cn: i.cn.clone(),
                price: "0.8d".into(),
            });
        }
        let mut revision = catalog.revision;
        assert!(
            apply_checked(&root, &cache, &revision, &labels, &|| bail!("game running")).is_err()
        );
        assert!(!cache.exists());
        let mut previous = None;
        for price in ["0.8d", "21e"] {
            labels[0].price = price.into();
            apply_checked(&root, &cache, &revision, &labels, &check_scratch)?;
            let info = scan(&root, &cache)?;
            let applied = info.applied.unwrap();
            assert_eq!(applied.len(), labels.len());
            for label in &labels {
                assert_eq!(applied.get(&label.en), Some(&label.price))
            }
            let updated = Bundle::unpack(index_bytes(&root)?, INDEX_MAX)?;
            let record = Record::locate(&updated.data, CN)?;
            if let Some(path) = previous {
                assert!(!fs::exists(path)?)
            }
            previous = Some(root.join(format!("{}.bundle.bin", record.name)));
            let b = record.load(&root)?;
            let t = Table::parse(record.table(&b))?;
            for label in &labels {
                let i = catalog.items.iter().find(|i| i.en == label.en).unwrap();
                assert_eq!(t.string(i.row, NAME)?, format!("{}({})", i.cn, label.price));
            }
            assert!(restore_checked(&root, &cache, &revision, &check_scratch).is_err());
            revision = digest(&index_bytes(&root)?);
        }
        let output = previous.unwrap();
        let bytes = fs::read(&output)?;
        fs::write(&output, b"damaged")?;
        let state = scan(&root, &cache)?;
        assert!(state.installed && state.applied.is_none() && state.warning.is_some());
        fs::write(&output, bytes)?;
        restore_checked(&root, &cache, &revision, &check_scratch)?;
        assert!(!output.exists());
        assert_eq!(original, index_bytes(&root)?);
        Ok(())
    }
}

use super::{atomic_write, bundle::read};
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};
#[cfg(test)]
const FILE: &str = "poe2Hub.filter";
const HEADER: &str = "# poe2Hub / POE2 currency filter v1\r\n";
const LIMIT: u64 = 8_000_000;

#[derive(Serialize)]
pub struct Directory {
    path: String,
    bases: Vec<String>,
    backups: Vec<String>,
}

pub fn list(root: &Path) -> Result<Directory> {
    let mut bases = Vec::new();
    let mut backups = Vec::new();
    if root.try_exists()? {
        for file in fs::read_dir(root)? {
            let entry = file?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.file_type()?.is_file() && name.to_ascii_lowercase().ends_with(".filter") {
                if backup(root, &name).is_file()
                    || root.join(format!("{name}.bak")).is_file() && managed(&entry.path()).is_ok()
                {
                    backups.push(name.clone());
                }
                bases.push(name);
            }
        }
    }
    bases.sort();
    Ok(Directory {
        path: root.display().to_string(),
        bases,
        backups,
    })
}

#[derive(Serialize)]
pub struct Source {
    name: String,
    text: String,
    revision: String,
}

#[derive(Deserialize)]
pub struct Edit {
    text: String,
    revision: String,
}

fn valid_file(name: &str) -> Result<()> {
    let stem = name
        .get(..name.len().saturating_sub(7))
        .context("文件名无效")?;
    let reserved = stem
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    ensure!(
        name.to_ascii_lowercase().ends_with(".filter")
            && !stem.trim().is_empty()
            && !stem.ends_with(['.', ' '])
            && name.trim() == name
            && name.encode_utf16().count() <= 250
            && !name
                .chars()
                .any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
            && !matches!(
                reserved.as_str(),
                "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
            )
            && !((reserved.starts_with("COM") || reserved.starts_with("LPT"))
                && reserved.len() == 4
                && reserved.ends_with(|c: char| c.is_ascii_digit())),
        "请使用合法的 .filter 文件名，不可包含路径或系统保留名"
    );
    Ok(())
}

fn parse_source(name: &str, bytes: &[u8]) -> Result<Source> {
    let text = std::str::from_utf8(bytes)
        .context("底稿需要使用 UTF-8 编码")?
        .trim_start_matches('\u{feff}');
    ensure!(
        !text.trim().is_empty() && !text.contains('\0'),
        "底稿为空或编码不正确"
    );
    Ok(Source {
        name: name.to_owned(),
        text: text.to_owned(),
        revision: super::prices::digest(bytes),
    })
}

pub fn source(root: &Path, name: &str) -> Result<Source> {
    valid_file(name)?;
    ensure!(
        list(root)?.bases.iter().any(|n| n == name),
        "底稿不存在，请重新选择"
    );
    parse_source(name, &read(&root.join(name), LIMIT)?)
}

// Import only a user-selected file. Adjacent sound folders are never copied.
pub fn import(root: &Path, path: &Path) -> Result<Source> {
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .context("请选择 .filter 文件")?;
    valid_file(name)?;
    let bytes = read(path, LIMIT)?;
    let source = parse_source(name, &bytes)?;
    fs::create_dir_all(root)?;
    let target = root.join(name);
    if target.try_exists()? {
        ensure!(
            read(&target, LIMIT)? == bytes,
            "过滤目录已有不同的同名文件，请先重命名底稿"
        );
    } else {
        atomic_write(&target, &bytes, false)?;
    }
    Ok(source)
}

#[derive(Deserialize)]
pub struct Rule {
    pub en: String,
    pub color: [u8; 3],
    pub size: u8,
    pub effect: String,
    pub icon: bool,
    pub sound: u8,
    pub hide: bool,
}

pub fn render(rules: &[Rule]) -> Result<String> {
    ensure!((1..=1500).contains(&rules.len()), "请先选择可用的物品");
    let mut text = String::new();
    let mut used = HashSet::new();
    for rule in rules {
        let name = &rule.en;
        ensure!(
            !name.is_empty()
                && name.len() <= 150
                && name
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b" '-,().:".contains(&c))
                && used.insert(name),
            "存在重复或无效的物品名"
        );
        ensure!(
            matches!(
                rule.effect.as_str(),
                "White"
                    | "Yellow"
                    | "Cyan"
                    | "Purple"
                    | "Blue"
                    | "Red"
                    | "Orange"
                    | "Green"
                    | "None"
            ) && (18..=45).contains(&rule.size)
                && rule.sound <= 16,
            "请检查过滤规则的颜色、字号和音效"
        );
        if rule.hide {
            ensure!(
                !matches!(
                    name.as_str(),
                    "Mirror of Kalandra" | "Divine Orb" | "Hinekora's Lock" | "Exalted Orb"
                ),
                "受保护的通货不可隐藏"
            );
            // Never suppress a larger stack or a campaign drop.
            text.push_str(&format!("\r\nHide # [poe2Hub] {name}\r\n    BaseType == \"{name}\"\r\n    AreaLevel >= 65\r\n    StackSize <= 1\r\n"));
        }
        let [r, g, b] = rule.color;
        text.push_str(&format!("\r\nShow # [poe2Hub] {name}\r\n    BaseType == \"{name}\"\r\n    SetFontSize {}\r\n    SetTextColor {r} {g} {b}\r\n    SetBorderColor {r} {g} {b}\r\n    SetBackgroundColor 20 20 24 235\r\n",rule.size));
        if rule.effect != "None" {
            text.push_str(&format!("    PlayEffect {}\r\n", rule.effect))
        }
        if rule.icon {
            let color = if rule.effect == "None" {
                "White"
            } else {
                &rule.effect
            };
            text.push_str(&format!("    MinimapIcon 1 {color} Diamond\r\n"))
        }
        if rule.sound > 0 {
            text.push_str(&format!("    PlayAlertSound {} 150\r\n", rule.sound))
        }
    }

    Ok(text)
}

fn managed(path: &Path) -> Result<Vec<u8>> {
    let bytes = read(path, LIMIT)?;
    ensure!(
        bytes.starts_with(HEADER.as_bytes()),
        "同名文件不属于 poe2Hub，已保留原件。请先重命名"
    );
    Ok(bytes)
}

const BACKUPS: &str = "poe2Hub-backups";
fn backup(root: &Path, name: &str) -> PathBuf {
    root.join(BACKUPS).join(format!("{name}.bak"))
}

fn verified(root: &Path, name: &str, revision: &str) -> Result<Vec<u8>> {
    valid_file(name)?;
    let bytes = read(&root.join(name), LIMIT)?;
    ensure!(
        super::prices::digest(&bytes) == revision,
        "文件在编辑期间已变化，请重新扫描并核对规则"
    );
    Ok(bytes)
}

fn check_backup_dir(root: &Path) -> Result<()> {
    let dir = root.join(BACKUPS);
    fs::create_dir_all(&dir)?;
    ensure!(
        fs::symlink_metadata(&dir)?.is_dir()
            && dir.canonicalize()?.parent() == Some(root.canonicalize()?.as_path()),
        "备份目录无效"
    );
    Ok(())
}

// Creating a copy must never replace an existing file, including a previously
// generated one. In-place edits are a separate operation bound to a revision.
pub fn save(root: &Path, base: &str, filename: &str, edit: Edit, update: bool) -> Result<()> {
    valid_file(filename)?;
    ensure!(
        !edit.text.trim().is_empty() && !edit.text.contains('\0'),
        "过滤内容无效"
    );
    ensure!(edit.text.len() <= LIMIT as usize, "过滤器过大");
    let previous = if !base.is_empty() {
        verified(root, base, &edit.revision)?
    } else {
        ensure!(!update, "独立生成请先创建新文件");
        Vec::new()
    };
    let target = root.join(filename);
    if !update {
        fs::create_dir_all(root)?;
        ensure!(
            !target.try_exists()?,
            "同名文件已存在，请换一个名称或选择该文件编辑"
        );
        let mut output = String::new();
        if !edit.text.starts_with(HEADER) {
            output.push_str(HEADER);
        }
        output.push_str(&edit.text);
        ensure!(output.len() <= LIMIT as usize, "过滤器过大");
        return atomic_write(&target, output.as_bytes(), false);
    }
    ensure!(base == filename, "只能修改当前选中的文件");
    let mut output = edit.text;
    if previous.starts_with(&[0xef, 0xbb, 0xbf]) {
        output.insert(0, '\u{feff}');
    }
    ensure!(output.len() <= LIMIT as usize, "过滤器过大");
    if previous == output.as_bytes() {
        return Ok(());
    }
    check_backup_dir(root)?;
    atomic_write(&backup(root, base), &previous, true)?;
    verified(root, base, &edit.revision)?;
    atomic_write(&target, output.as_bytes(), true)
}

pub fn restore(root: &Path, filename: &str, revision: &str) -> Result<()> {
    valid_file(filename)?;
    let target = root.join(filename);
    let path = backup(root, filename);
    let prior = if path.try_exists()? {
        check_backup_dir(root)?;
        read(&path, LIMIT)?
    } else {
        // Compatibility with the previous generated-file backup format.
        managed(&target)?;
        managed(&root.join(format!("{filename}.bak")))?
    };
    parse_source(filename, &prior)?;
    verified(root, filename, revision)?;
    atomic_write(&target, &prior, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn draft(root: &Path, name: &str) -> Edit {
        let Source { text, revision, .. } = source(root, name).unwrap();
        Edit { text, revision }
    }
    fn example() -> Rule {
        Rule {
            en: "Chaos Orb".into(),
            color: [210, 230, 244],
            size: 38,
            effect: "Blue".into(),
            icon: true,
            sound: 6,
            hide: false,
        }
    }
    #[test]
    fn create_never_clobbers_and_generated_files_are_editable() -> Result<()> {
        let d = tempfile::tempdir()?;
        let root = d.path();
        let text = render(&[Rule {
            hide: true,
            ..example()
        }])? + "\r\nShow\r\n";
        assert!(text.contains("AreaLevel >= 65\r\n    StackSize <= 1"));
        let independent = || Edit {
            text: text.clone(),
            revision: String::new(),
        };
        assert!(save(root, "", FILE, independent(), true).is_err());
        save(root, "", FILE, independent(), false)?;
        assert_eq!(list(root)?.bases, vec![FILE]);
        assert!(save(root, "", FILE, independent(), false).is_err());
        let first = fs::read_to_string(root.join(FILE))?;
        assert_eq!(first, format!("{HEADER}{text}"));
        let mut edit = draft(root, FILE);
        edit.text = edit.text.replace("38", "42");
        save(root, FILE, FILE, edit, true)?;
        assert_eq!(list(root)?.backups, vec![FILE]);
        assert_eq!(draft(root, FILE).text, first.replace("38", "42"));
        restore(root, FILE, &draft(root, FILE).revision)?;
        assert_eq!(first, fs::read_to_string(root.join(FILE))?);
        save(root, FILE, "copy.filter", draft(root, FILE), false)?;
        assert_eq!(first, fs::read_to_string(root.join("copy.filter"))?);
        Ok(())
    }
    #[test]
    fn updates_preserve_bom_and_skip_unrelated_backups() -> Result<()> {
        let d = tempfile::tempdir()?;
        let root = d.path();
        let name = "[2] 异界.filter";
        let original = "\u{feff}Show # test\n    CustomAlertSound \"音效\\a.mp3\" 100\n";
        fs::write(root.join(name), original)?;
        fs::write(root.join(format!("{name}.bak")), "user backup")?;
        let mut edit = draft(root, name);
        edit.text = edit.text.replace("100", "120");
        save(root, name, name, edit, true)?;
        assert_eq!(
            original.replace("100", "120"),
            fs::read_to_string(root.join(name))?
        );
        assert_eq!(original, fs::read_to_string(backup(root, name))?);
        assert_eq!(
            "user backup",
            fs::read_to_string(root.join(format!("{name}.bak")))?
        );
        let rev = draft(root, name).revision;
        assert!(restore(root, name, "outdated").is_err());
        restore(root, name, &rev)?;
        assert_eq!(original, fs::read_to_string(root.join(name))?);
        Ok(())
    }
    #[test]
    #[ignore = "requires a local filter as POE2_TEST_FILTER"]
    fn real_filter_copy_round_trip() -> Result<()> {
        let original = std::path::PathBuf::from(
            std::env::var_os("POE2_TEST_FILTER").context("select a local filter")?,
        );
        let scratch = tempfile::tempdir()?;
        let root = scratch.path();
        let source = fs::read(&original)?;
        let file = original.file_name().unwrap().to_str().unwrap();
        fs::write(root.join(file), &source)?;
        let mut edit = draft(root, file);
        edit.text = format!("{}{}", render(&[example()])?, edit.text);
        let copy = "roundtrip-copy.filter";
        save(root, file, copy, draft(root, file), false)?;
        assert!(fs::read(root.join(copy))?
            .ends_with(source.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&source)));
        save(root, file, file, edit, true)?;
        assert_ne!(source, fs::read(root.join(file))?);
        restore(root, file, &draft(root, file).revision)?;
        assert_eq!(source, fs::read(root.join(file))?);
        Ok(())
    }
    #[test]
    fn edits_are_isolated_and_names_are_confined() -> Result<()> {
        let d = tempfile::tempdir()?;
        let input = d.path().join("外部底稿.filter");
        let root = &d.path().join("filters");
        let original="Show # 堆叠\r\n    StackSize >= 2\r\n    SetFontSize 32\r\n\r\nHide\r\n    Rarity Normal\r\n";
        fs::write(&input, original)?;
        let src = import(root, &input)?;
        let out = "外部底稿-poe2Hub.filter";
        let mut change = draft(root, &src.name);
        change.text = original.replace("32", "42");
        save(root, &src.name, out, change, false)?;
        assert_eq!(
            fs::read_to_string(root.join(out))?,
            format!("{HEADER}{}", original.replace("32", "42"))
        );
        assert_eq!(fs::read_to_string(root.join(&src.name))?, original);
        assert!(save(root, &src.name, out, draft(root, &src.name), true).is_err());
        for bad in [
            "..\\out.filter",
            "foo/evil.filter",
            "CON.filter",
            "a:stream.filter",
            "*.filter",
            "外部底稿.filter",
            "test.exe",
            ".filter",
        ] {
            assert!(save(root, &src.name, bad, draft(root, &src.name), false).is_err())
        }
        let old = draft(root, &src.name);
        fs::write(root.join(&src.name), "Show\n")?;
        assert!(save(root, &src.name, &src.name, old, true).is_err());
        assert_eq!(fs::read_to_string(root.join(&src.name))?, "Show\n");
        assert!(import(root, &input).is_err());
        Ok(())
    }
    #[test]
    fn rejects_commands_and_protected_hide() {
        for en in ["Divine Orb", "Mirror of Kalandra", "Orb\"\r\nHide"] {
            assert!(render(&[Rule {
                en: en.into(),
                hide: true,
                ..example()
            }])
            .is_err());
        }
    }
}

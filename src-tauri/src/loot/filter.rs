use super::{atomic_write, bundle::read};
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, fs, path::Path};
const FILE: &str = "poe2Hub.filter";
const BACKUP: &str = "poe2Hub.filter.bak";
const HEADER: &str = "# poe2Hub / POE2 currency filter v1\r\n";
const LIMIT: u64 = 8_000_000;

#[derive(Serialize)]
pub struct Directory {
    path: String,
    bases: Vec<String>,
    installed: bool,
    backup: bool,
}

pub fn list(root: &Path) -> Result<Directory> {
    let mut bases = Vec::new();
    if root.try_exists()? {
        for file in fs::read_dir(root)? {
            let entry = file?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.file_type()?.is_file()
                && !name.eq_ignore_ascii_case(FILE)
                && name.to_ascii_lowercase().ends_with(".filter")
            {
                bases.push(name)
            }
        }
    }
    bases.sort();
    Ok(Directory {
        path: root.display().to_string(),
        bases,
        installed: root.join(FILE).is_file(),
        backup: root.join(BACKUP).is_file(),
    })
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

fn render(rules: &[Rule], base: &str) -> Result<String> {
    ensure!((1..=1500).contains(&rules.len()), "请先选择可用的物品");
    let mut text = HEADER.to_string();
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
            text.push_str(&format!("\r\nHide\r\n    BaseType == \"{name}\"\r\n    AreaLevel >= 65\r\n    StackSize <= 1\r\n"));
        }
        let [r, g, b] = rule.color;
        text.push_str(&format!("\r\nShow\r\n    BaseType == \"{name}\"\r\n    SetFontSize {}\r\n    SetTextColor {r} {g} {b}\r\n    SetBorderColor {r} {g} {b}\r\n    SetBackgroundColor 20 20 24 235\r\n",rule.size));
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
    text.push_str("\r\n# Original rules\r\n");
    text.push_str(base);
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

pub fn save(root: &Path, base: &str, rules: &[Rule]) -> Result<()> {
    let original = if base.is_empty() {
        "Show\r\n".into()
    } else {
        ensure!(
            list(root)?.bases.iter().any(|b| b == base),
            "底稿不存在，请重新选择"
        );
        let bytes = read(&root.join(base), LIMIT)?;
        let s = String::from_utf8(bytes).context("底稿需要使用 UTF-8 编码")?;
        let s = s.trim_start_matches('\u{feff}');
        ensure!(
            !s.trim().is_empty() && !s.contains('\0') && !s.starts_with("# poe2Hub /"),
            "底稿为空、编码不正确或已包含生成的规则"
        );
        s.to_string()
    };
    let output = render(rules, &original)?;
    ensure!(output.len() <= LIMIT as usize, "过滤器过大");
    fs::create_dir_all(root)?;
    let target = root.join(FILE);
    let existing = target.try_exists()?;
    if existing {
        let bytes = managed(&target)?;
        if bytes == output.as_bytes() {
            return Ok(());
        }
        let backup = root.join(BACKUP);
        if backup.try_exists()? {
            managed(&backup)?;
        }
        atomic_write(&backup, &bytes, true)?;
    }
    atomic_write(&target, output.as_bytes(), existing)
}

pub fn restore(root: &Path) -> Result<()> {
    let target = root.join(FILE);
    managed(&target)?;
    atomic_write(&target, &managed(&root.join(BACKUP))?, true)
}

#[cfg(test)]
mod tests {
    use super::*;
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
    fn preserves_source_and_restores_prior_version() -> Result<()> {
        let d = tempfile::tempdir()?;
        let root = d.path();
        let name = "[2] 异界.filter";
        let original = "\u{feff}Show # test\n    CustomAlertSound \"音效\\a.mp3\" 100\n";
        fs::write(root.join(name), original)?;
        save(root, name, &[example()])?;
        let first = fs::read_to_string(root.join(FILE))?;
        assert!(first.contains("BaseType == \"Chaos Orb\"") && first.ends_with(&original[3..]));
        save(
            root,
            name,
            &[Rule {
                hide: true,
                ..example()
            }],
        )?;
        assert!(
            fs::read_to_string(root.join(FILE))?.contains("AreaLevel >= 65\r\n    StackSize <= 1")
        );
        restore(root)?;
        assert_eq!(first, fs::read_to_string(root.join(FILE))?);
        assert_eq!(original, fs::read_to_string(root.join(name))?);
        assert!(save(root, "../x.filter", &[example()]).is_err());
        fs::write(root.join(FILE), "Show")?;
        assert!(save(root, "", &[example()]).is_err());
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
        save(root, file, &[example()])?;
        let first = fs::read(root.join(FILE))?;
        assert!(first.ends_with(source.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&source)));
        save(root, "", &[example()])?;
        assert!(fs::read(root.join(FILE))?.ends_with(b"Show\r\n"));
        restore(root)?;
        assert_eq!(first, fs::read(root.join(FILE))?);
        assert_eq!(source, fs::read(root.join(file))?);
        Ok(())
    }
    #[test]
    fn rejects_commands_and_protected_hide() {
        for en in ["Divine Orb", "Mirror of Kalandra", "Orb\"\r\nHide"] {
            assert!(render(
                &[Rule {
                    en: en.into(),
                    hide: true,
                    ..example()
                }],
                ""
            )
            .is_err());
        }
    }
}

use regex::Regex;
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap},
    path::Path,
    sync::LazyLock,
};
static MARKUP: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[([^\]|]+)\|([^\]]+)\]|\[([^\]]+)\]").unwrap());
static TOKENS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\{\d+\}|[-+]?\d+(?:\.\d+)?").unwrap());
fn plain(s: &str) -> String {
    MARKUP
        .replace_all(s, |c: &regex::Captures| {
            c.get(2).or(c.get(3)).unwrap().as_str().to_owned()
        })
        .into_owned()
}
static RANGE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(\{\d+\}|[-+]?\d+(?:\.\d+)?)\s*[-–]\s*(\{\d+\}|[-+]?\d+(?:\.\d+)?)").unwrap()
});
fn normalized(s: &str) -> String {
    RANGE
        .replace_all(&plain(s), "${1}至${2}")
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect()
}
static PLUS_TEMPLATE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\+(\{\d+\})").unwrap());
fn shape(s: &str) -> String {
    TOKENS
        .replace_all(&PLUS_TEMPLATE.replace_all(&normalized(s), "$1"), "#")
        .into_owned()
}
struct Template {
    en: String,
    zh: String,
}
pub struct Locale {
    exact: HashMap<String, BTreeSet<String>>,
    names: HashMap<String, String>,
    patterns: HashMap<String, Vec<Template>>,
}
impl Locale {
    pub fn load(root: &Path) -> Result<Self, String> {
        let mut out = Self {
            exact: HashMap::new(),
            names: HashMap::new(),
            patterns: HashMap::new(),
        };
        for file in ["items", "uniques", "gems", "stats", "passives", "aliases"] {
            if file == "aliases" && !root.join("aliases.json").exists() {
                continue;
            }
            let data: Value = serde_json::from_slice(
                &std::fs::read(root.join(format!("{file}.json"))).map_err(|e| e.to_string())?,
            )
            .map_err(|e| e.to_string())?;
            for (en, zh) in data["entries"].as_object().ok_or("翻译字典不完整")? {
                if let Some(zh) = zh.as_str() {
                    if ["items", "uniques", "gems"].contains(&file) {
                        out.names
                            .entry(normalized(zh))
                            .or_insert_with(|| en.clone());
                    }
                    if zh.contains('{') {
                        let patterns = out.patterns.entry(shape(zh)).or_default();
                        if file == "aliases" {
                            patterns.retain(|template| template.zh != normalized(zh));
                        }
                        patterns.push(Template {
                            en: en.clone(),
                            zh: normalized(zh),
                        });
                    } else {
                        if file == "aliases" {
                            out.exact.insert(normalized(zh), BTreeSet::new());
                        }
                        out.exact
                            .entry(normalized(zh))
                            .or_default()
                            .insert(en.clone());
                    }
                }
            }
        }
        Ok(out)
    }
    pub fn translate(&self, text: &str) -> Option<String> {
        let clean = plain(text);
        if !clean
            .chars()
            .any(|c| ('\u{3400}'..='\u{9fff}').contains(&c))
        {
            return Some(clean);
        }
        let key = normalized(&clean);
        if let Some(values) = self.exact.get(&key) {
            if values.len() == 1 {
                return values.first().cloned();
            }
        }
        let mut results = BTreeSet::new();
        if let Some(patterns) = self.patterns.get(&shape(&clean)) {
            let numbers: Vec<_> = TOKENS.find_iter(&key).map(|m| m.as_str()).collect();
            for p in patterns {
                let expected: Vec<_> = TOKENS.find_iter(&p.zh).map(|m| m.as_str()).collect();
                if expected.len() != numbers.len() {
                    continue;
                }
                let mut en = p.en.clone();
                let mut valid = true;
                for (token, value) in expected.iter().zip(&numbers) {
                    if token.starts_with('{') {
                        if en.contains(&format!("+{token}")) && value.starts_with('-') {
                            en = en.replace(&format!("+{token}"), value);
                        } else {
                            let replacement = if en.contains(&format!("+{token}")) {
                                value.trim_start_matches('+')
                            } else {
                                value
                            };
                            en = en.replace(token, replacement);
                        }
                    } else if token != value {
                        valid = false;
                        break;
                    }
                }
                if valid && !en.contains('{') {
                    if !(numbers.iter().any(|n| n.starts_with('+')) && en.contains(" is ")) {
                        results.insert(en.to_lowercase());
                    }
                }
            }
        }
        if results.len() == 1 {
            results.into_iter().next()
        } else {
            None
        }
    }
    pub fn item_text(&self, text: &str) -> Result<String, String> {
        let lines: Vec<_> = text.lines().map(str::trim).collect();
        let start = lines
            .iter()
            .position(|s| s.starts_with("稀有度") || s.starts_with("Rarity:"))
            .ok_or("请复制完整装备文本，包括稀有度、名称和基底")?;
        let mut output = Vec::new();
        for (i, line) in lines[start..].iter().enumerate() {
            let line = line.replace('：', ":");
            let converted = if i == 0 {
                let rarity = line
                    .split_once(':')
                    .map(|(_, v)| v.trim())
                    .ok_or("缺少物品稀有度")?;
                let rarity = match rarity {
                    "普通" => "Normal",
                    "魔法" => "Magic",
                    "稀有" => "Rare",
                    "传奇" | "暗金" => "Unique",
                    en => en,
                };
                format!("Rarity: {rarity}")
            } else if line == "已腐化" {
                "Corrupted".into()
            } else if line == "未鉴定" {
                "Unidentified".into()
            } else if let Some((label, value)) = line.split_once(':') {
                let translated = match label.trim() {
                    "物品等级" => Some("Item Level"),
                    "品质" => Some("Quality"),
                    "插槽" => Some("Sockets"),
                    "需求" => Some("Requirements"),
                    "等级" => Some("Level"),
                    "力量" => Some("Str"),
                    "敏捷" => Some("Dex"),
                    "智慧" | "智力" => Some("Int"),
                    _ => None,
                };
                translated
                    .map(|label| format!("{label}:{}", value.replace("(augmented)", "")))
                    .unwrap_or_else(|| self.translate(&line).unwrap_or_else(|| plain(&line)))
            } else {
                self.names
                    .get(&normalized(&line))
                    .cloned()
                    .or_else(|| self.translate(&line))
                    .unwrap_or_else(|| plain(&line))
            };
            output.push(converted);
        }
        Ok(output.join("\n"))
    }
    fn line(&self, text: &str, warnings: &mut BTreeSet<String>) -> String {
        if text.contains('\n') {
            if let Some(translated) = self.translate(text) {
                return translated;
            }
        }
        // Translate semantic prefixes separately: gem names and bonded rune
        // effects have independent dictionaries and must keep their conditions.
        let clean = plain(text);
        if let Some(effect) = clean
            .trim()
            .strip_prefix("羁绊：")
            .or_else(|| clean.trim().strip_prefix("羁绊:"))
        {
            return format!("Bonded: {}", self.line(effect.trim(), warnings));
        }
        if let Some(skill) = clean
            .trim()
            .strip_prefix("获得技能: 等级 ")
            .or_else(|| clean.trim().strip_prefix("获得技能：等级 "))
        {
            if let Some((level, name)) = skill.split_once(' ') {
                if level.parse::<u32>().is_ok() {
                    if let Some(name) = self.translate(name) {
                        return format!("Grants Skill: Level {level} {name}");
                    }
                }
            }
        }
        text.lines()
            .map(|line| {
                self.translate(line).unwrap_or_else(|| {
                    warnings.insert(format!("未翻译词缀：{}", plain(line)));
                    plain(line)
                })
            })
            .collect::<Vec<_>>()
            .join("\n")
    }
    fn item(&self, item: &Value, support: bool, warnings: &mut BTreeSet<String>) -> Value {
        let mut item = item.clone();
        for field in ["name", "typeLine", "baseType"] {
            if let Some(value) = item[field].as_str() {
                let translated = self
                    .names
                    .get(&normalized(value))
                    .cloned()
                    .or_else(|| self.translate(value))
                    .unwrap_or_else(|| plain(value));
                item[field] = json!(translated);
            }
        }
        // Magic typeLine contains translated affixes; baseType is the API's
        // authoritative undecorated base and preserves the real numeric mods.
        if item["frameType"]
            .as_u64()
            .is_some_and(|rarity| matches!(rarity, 0 | 1 | 11 | 12))
        {
            if let Some(base) = item["baseType"].as_str().filter(|base| !base.is_empty()) {
                item["typeLine"] = json!(base);
            }
        }
        if support {
            let base = item["typeLine"]
                .as_str()
                .unwrap_or("")
                .trim_end_matches(" Support")
                .to_owned();
            item["typeLine"] = json!(base);
            item["support"] = json!(true);
        }
        if item["frameType"]
            .as_u64()
            .is_some_and(|rarity| matches!(rarity, 2 | 13))
            && item["name"]
                .as_str()
                .is_some_and(|s| s.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c)))
        {
            item["name"] = json!("Imported Item");
        }
        for field in [
            "implicitMods",
            "explicitMods",
            "craftedMods",
            "fracturedMods",
            "enchantMods",
            "runeMods",
            "scourgeMods",
            "desecratedMods",
            "mutatedMods",
        ] {
            if item["frameType"] == 5 {
                continue;
            }
            if let Some(mods) = item[field].as_array_mut() {
                for m in mods {
                    if let Some(s) = m.as_str() {
                        *m = json!(self.line(s, warnings));
                    } else if let Some(s) = m["description"].as_str() {
                        m["description"] = json!(self.line(s, warnings));
                    }
                }
            }
        }
        for field in ["properties", "requirements", "grantedSkills"] {
            if let Some(props) = item[field].as_array_mut() {
                for p in props {
                    let name = p["name"].as_str().unwrap_or("");
                    let translated = match p["type"].as_u64() {
                        Some(5 | 62) => "Level".into(),
                        Some(6) => "Quality".into(),
                        _ => self.translate(name).unwrap_or_else(|| plain(name)),
                    };
                    p["name"] = json!(translated);
                    if field == "grantedSkills" {
                        p["name"] = json!("Grants Skill");
                        if let Some(values) = p["values"].as_array_mut() {
                            for value in values {
                                if let Some(skill) =
                                    value[0].as_str().and_then(|s| s.strip_prefix("等级 "))
                                {
                                    if let Some((level, name)) = skill.split_once(' ') {
                                        if let Some(name) = self.translate(name) {
                                            value[0] = json!(format!("Level {level} {name}"));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        if let Some(gems) = item["socketedItems"].as_array_mut() {
            for gem in gems {
                let support = gem["support"].as_bool().unwrap_or(true);
                *gem = self.item(gem, support, warnings);
            }
        }
        item
    }
    pub fn trade_item(&self, item: &Value) -> Result<(Value, Vec<String>), String> {
        if !item["frameType"].as_u64().is_some_and(|r| r <= 3) || item.to_string().len() > 262144 {
            return Err("该市集物品不是可替换装备，或数据过大".into());
        }
        let mut warnings = BTreeSet::new();
        let mut item = self.item(item, false, &mut warnings);
        if item["properties"].is_null() {
            item["properties"] = json!([]);
        }
        if item["requirements"].is_null() {
            item["requirements"] = json!([]);
        }
        if item["name"].is_null() {
            item["name"] = json!("");
        }
        if item["typeLine"].as_str().unwrap_or("").is_empty() {
            return Err("装备缺少底材".into());
        }
        Ok((item, warnings.into_iter().collect()))
    }
    pub fn character(&self, snapshot: &Value) -> Result<(Value, Vec<String>), String> {
        let role = &snapshot["role"];
        let level = role["level"]
            .as_u64()
            .filter(|l| *l > 0 && *l <= 100)
            .ok_or("角色等级无效")?;
        let mut warnings =
            BTreeSet::from(["WeGame 不包含战斗配置和主技能选择，请核对配置后再比较 DPS。".into()]);
        let equipment = snapshot["equipments"]["equipments"]
            .as_array()
            .ok_or("缺少装备")?
            .iter()
            .map(|i| self.item(i, false, &mut warnings))
            .collect::<Vec<_>>();
        let skills = snapshot["skills"]["skills"]
            .as_array()
            .ok_or("缺少技能")?
            .iter()
            .map(|i| self.item(i, false, &mut warnings))
            .collect::<Vec<_>>();
        let mut passives = snapshot["talentTree"]["talent_tree"].clone();
        if !passives["hashes"].is_array() {
            return Err("缺少天赋数据".into());
        }
        if let Some(overrides) = passives["skill_overrides"].as_object_mut() {
            for node in overrides.values_mut() {
                for (field, name) in [
                    ("grantedStrength", "Strength"),
                    ("grantedDexterity", "Dexterity"),
                    ("grantedIntelligence", "Intelligence"),
                ] {
                    if node[field].as_u64().unwrap_or(0) > 0 {
                        node["name"] = json!(name);
                    }
                }
            }
        }
        if let Some(quests) = passives["quest_stats"].as_array_mut() {
            for quest in quests {
                if let Some(text) = quest.as_str() {
                    *quest = json!(self.line(text, &mut warnings));
                }
            }
        }
        let raw = snapshot["jewels"]["jewel_data"].as_str().unwrap_or("[]");
        let jewels: Value = serde_json::from_str(raw).map_err(|_| "珠宝数据无效")?;
        let mut jewel_items = Vec::new();
        for entry in jewels.as_array().ok_or("珠宝列表无效")? {
            let j = &entry["jewel"];
            let x = entry["socket_id"]
                .as_str()
                .and_then(|s| s.strip_prefix("PassiveJewel_"))
                .and_then(|s| s.parse::<u32>().ok())
                .ok_or("珠宝插槽无效")?;
            let mods = j["mod_descriptions"]
                .as_array()
                .into_iter()
                .flatten()
                .flat_map(|m| m["values"].as_array().into_iter().flatten().cloned())
                .collect::<Vec<_>>();
            let item = json!({"id":j["id"],"name":j["display_name"],"typeLine":j["name"],"baseType":j["name"],"frameType":j["rarity"],"ilvl":j["level"],"identified":true,"properties":[],"requirements":[],"inventoryId":"PassiveJewels","x":x,"explicitMods":mods});
            jewel_items.push(self.item(&item, false, &mut warnings));
        }
        Ok((
            json!({"name":role["name"],"class":role["class_name"],"level":level,"league":role["league"],"passives":passives,"equipment":equipment,"skills":skills,"jewels":jewel_items}),
            warnings.into_iter().collect(),
        ))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn translates_current_focus_wand_and_runeforged_rarity_without_cache() {
        let locale =
            Locale::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/locale/poe2"))
                .unwrap();
        let mut warnings = BTreeSet::new();
        for (zh, en) in [("辉光法器", "Radiant Focus"), ("灼热法杖", "Searing Wand")] {
            let item = locale.item(
                &json!({"frameType":2,"name":"疫源 灵光","typeLine":zh,"baseType":zh}),
                false,
                &mut warnings,
            );
            assert_eq!(item["baseType"], en);
            assert_eq!(item["typeLine"], en);
            assert_eq!(item["name"], "Imported Item");
        }
        let runic = locale.item(&json!({"frameType":13,"name":"风暴 防身甲","typeLine":"符文奉愿之衣","baseType":"符文奉愿之衣"}), false, &mut warnings);
        assert_eq!(runic["baseType"], "Runeforged Votive Raiment");
        assert_eq!(runic["name"], "Imported Item");
        assert!(warnings.is_empty());
    }
    #[test]
    fn preserves_active_spells_socketed_inside_meta_skills() {
        let locale =
            Locale::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/locale/poe2"))
                .unwrap();
        let item = locale.item(
            &json!({
                "typeLine":"法术节魔",
                "socketedItems":[
                    {"typeLine":"寒霜爆","support":false},
                    {"typeLine":"赤炼","support":true}
                ]
            }),
            false,
            &mut BTreeSet::new(),
        );
        assert_eq!(item["socketedItems"][0]["typeLine"], "Frost Bomb");
        assert_eq!(item["socketedItems"][0]["support"], false);
        assert_eq!(item["socketedItems"][1]["support"], true);
    }

    #[test]
    fn imports_current_damage_granted_skills_and_conditional_runes() {
        let locale =
            Locale::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/locale/poe2"))
                .unwrap();
        let mut warnings = BTreeSet::new();
        assert_eq!(
            locale.line("获得等同于28%伤害的额外闪电伤害", &mut warnings),
            "gain 28% of damage as extra lightning damage"
        );
        assert_eq!(locale.line("魔力再生率的增幅与减益也作用于\n[ESRechargeRate|能量护盾充能速度]", &mut warnings), "Increases and Reductions to Mana Regeneration Rate also apply to Energy Shield Recharge Rate");
        assert_eq!(
            locale.line("羁绊： +20 生命上限", &mut warnings),
            "Bonded: +20 to maximum Life"
        );
        let item = locale.item(&json!({"frameType":2,"name":"","typeLine":"Frigid Wand","grantedSkills":[{"name":"获得技能","values":[["等级 18 凛冬碎片",25]]}]}), false, &mut warnings);
        assert_eq!(item["grantedSkills"][0]["name"], "Grants Skill");
        assert_eq!(
            item["grantedSkills"][0]["values"][0][0],
            "Level 18 Shard of Winter"
        );
        assert!(warnings.is_empty());
    }
    #[test]
    fn translates_ranges_and_uses_unadorned_magic_base() {
        let locale =
            Locale::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/locale/poe2"))
                .unwrap();
        assert_eq!(
            locale.translate("攻击附加 1 - 3 物理伤害").as_deref(),
            Some("adds 1 to 3 physical damage to attacks")
        );
        assert_eq!(
            locale.translate("能量球上限提高 25%").as_deref(),
            Some("25% increased maximum charges")
        );
        assert_eq!(
            locale
                .translate("弓类攻击有 +50% 的溢出几率发射一个额外投射物")
                .as_deref(),
            Some("bow attacks have +50% surpassing chance to fire an additional projectile")
        );
        assert_eq!(
            locale.translate("每击中一名敌人获得 4 点生命").as_deref(),
            Some("4 life gained for each enemy hit by attacks")
        );
        assert_ne!(normalized("1 - 3"), normalized("-13"));
        let mut warnings = BTreeSet::new();
        let magic = locale.item(
            &json!({"frameType":1,"name":"","typeLine":"催化的 成功之 粗制弓","baseType":"粗制弓"}),
            false,
            &mut warnings,
        );
        assert_eq!(magic["typeLine"], "Crude Bow");
        assert_eq!(
            locale.translate("宽矢箭袋").as_deref(),
            Some("Broadhead Quiver")
        );
    }
    #[test]
    fn reorders_template_values_and_refuses_ambiguity() {
        let locale = Locale {
            exact: HashMap::new(),
            names: HashMap::new(),
            patterns: HashMap::from([(
                shape("增加{1}点，减少{0}点"),
                vec![Template {
                    en: "Gain {1}, lose {0}".into(),
                    zh: normalized("增加{1}点，减少{0}点"),
                }],
            )]),
        };
        assert_eq!(
            locale.translate("增加 20 点，减少 3 点").as_deref(),
            Some("gain 20, lose 3")
        );
        assert_eq!(plain("[Spell|法术]伤害"), "法术伤害");
        assert!(locale.translate("未知词缀").is_none());
    }
}

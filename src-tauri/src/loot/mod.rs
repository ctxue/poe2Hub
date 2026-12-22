mod bundle;
mod filter;
mod prices;

use anyhow::{ensure, Context, Result};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

fn atomic_write(path: &Path, data: &[u8], replace: bool) -> Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().context("找不到输出目录")?)?;
    temp.write_all(data)?;
    temp.as_file().sync_all()?;
    if replace {
        temp.persist(path)?;
    } else {
        temp.persist_noclobber(path)?;
    }
    Ok(())
}

#[cfg(windows)]
fn ensure_closed() -> Result<()> {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_NO_MORE_FILES, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::*,
    };
    // Only inspect executable names. No handles to the game process are opened.
    unsafe {
        let handle = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        ensure!(
            handle != INVALID_HANDLE_VALUE,
            "无法检查游戏状态，已停止写入"
        );
        let mut entry = PROCESSENTRY32W::default();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(handle, &mut entry);
        while ok != 0 {
            let end = entry
                .szExeFile
                .iter()
                .position(|&u| u == 0)
                .unwrap_or(entry.szExeFile.len());
            let name = String::from_utf16_lossy(&entry.szExeFile[..end]).to_ascii_lowercase();
            if name.starts_with("pathofexile")
                || matches!(
                    name.as_str(),
                    "wegame.exe" | "wegamelauncher.exe" | "client.exe" | "tcls.exe"
                )
            {
                CloseHandle(handle);
                anyhow::bail!("请先退出游戏和启动器（{name}）再操作");
            }
            ok = Process32NextW(handle, &mut entry);
        }
        let complete = GetLastError() == ERROR_NO_MORE_FILES;
        CloseHandle(handle);
        ensure!(complete, "无法完整检查游戏状态，已停止写入");
    }
    Ok(())
}
#[cfg(not(windows))]
fn ensure_closed() -> Result<()> {
    anyhow::bail!("物价补丁仅支持 Windows 国服")
}

#[derive(Default)]
pub struct State(Mutex<Option<PathBuf>>);

fn game_dir(dir: &Path) -> bool {
    dir.join("PathOfExile_x64.exe").is_file()
        && dir.join("rail_files").is_dir()
        && dir.join("Bundles2").join("_.index.bin").is_file()
}

fn detect() -> Option<PathBuf> {
    (b'C'..=b'Z')
        .map(|d| {
            PathBuf::from(format!(
                "{}:/WeGameApps/rail_apps/流放之路：降临(2002052)",
                d as char
            ))
        })
        .find(|p| game_dir(p))
}

#[tauri::command]
pub async fn loot_prices(
    window: tauri::Webview,
    action: String,
    revision: Option<String>,
    labels: Option<Vec<prices::Label>>,
) -> Result<Option<prices::Scan>, String> {
    super::authorize(&window)?;
    tauri::async_runtime::spawn_blocking(move || process_prices(window, action, revision, labels))
        .await
        .map_err(|_| "物价处理意外中断")?
        .map_err(|e| format!("{e:#}"))
}

fn process_prices(
    window: tauri::Webview,
    action: String,
    revision: Option<String>,
    labels: Option<Vec<prices::Label>>,
) -> Result<Option<prices::Scan>> {
    let state = window.state::<State>();
    let mut selected = state
        .0
        .try_lock()
        .map_err(|_| anyhow::anyhow!("正在处理游戏文件"))?;
    let cache = window.path().app_local_data_dir()?.join("loot-backups");
    let game = match action.as_str() {
        "pick" => {
            let Some(path) = window
                .dialog()
                .file()
                .set_parent(&window.window())
                .set_title("选择含 PathOfExile_x64.exe 的降临安装目录")
                .blocking_pick_folder()
            else {
                return Ok(None);
            };
            path.into_path()
                .map_err(|_| anyhow::anyhow!("请选择本地游戏文件夹"))?
        }
        "scan" => selected
            .clone()
            .or_else(detect)
            .context("未找到国服安装目录，请手动选取游戏文件夹")?,
        "apply" | "restore" => selected.clone().context("请先检测游戏目录")?,
        _ => anyhow::bail!("未知的物价操作"),
    };
    ensure!(game_dir(&game), "请选择国服《流放之路：降临》的安装目录");
    let root = game.join("Bundles2");
    ensure!(
        root.canonicalize()?.parent() == Some(game.canonicalize()?.as_path()),
        "资源包目录不在游戏内"
    );
    if matches!(action.as_str(), "apply" | "restore") {
        let revision = revision.context("请重新检测客户端")?;
        let labels = labels.unwrap_or_default();
        let warning = if action == "apply" {
            format!("本次共 {} 种物品，会替换此前的整套价签。未启用、未匹配或报价过期的物品将恢复原名。\n\n将备份并替换 Bundles2 的资源索引。修改客户端可能导致游戏异常、被修复或账号处罚。请关闭游戏和 WeGame，更新游戏前先还原。",labels.len())
        } else {
            "将恢复本次安装物价补丁前的原始索引。请保持游戏和 WeGame 关闭。".into()
        };
        if !window
            .dialog()
            .message(format!("{warning}\n\n{}\n\n确认继续？", game.display()))
            .parent(&window.window())
            .kind(MessageDialogKind::Warning)
            .title("poe2Hub · 国服物价补丁")
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show()
        {
            return Ok(None);
        }
        if action == "apply" {
            prices::apply(&root, &cache, &revision, &labels)?
        } else {
            prices::restore(&root, &cache, &revision)?
        }
    }
    let result = prices::scan(&root, &cache)?;
    *selected = Some(game);
    Ok(Some(result))
}

#[tauri::command]
pub async fn loot_filter_source(
    window: tauri::Webview,
    base: Option<String>,
) -> Result<Option<filter::Source>, String> {
    super::authorize(&window)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<_> {
        let root = filter_dir(&window)?;
        if let Some(name) = base {
            return filter::source(&root, &name).map(Some);
        }
        let Some(selected) = window
            .dialog()
            .file()
            .set_parent(&window.window())
            .set_title("选择要复制到游戏过滤目录的底稿")
            .add_filter("过滤器", &["filter"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = selected
            .into_path()
            .map_err(|_| anyhow::anyhow!("请选择本地过滤器"))?;
        filter::import(&root, &path).map(Some)
    })
    .await
    .map_err(|_| "读取底稿中断")?
    .map_err(|e| format!("{e:#}"))
}

fn filter_dir(window: &tauri::Webview) -> Result<PathBuf> {
    Ok(window
        .path()
        .document_dir()?
        .join("My Games")
        .join("Path of Exile 2"))
}

#[tauri::command]
pub fn loot_filter_preview(
    window: tauri::Webview,
    rules: Vec<filter::Rule>,
) -> Result<String, String> {
    super::authorize(&window)?;
    filter::render(&rules).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn loot_filter(
    window: tauri::Webview,
    action: String,
    base: Option<String>,
    revision: Option<String>,
    filename: Option<String>,
    edit: Option<filter::Edit>,
) -> Result<filter::Directory, String> {
    super::authorize(&window)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<_> {
        let root = filter_dir(&window)?;
        match action.as_str() {
            "list" => {}
            "open" => {
                fs::create_dir_all(&root)?;
                tauri_plugin_opener::open_path(&root, None::<&str>)?;
            }
            "save" | "update" => filter::save(
                &root,
                &base.unwrap_or_default(),
                &filename.context("请输入文件名")?,
                edit.context("请先读取过滤规则")?,
                action == "update",
            )?,
            "restore" => filter::restore(
                &root,
                &base.context("请选择文件")?,
                &revision.context("请先读取文件")?,
            )?,
            _ => anyhow::bail!("未知过滤操作"),
        }
        filter::list(&root)
    })
    .await
    .map_err(|_| "过滤器操作中断")?
    .map_err(|e| format!("{e:#}"))
}

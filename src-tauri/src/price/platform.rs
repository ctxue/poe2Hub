use super::{Action, Settings, Tip};
use serde_json::json;
use std::{
    ptr::null_mut,
    sync::mpsc::{Receiver, RecvTimeoutError},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HWND, INVALID_HANDLE_VALUE, POINT, RECT},
    Graphics::Gdi::*,
    System::{DataExchange::*, Diagnostics::ToolHelp::*, Memory::*},
    UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*},
};
use winrt::{
    core::HSTRING,
    Globalization::Language,
    Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
    Media::Ocr::OcrEngine,
    Security::Cryptography::CryptographicBuffer,
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};

// This thread only checks the foreground executable name on window changes.
// No process handles, key hooks, game files or clipboard listeners.
fn is_game(hwnd: HWND) -> bool {
    if hwnd.is_null() {
        return false;
    }
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return false;
        }
        let mut entry = PROCESSENTRY32W::default();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(snap, &mut entry);
        let mut matched = false;
        while ok != 0 {
            if entry.th32ProcessID == pid {
                let len = entry.szExeFile.iter().position(|v| *v == 0).unwrap_or(0);
                matched = matches!(
                    String::from_utf16_lossy(&entry.szExeFile[..len])
                        .to_ascii_lowercase()
                        .as_str(),
                    "pathofexile_x64.exe"
                        | "pathofexile.exe"
                        | "pathofexile_x64steam.exe"
                        | "pathofexile2.exe"
                        | "pathofexile2_x64.exe"
                        | "pathofexile2steam.exe"
                        | "pathofexilesteam.exe"
                );
                break;
            }
            ok = Process32NextW(snap, &mut entry);
        }
        CloseHandle(snap);
        matched
    }
}

pub(super) fn read_item() -> Result<String, String> {
    let text = unsafe {
        if OpenClipboard(null_mut()) == 0 {
            return Err("剪贴板正忙，请重新复制物品后再试".into());
        }
        let data = GetClipboardData(13); // CF_UNICODETEXT
        let mut value = None;
        if !data.is_null() {
            let len = GlobalSize(data) / 2;
            if (1..=65536).contains(&len) {
                let ptr = GlobalLock(data) as *const u16;
                if !ptr.is_null() {
                    let raw = std::slice::from_raw_parts(ptr, len);
                    let end = raw.iter().position(|c| *c == 0).unwrap_or(len);
                    value = String::from_utf16(&raw[..end]).ok();
                    GlobalUnlock(data);
                }
            }
        }
        CloseClipboard();
        value.unwrap_or_default()
    };
    if !item_header(&text) {
        return Err("请先悬停物品并按 Ctrl + Alt + C 复制完整信息".into());
    }
    Ok(text)
}

fn item_header(s: &str) -> bool {
    s.lines().take(4).any(|line| {
        let line = line.trim_start_matches(['\u{feff}', ' ']);
        ["稀有度", "物品稀有度", "Rarity"].iter().any(|key| {
            line.strip_prefix(key)
                .is_some_and(|rest| rest.trim_start().starts_with([':', '：']))
        })
    }) && s.contains("--------")
}

fn engine() -> Option<OcrEngine> {
    let lang = Language::CreateLanguage(&HSTRING::from("zh-Hans")).ok()?;
    OcrEngine::TryCreateFromLanguage(&lang).ok()
}

fn recognize(ocr: &OcrEngine, pixels: &[u8], w: i32, h: i32) -> winrt::core::Result<Vec<String>> {
    let buffer = CryptographicBuffer::CreateFromByteArray(pixels)?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(&buffer, BitmapPixelFormat::Bgra8, w, h)?;
    let result = ocr.RecognizeAsync(&bitmap)?.join()?;
    let lines = result.Lines()?;
    let mut found = vec![];
    for line in lines {
        let words = line.Words()?;
        let count = words.Size()?;
        if count == 0 {
            continue;
        }
        let first = words.GetAt(0)?.BoundingRect()?;
        let last = words.GetAt(count - 1)?.BoundingRect()?;
        let dx = (first.X - w as f32 / 2.)
            .max(w as f32 / 2. - last.X - last.Width)
            .max(0.);
        let dy = (first.Y + first.Height / 2. - h as f32 / 2.).abs();
        if dx < 60. && dy < 35. {
            found.push(((dx + dy * 2.) as i32, line.Text()?.to_string()));
        }
    }
    found.sort_by_key(|(distance, _)| *distance);
    Ok(found.into_iter().take(5).map(|(_, s)| s).collect())
}

// Optional ground-label fallback after a copy timeout.
// Blank padding keeps the OCR coordinate origin at the cursor near window edges.
fn scan(ocr: &OcrEngine, game: HWND, p: POINT) -> Result<Vec<String>, String> {
    const W: i32 = 480;
    const H: i32 = 180;
    let mut pixels = vec![0u8; (W * H * 4) as usize];
    unsafe {
        let mut rect = RECT::default();
        if GetForegroundWindow() != game
            || GetWindowRect(game, &mut rect) == 0
            || p.x < rect.left
            || p.y < rect.top
            || p.x >= rect.right
            || p.y >= rect.bottom
        {
            return Err("请将鼠标移到游戏内的掉落名称上".into());
        }
        let left = p.x - W / 2;
        let top = p.y - H / 2;
        let x = left.max(rect.left);
        let y = top.max(rect.top);
        let screen = GetDC(null_mut());
        if screen.is_null() {
            return Err("无法读取屏幕".into());
        }
        let dc = CreateCompatibleDC(screen);
        let bmp = CreateCompatibleBitmap(screen, W, H);
        let mut ok = false;
        if !dc.is_null() && !bmp.is_null() {
            let old = SelectObject(dc, bmp);
            PatBlt(dc, 0, 0, W, H, BLACKNESS);
            let copied = BitBlt(
                dc,
                x - left,
                y - top,
                (left + W).min(rect.right) - x,
                (top + H).min(rect.bottom) - y,
                screen,
                x,
                y,
                SRCCOPY,
            );
            SelectObject(dc, old);
            let mut info = BITMAPINFO::default();
            info.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = W;
            info.bmiHeader.biHeight = -H;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            ok = copied != 0
                && GetDIBits(
                    dc,
                    bmp,
                    0,
                    H as u32,
                    pixels.as_mut_ptr().cast(),
                    &mut info,
                    DIB_RGB_COLORS,
                ) == H;
        }
        if !bmp.is_null() {
            DeleteObject(bmp);
        }
        if !dc.is_null() {
            DeleteDC(dc);
        }
        ReleaseDC(null_mut(), screen);
        if !ok {
            return Err("无法读取画面，请使用无边框窗口或复制物品查价".into());
        }
    }
    read_label(ocr, &mut pixels, W, H)
}

fn read_label(
    ocr: &OcrEngine,
    pixels: &mut [u8],
    width: i32,
    height: i32,
) -> Result<Vec<String>, String> {
    // Invert bright lettering against dark item labels, without persisting the capture.
    for pixel in pixels.chunks_exact_mut(4) {
        let grey = 255 - pixel[0].max(pixel[1]).max(pixel[2]);
        pixel.copy_from_slice(&[grey, grey, grey, 255]);
    }
    recognize(ocr, pixels, width, height).map_err(|_| "文字识别失败，请改用复制查价".into())
}

const COPY: i32 = 1;
fn release() {
    unsafe {
        UnregisterHotKey(null_mut(), COPY);
    }
}

fn bind(config: &Settings) -> Result<(), String> {
    if unsafe { RegisterHotKey(null_mut(), COPY, MOD_NOREPEAT, 0x70 + config.key - 1) } == 0 {
        return Err(format!("F{} 已被占用，请更换查价快捷键", config.key));
    }
    Ok(())
}

fn fresh(before: u32, current: u32, after: u32, foreign: bool) -> bool {
    before != 0 && current != 0 && current != before && current == after && !foreign
}

fn key_event(vk: u16, up: bool) -> INPUT {
    let mut event = INPUT::default();
    event.r#type = INPUT_KEYBOARD;
    event.Anonymous.ki = KEYBDINPUT {
        wVk: vk,
        wScan: unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } as u16,
        dwFlags: if up { KEYEVENTF_KEYUP } else { 0 },
        ..Default::default()
    };
    event
}

fn same_target(game: HWND, origin: POINT) -> bool {
    let mut p = POINT::default();
    unsafe {
        GetForegroundWindow() == game
            && GetCursorPos(&mut p) != 0
            && p.x.abs_diff(origin.x) <= 12
            && p.y.abs_diff(origin.y) <= 12
            && GetAncestor(WindowFromPoint(p), GA_ROOT) == game
    }
}

// One foreground-only copy. Never clear the clipboard or accept its previous value.
fn capture(
    game: HWND,
    origin: POINT,
    ocr: Option<&OcrEngine>,
) -> Result<serde_json::Value, String> {
    let moved = "请将鼠标停在目标装备上，等提示框出现后再查价";
    unsafe {
        if [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN, VK_C]
            .iter()
            .any(|k| GetAsyncKeyState(*k as i32) < 0)
        {
            return Err("请松开其他按键，再单按查价键".into());
        }
        let keys = [
            key_event(VK_CONTROL, false),
            key_event(VK_C, false),
            key_event(VK_C, true),
            key_event(VK_CONTROL, true),
        ];
        let before = GetClipboardSequenceNumber();
        if before == 0 {
            return Err("无法验证剪贴板更新，已取消查价".into());
        }
        if !same_target(game, origin) {
            return Err(moved.into());
        }
        let size = size_of::<INPUT>() as i32;
        let sent = SendInput(4, keys.as_ptr(), size);
        if sent != 4 {
            if sent > 0 && sent < 4 {
                let start = if sent == 2 { 2 } else { 3 };
                SendInput(4 - start, keys.as_ptr().add(start as usize), size);
            }
            return Err("无法发送复制指令，请检查游戏和应用的运行权限是否一致".into());
        }
        let mut pid = 0;
        GetWindowThreadProcessId(game, &mut pid);
        let deadline = Instant::now() + Duration::from_millis(850);
        let mut changed = false;
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(12));
            let current = GetClipboardSequenceNumber();
            if current == before || current == 0 {
                continue;
            }
            changed = true;
            let owner = GetClipboardOwner();
            let mut source = 0;
            if !owner.is_null() {
                GetWindowThreadProcessId(owner, &mut source);
            }
            if !fresh(
                before,
                current,
                GetClipboardSequenceNumber(),
                source != 0 && source != pid,
            ) {
                continue;
            }
            if let Ok(text) = read_item() {
                if current != GetClipboardSequenceNumber() {
                    continue;
                }
                if !same_target(game, origin) {
                    return Err(moved.into());
                }
                return Ok(json!({"text":text}));
            }
        }
        if !same_target(game, origin) {
            return Err(moved.into());
        }
        if !changed {
            if let Some(reader) = ocr {
                let lines = scan(reader, game, origin)?;
                if lines.len() == 1
                    && same_target(game, origin)
                    && GetClipboardSequenceNumber() == before
                {
                    return Ok(json!({"lines":lines}));
                }
            }
        }
        Err(if changed {
            "未收到游戏写入的完整物品，请悬停装备重试"
        } else {
            "游戏未复制新物品，已忽略旧内容。请检查悬停位置和运行权限"
        }
        .into())
    }
}

fn position(p: POINT, work: RECT, w: i32, h: i32) -> (i32, i32) {
    let x = if p.x + 24 + w <= work.right {
        p.x + 24
    } else {
        p.x - w - 24
    };
    let y = if p.y + 18 + h <= work.bottom {
        p.y + 18
    } else {
        p.y - h - 18
    };
    fit(x, y, work, w, h)
}

fn fit(x: i32, y: i32, work: RECT, w: i32, h: i32) -> (i32, i32) {
    (
        x.clamp(work.left, (work.right - w).max(work.left)),
        y.clamp(work.top, (work.bottom - h).max(work.top)),
    )
}

pub(super) fn drag_position(hwnd: HWND, dx: i32, dy: i32) -> Result<(i32, i32), String> {
    let mut p = POINT::default();
    let mut rect = RECT::default();
    let mut info = MONITORINFO::default();
    info.cbSize = size_of::<MONITORINFO>() as u32;
    unsafe {
        if GetCursorPos(&mut p) == 0
            || GetWindowRect(hwnd, &mut rect) == 0
            || GetMonitorInfoW(MonitorFromPoint(p, MONITOR_DEFAULTTONEAREST), &mut info) == 0
        {
            return Err("未能读取浮窗位置".into());
        }
    }
    Ok(fit(
        p.x.saturating_sub(dx),
        p.y.saturating_sub(dy),
        info.rcWork,
        rect.right - rect.left,
        rect.bottom - rect.top,
    ))
}

pub(super) fn resize(hwnd: HWND, height: i32) {
    let mut rect = RECT::default();
    let mut info = MONITORINFO::default();
    info.cbSize = size_of::<MONITORINFO>() as u32;
    unsafe {
        if GetWindowRect(hwnd, &mut rect) == 0
            || GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut info) == 0
        {
            return;
        }
        let work = info.rcWork;
        let h = height.min(work.bottom - work.top);
        let w = rect.right - rect.left;
        let (x, y) = fit(rect.left, rect.top, work, w, h);
        SetWindowPos(hwnd, null_mut(), x, y, w, h, SWP_NOACTIVATE | SWP_NOZORDER);
    }
}

fn present(view: &tauri::WebviewWindow, p: POINT, tip: &Tip) {
    let Ok(hwnd) = view.hwnd() else {
        return;
    };
    let hwnd = hwnd.0;
    let Ok(data) = serde_json::to_string(tip) else {
        return;
    };
    // Stay out of the way during lookup. The final card is movable and editable.
    if view.set_ignore_cursor_events(tip.loading).is_err() {
        return;
    }
    let scale = view.scale_factor().unwrap_or(1.);
    let width = if tip.market.is_some() { 410 } else { 336 };
    let w = (width as f64 * scale).round() as i32;
    let h = view.outer_size().map_or(120, |size| size.height as i32);
    unsafe {
        let mut info = MONITORINFO::default();
        info.cbSize = size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(MonitorFromPoint(p, MONITOR_DEFAULTTONEAREST), &mut info) == 0 {
            return;
        }
        let (x, y) = position(p, info.rcWork, w, h);
        SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            x,
            y,
            w,
            h,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
        let limit = ((info.rcWork.bottom - info.rcWork.top) as f64 / scale).floor();
        let _ = view.eval(format!("window.renderPrice?.({data}, {limit})"));
    }
}

// Show and hide through the same Win32 path. Tao's cached visibility starts
// hidden and does not track the non-activating SWP_SHOWWINDOW above.
pub(super) fn hide(hwnd: HWND) -> Result<(), String> {
    let flags = SWP_HIDEWINDOW | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER;
    if unsafe { SetWindowPos(hwnd, null_mut(), 0, 0, 0, 0, flags) } == 0 {
        return Err("浮窗关闭失败".into());
    }
    Ok(())
}

fn hovering(view: &tauri::WebviewWindow) -> bool {
    let Ok(hwnd) = view.hwnd() else { return false };
    let mut rect = RECT::default();
    let mut cursor = POINT::default();
    unsafe {
        IsWindowVisible(hwnd.0) != 0
            && GetCursorPos(&mut cursor) != 0
            && GetWindowRect(hwnd.0, &mut rect) != 0
            && cursor.x >= rect.left
            && cursor.x < rect.right
            && cursor.y >= rect.top
            && cursor.y < rect.bottom
    }
}

pub(super) fn run(app: tauri::AppHandle, mut view: tauri::WebviewWindow, rx: Receiver<Action>) {
    let initialized = unsafe { RoInitialize(RO_INIT_MULTITHREADED).is_ok() };
    let mut cfg = Settings {
        enabled: false,
        key: 8,
        seconds: 5,
        ocr: false,
    };
    let mut ocr = None;
    let mut foreground = null_mut();
    let mut registered = false;
    let mut request = 0u64;
    let mut origin = POINT::default();
    let mut expires = None;
    let mut serial = 0u64;
    let mut pressed = false;
    let mut game = null_mut();
    let mut overlay_hwnd = view.hwnd().map(|h| h.0).unwrap_or(null_mut());
    loop {
        let timeout = if registered || expires.is_some() {
            12
        } else if cfg.enabled {
            100
        } else {
            60_000
        };
        let action = match rx.recv_timeout(Duration::from_millis(timeout)) {
            Ok(a) => Some(a),
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => None,
        };
        let current = unsafe { GetForegroundWindow() };
        let down = [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON]
            .iter()
            .any(|k| unsafe { GetAsyncKeyState(*k as i32) < 0 });
        if down && !pressed && expires.is_some() && !hovering(&view) {
            expires = None;
            request += 1;
            let _ = hide(overlay_hwnd);
        }
        pressed = down;
        // Let the user inspect individual offers without racing the dismissal timer.
        let editing = current == overlay_hwnd && !current.is_null();
        if expires.is_some_and(|end| Instant::now() > end) && (editing || hovering(&view)) {
            expires = Some(Instant::now() + Duration::from_secs(2));
        }
        if current != foreground || expires.is_some_and(|end| Instant::now() > end) {
            if !editing && expires.take().is_some() {
                let _ = hide(overlay_hwnd);
            }
            if current != foreground {
                if registered {
                    release();
                    registered = false;
                }
                request += 1;
                foreground = current;
                if cfg.enabled && is_game(current) {
                    game = current;
                    match bind(&cfg) {
                        Ok(()) => registered = true,
                        Err(e) => {
                            let _ = app.emit_to("main", "price-conflict", e);
                        }
                    }
                }
            }
        }
        match action {
            Some(Action::Dismiss(label)) => {
                if label == view.label() {
                    request += 1;
                    expires = None;
                    if editing && is_game(game) {
                        unsafe {
                            SetForegroundWindow(game);
                        }
                    }
                    let _ = hide(overlay_hwnd);
                } else if let Some(old) = app.get_webview_window(&label) {
                    if old.hwnd().is_ok_and(|h| h.0 == current) && is_game(game) {
                        unsafe {
                            SetForegroundWindow(game);
                        }
                    }
                    let _ = old.destroy();
                }
            }
            Some(Action::Pin(label, reply)) => {
                if label != view.label() || expires.is_none() {
                    let _ = reply.send(Err("Overlay expired".into()));
                    continue;
                }
                serial += 1;
                let result =
                    super::window_for_tip(&app, &format!("price-tip-{serial}")).map(|next| {
                        expires = None;
                        request += 1;
                        if unsafe { GetForegroundWindow() } == overlay_hwnd && is_game(game) {
                            unsafe {
                                SetForegroundWindow(game);
                            }
                        }
                        view = next;
                        overlay_hwnd = view.hwnd().map(|h| h.0).unwrap_or(null_mut());
                    });
                let _ = reply.send(result);
            }
            Some(Action::Configure(next, reply)) => {
                if registered {
                    release();
                    registered = false;
                }
                let _ = hide(overlay_hwnd);
                expires = None;
                request += 1;
                foreground = null_mut();
                cfg = next;
                ocr = if initialized && cfg.enabled && cfg.ocr {
                    engine()
                } else {
                    None
                };
                cfg.ocr = ocr.is_some();
                // Check for a conflict now. Keep keys registered only while the game has focus.
                let result = if cfg.enabled {
                    bind(&cfg).map(|_| release())
                } else {
                    Ok(())
                };
                if result.is_err() {
                    cfg.enabled = false;
                }
                let _ = reply.send(result.map(|_| cfg.ocr));
                continue;
            }
            Some(Action::Test(tip, seconds)) => {
                let mut cursor = POINT::default();
                unsafe {
                    GetCursorPos(&mut cursor);
                }
                present(&view, cursor, &tip);
                expires = Some(Instant::now() + Duration::from_secs(seconds));
            }
            Some(Action::Present(id, tip)) if id == request && registered => {
                present(&view, origin, &tip);
                // A late "loading" IPC message must never replace a finished quote.
                if !tip.loading {
                    request += 1;
                }
                expires = Some(
                    Instant::now()
                        + Duration::from_secs(if tip.loading { 12 } else { cfg.seconds }),
                );
            }
            _ => {}
        }
        let mut msg = MSG::default();
        while unsafe { PeekMessageW(&mut msg, null_mut(), WM_HOTKEY, WM_HOTKEY, PM_REMOVE) } != 0 {
            if !registered || unsafe { GetForegroundWindow() } != foreground || !is_game(foreground)
            {
                continue;
            }
            if msg.wParam != COPY as usize || (msg.lParam as u32 >> 16) != 0x70 + cfg.key - 1 {
                continue;
            }
            request += 1;
            if expires.take().is_some() {
                let _ = hide(overlay_hwnd);
            }
            if unsafe { GetCursorPos(&mut origin) } == 0 {
                continue;
            }
            let payload = capture(foreground, origin, ocr.as_ref());
            if unsafe { GetForegroundWindow() } != foreground {
                continue;
            }
            let mut payload = payload.unwrap_or_else(|error| json!({"error":error}));
            payload["id"] = json!(request);
            let _ = app.emit_to("main", "price-capture", payload);
        }
    }
    release();
    drop(ocr);
    if initialized {
        unsafe {
            RoUninitialize();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refuses_old_or_racing_clipboard() {
        assert!(!fresh(7, 7, 7, false));
        assert!(!fresh(7, 8, 9, false));
        assert!(!fresh(7, 8, 8, true));
        assert!(!fresh(0, 8, 8, false));
        assert!(fresh(7, 8, 8, false));
    }
    #[test]
    fn item_only_and_placement() {
        assert!(!item_header("arbitrary clipboard text"));
        assert!(item_header(
            "物品种类: 鞋子\r\n稀有度：稀有\r\n物品\r\n--------"
        ));
        assert!(item_header("Rarity: Currency\nDivine Orb\n--------"));
        let (x, y) = position(
            POINT { x: -6, y: 1070 },
            RECT {
                left: -1920,
                top: 0,
                right: 0,
                bottom: 1080,
            },
            420,
            185,
        );
        assert!(x + 420 < -6 && y + 185 < 1070);
    }
    #[test]
    fn quote_stays_inside_work_area_at_each_corner() {
        let work = RECT {
            left: 80,
            top: 0,
            right: 1920,
            bottom: 1032,
        };
        for (w, h) in [(336, 120), (504, 180), (410, 478), (820, 956)] {
            assert_eq!(fit(-80, -10, work, w, h), (work.left, work.top));
            assert_eq!(
                fit(2100, 1234, work, w, h),
                (work.right - w, work.bottom - h)
            );
            for px in [work.left, work.right - 1] {
                for py in [work.top, work.bottom - 1] {
                    let (x, y) = position(POINT { x: px, y: py }, work, w, h);
                    assert!(x >= work.left && x + w <= work.right);
                    assert!(y >= work.top && y + h <= work.bottom);
                    assert!(px < x || px > x + w);
                    assert!(py < y || py > y + h);
                }
            }
        }
    }
    #[test]
    fn ocr_probe_without_capture() {
        unsafe {
            RoInitialize(RO_INIT_MULTITHREADED).unwrap();
        }
        if let Some(reader) = engine() {
            assert!(recognize(&reader, &vec![255; 480 * 180 * 4], 480, 180)
                .unwrap()
                .is_empty());
            println!("Windows Chinese OCR available");
        } else {
            println!("Chinese OCR unavailable, copy mode only");
        }
        unsafe {
            RoUninitialize();
        }
    }
    #[test]
    #[ignore = "requires Windows Chinese OCR and Microsoft YaHei"]
    fn reads_a_synthetic_ground_label_offscreen() {
        let mut pixels = vec![0u8; 480 * 180 * 4];
        unsafe {
            RoInitialize(RO_INIT_MULTITHREADED).unwrap();
            let dc = CreateCompatibleDC(null_mut());
            let bmp = CreateBitmap(480, 180, 1, 32, pixels.as_ptr().cast());
            let font = CreateFontW(
                -30,
                0,
                0,
                0,
                500,
                0,
                0,
                0,
                1,
                0,
                0,
                4,
                0,
                windows_sys::core::w!("Microsoft YaHei"),
            );
            let old_bmp = SelectObject(dc, bmp);
            let old_font = SelectObject(dc, font);
            SetBkColor(dc, 0);
            SetTextColor(dc, 0x00ffffff);
            let message = windows_sys::core::w!("神圣石");
            TextOutW(dc, 195, 70, message, 3);
            SelectObject(dc, old_font);
            SelectObject(dc, old_bmp);
            let mut info = BITMAPINFO::default();
            info.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = 480;
            info.bmiHeader.biHeight = -180;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            GetDIBits(
                dc,
                bmp,
                0,
                180,
                pixels.as_mut_ptr().cast(),
                &mut info,
                DIB_RGB_COLORS,
            );
            DeleteObject(font);
            DeleteObject(bmp);
            DeleteDC(dc);
        }
        let lines = read_label(&engine().unwrap(), &mut pixels, 480, 180).unwrap();
        unsafe {
            RoUninitialize();
        }
        assert!(
            lines.iter().any(|s| s.replace(' ', "") == "神圣石"),
            "{lines:?}"
        );
    }
}

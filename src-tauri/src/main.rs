// Hides the console window in Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig};
use std::{path::PathBuf, sync::Mutex, time::Duration};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
    window::{Color, Effect, EffectsBuilder, ProgressBarState, ProgressBarStatus},
    AppHandle, Manager, State, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as _};
use tauri_plugin_window_state::StateFlags;

// Liquid Glass theme, injected on every load of music.youtube.com.
const THEME_CSS: &str = include_str!("../inject/theme.css");
const THEME_JS: &str = include_str!("../inject/theme.js");
// Synced lyrics (LRCLIB) in the "Lyrics" tab; independent of the theme.
const LYRICS_JS: &str = include_str!("../inject/lyrics.js");
// Windows toast ID. New because Windows had cached the old ID under the raw name "app.ytmusic.desktop".
const TOAST_AUMID: &str = "Jaumnx.YouTubeMusic";
// Argument passed by "Start with Windows": opens straight into the tray.
const MINIMIZED_ARG: &str = "--minimized";

// ---------- tray menu options (saved in settings.json, in the app config folder) ----------
#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
struct Settings {
    notify: bool,        // Windows toast when the track changes (only while the window is not focused)
    progress: bool,      // playback progress on the taskbar icon
    close_to_tray: bool, // the X button hides the window and the music keeps playing
    real_glass: bool,    // "Real Glass": transparent window (Windows acrylic), frameless, macOS-style buttons
    glass_bg: String,    // Real Glass background: "acrylic" (Windows blur), "dim" (sharp with a dark veil), "clear" (sharp)
}
impl Default for Settings {
    fn default() -> Self {
        Self { notify: true, progress: true, close_to_tray: true, real_glass: false, glass_bg: "acrylic".into() }
    }
}
fn settings_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}
fn load_settings(app: &AppHandle) -> Settings {
    settings_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}
fn save_settings(app: &AppHandle, s: &Settings) {
    if let Some(p) = settings_path(app) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(p, serde_json::to_string_pretty(s).unwrap_or_default());
    }
}

// ---------- track state, sent by the page (theme.js, "ytm_state" command) ----------
#[derive(Deserialize, Clone, Default)]
#[serde(default)]
struct NowPlaying {
    title: String,
    artist: String,
    album: String,
    art: String,
    playing: bool,
    pos: f64,
    dur: f64,
}

// The Windows media objects (SMTC) are "agile": they can be used from any thread.
struct Smtc(MediaControls);
unsafe impl Send for Smtc {}

struct AppState {
    settings: Mutex<Settings>,
    np: Mutex<NowPlaying>,
    smtc: Mutex<Option<Smtc>>,
    notified: Mutex<String>, // last track announced (YouTube fills in the artist after the title: 1 toast per track)
    art: Mutex<(String, Option<PathBuf>)>, // track cover (source URL, square PNG saved by the page) for the toast
    // tray icon, "now playing" item and play/pause item (the text changes with the track)
    tray: Mutex<Option<(TrayIcon, MenuItem<Wry>, MenuItem<Wry>)>>,
    // tray "Real Glass" item (checked together with the page-menu option)
    tray_glass: Mutex<Option<CheckMenuItem<Wry>>>,
    // items of the "Real Glass background" submenu (one checked at a time)
    tray_bg: Mutex<Option<Vec<(&'static str, CheckMenuItem<Wry>)>>>,
    // the window is being recreated (Real Glass on/off): when it is destroyed, the new one is created
    rebuilding: Mutex<bool>,
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn show_window(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn toggle_window(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        if w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false) {
            let _ = w.hide();
        } else {
            show_window(app);
        }
    }
}

// Sends a command to the page's player (window.__ytmCtl, defined in theme.js).
fn player(app: &AppHandle, cmd: &str, arg: f64) {
    if let Some(w) = main_window(app) {
        let _ = w.eval(format!("window.__ytmCtl && window.__ytmCtl({cmd:?}, {arg})"));
    }
}

fn set_progress(app: &AppHandle, np: &NowPlaying, enabled: bool) {
    let Some(w) = main_window(app) else { return };
    let state = if enabled && np.dur > 0.0 && !np.title.is_empty() {
        ProgressBarState {
            status: Some(if np.playing { ProgressBarStatus::Normal } else { ProgressBarStatus::Paused }),
            progress: Some(((np.pos / np.dur) * 100.0).clamp(0.0, 100.0) as u64),
        }
    } else {
        ProgressBarState { status: Some(ProgressBarStatus::None), progress: None }
    };
    let _ = w.set_progress_bar(state);
}

fn clip(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        s.chars().take(max - 1).collect::<String>() + "…"
    }
}

#[tauri::command]
fn ytm_state(app: AppHandle, state: State<AppState>, s: NowPlaying) {
    let prev = std::mem::replace(&mut *state.np.lock().unwrap(), s.clone());
    let track_changed = s.title != prev.title || s.artist != prev.artist;
    let settings = state.settings.lock().unwrap().clone();

    // Windows media controls: media keys, volume panel, lock screen
    if let Some(Smtc(mc)) = state.smtc.lock().unwrap().as_mut() {
        if track_changed || s.art != prev.art || (s.dur - prev.dur).abs() > 1.0 {
            let _ = mc.set_metadata(MediaMetadata {
                title: Some(&s.title),
                artist: Some(&s.artist),
                album: Some(&s.album),
                cover_url: (!s.art.is_empty()).then_some(s.art.as_str()),
                duration: (s.dur > 0.0).then(|| Duration::from_secs_f64(s.dur)),
            });
        }
        let progress = Some(MediaPosition(Duration::from_secs_f64(s.pos.max(0.0))));
        let _ = mc.set_playback(if s.title.is_empty() {
            MediaPlayback::Stopped
        } else if s.playing {
            MediaPlayback::Playing { progress }
        } else {
            MediaPlayback::Paused { progress }
        });
    }

    // tray: icon tooltip and menu items
    if track_changed || s.playing != prev.playing {
        if let Some((tray, now, pp)) = state.tray.lock().unwrap().as_ref() {
            let line = match (s.title.is_empty(), s.artist.is_empty()) {
                (true, _) => String::new(),
                (false, true) => s.title.clone(),
                (false, false) => format!("{} — {}", s.title, s.artist),
            };
            let _ = tray.set_tooltip(Some(if line.is_empty() { "YouTube Music".into() } else { clip(&line, 120) }));
            let _ = now.set_text(if line.is_empty() { "Nada tocando".into() } else { clip(&line, 60) });
            let _ = pp.set_text(if s.playing { "Pausar" } else { "Tocar" });
        }
    }

    set_progress(&app, &s, settings.progress);

    // new-track toast, only when the window is not in front
    let new_title = s.playing && !s.title.is_empty() && *state.notified.lock().unwrap() != s.title;
    if new_title {
        *state.notified.lock().unwrap() = s.title.clone();
    }
    if settings.notify && new_title {
        let front = main_window(&app)
            .map_or(false, |w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false));
        if !front {
            show_track_toast(&app, s.clone());
        }
    }
}

// Manual window dragging in Real Glass. start_dragging enters the Windows move loop, and in it the WebView2
// of the transparent window rendered wrongly: the sidebar, the top bar and the player vanished and the content appeared
// shifted until the mouse was released (and the page never received the mouseup). Here the page reports every movement and the app
// reads the real cursor position (in physical pixels, no DPI issues) and repositions the window.
struct Drag {
    cursor: (f64, f64), // cursor at the start (or since the last restore)
    win: (i32, i32),    // window corner at the same moment
}
static DRAG: Mutex<Option<Drag>> = Mutex::new(None);

fn drag_start(app: &AppHandle, w: &WebviewWindow) {
    let (Ok(c), Ok(p)) = (app.cursor_position(), w.outer_position()) else { return };
    *DRAG.lock().unwrap() = Some(Drag { cursor: (c.x, c.y), win: (p.x, p.y) });
}

fn drag_move(app: &AppHandle, w: &WebviewWindow) {
    let Ok(c) = app.cursor_position() else { return };
    let mut g = DRAG.lock().unwrap();
    let Some(d) = g.as_mut() else { return };
    let (dx, dy) = (c.x - d.cursor.0, c.y - d.cursor.1);
    if w.is_maximized().unwrap_or(false) {
        // maximized: only restores after a real movement, and the window returns under the cursor
        // at the same horizontal proportion (like Windows dragging does)
        if dx.abs() < 6.0 && dy.abs() < 6.0 { return; }
        let max_w = w.outer_size().map(|s| s.width as f64).unwrap_or(1.0).max(1.0);
        let rx = ((d.cursor.0 - d.win.0 as f64) / max_w).clamp(0.0, 1.0);
        let off_y = d.cursor.1 - d.win.1 as f64;
        let _ = w.unmaximize();
        let new_w = w.outer_size().map(|s| s.width as f64).unwrap_or(max_w);
        let pos = ((c.x - rx * new_w).round() as i32, (c.y - off_y).round() as i32);
        let _ = w.set_position(tauri::PhysicalPosition::new(pos.0, pos.1));
        *d = Drag { cursor: (c.x, c.y), win: pos };
        return;
    }
    let _ = w.set_position(tauri::PhysicalPosition::new(d.win.0 + dx.round() as i32, d.win.1 + dy.round() as i32));
}

fn drag_end(app: &AppHandle, w: &WebviewWindow) {
    if DRAG.lock().unwrap().take().is_none() { return; }
    // dropping against the top of the screen maximizes (Windows "Aero Snap", which custom dragging lacks)
    let (Ok(c), Ok(Some(m))) = (app.cursor_position(), w.current_monitor()) else { return };
    if c.y <= m.position().y as f64 + 2.0 && !w.is_maximized().unwrap_or(false) {
        let _ = w.maximize();
    }
}

// Window buttons in Real Glass mode (no Windows title bar): drag, minimize, maximize, close.
#[tauri::command]
fn ytm_win(app: AppHandle, a: String) {
    let Some(w) = main_window(&app) else { return };
    let _ = match a.as_str() {
        "drag_start" => { drag_start(&app, &w); Ok(()) }
        "drag_move" => { drag_move(&app, &w); Ok(()) }
        "drag_end" => { drag_end(&app, &w); Ok(()) }
        // old (Windows move loop); kept only for compatibility
        "drag" => w.start_dragging(),
        "min" => w.minimize(),
        "max" => {
            if w.is_maximized().unwrap_or(false) { w.unmaximize() } else { w.maximize() }
        }
        // goes through CloseRequested: with "closing keeps playing" it only hides
        "close" => w.close(),
        _ => Ok(()),
    };
}

// Toggles Real Glass. Transparency and frame can only be chosen when the window is created on Windows,
// so the window is recreated (the page reloads; login and position are kept).
#[tauri::command]
fn ytm_real_glass(app: AppHandle, on: bool) {
    set_real_glass(&app, on);
}

fn set_real_glass(app: &AppHandle, on: bool) {
    let st = app.state::<AppState>();
    {
        let mut s = st.settings.lock().unwrap();
        if s.real_glass == on { return; }
        s.real_glass = on;
        save_settings(app, &s);
    }
    if let Some(c) = st.tray_glass.lock().unwrap().as_ref() {
        let _ = c.set_checked(on);
    }
    if let Some(w) = main_window(app) {
        *st.rebuilding.lock().unwrap() = true;
        // the destruction arrives in a later event; the new window is created in WindowEvent::Destroyed
        let _ = w.destroy();
    }
}

// Track cover for the toast: the page crops the cover into a square PNG (the Windows toast does not accept web images
// in an unpackaged app) and sends the bytes once per track.
#[tauri::command]
fn ytm_art(app: AppHandle, state: State<AppState>, url: String, data: Vec<u8>) {
    if data.is_empty() || data.len() > 2_000_000 {
        return;
    }
    let Ok(dir) = app.path().app_cache_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    // alternates between two files: the previous toast may still be reading the other
    let mut a = state.art.lock().unwrap();
    let name = if a.1.as_ref().map_or(false, |p| p.ends_with("toast-art-0.png")) { "toast-art-1.png" } else { "toast-art-0.png" };
    let path = dir.join(name);
    if std::fs::write(&path, &data).is_ok() {
        *a = (url, Some(path));
    }
}

// New-track toast: app name (YouTube Music) on top, cover on the left, title and artist.
// The cover arrives from the page right after the track change: waits up to ~1.5 s for it; with no cover, it notifies anyway.
fn show_track_toast(app: &AppHandle, s: NowPlaying) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut art = None;
        for _ in 0..15 {
            {
                let a = app.state::<AppState>().art.lock().unwrap().clone();
                if !s.art.is_empty() && a.0 == s.art {
                    art = a.1;
                    break;
                }
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let h = app.clone();
        let mut toast = tauri_winrt_notification::Toast::new(TOAST_AUMID)
            .title(&s.title)
            .text1(&s.artist)
            .on_activated(move |_| {
                show_window(&h);
                Ok(())
            });
        if !s.album.is_empty() && s.album != s.title {
            toast = toast.text2(&s.album);
        }
        if let Some(p) = art.as_deref() {
            toast = toast.icon(p, tauri_winrt_notification::IconCrop::Square, &s.album);
        }
        let _ = toast.show();
    });
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let st = app.state::<AppState>();
    let s = st.settings.lock().unwrap().clone();
    let autostart = app.autolaunch().is_enabled().unwrap_or(false);

    let now = MenuItem::with_id(app, "now", "Nada tocando", false, None::<&str>)?;
    let pp = MenuItem::with_id(app, "pp", "Tocar", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Próxima", true, None::<&str>)?;
    let prev = MenuItem::with_id(app, "prev", "Anterior", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "show", "Mostrar / ocultar janela", true, None::<&str>)?;
    let notify = CheckMenuItem::with_id(app, "notify", "Avisar quando mudar a faixa", true, s.notify, None::<&str>)?;
    let progress = CheckMenuItem::with_id(app, "progress", "Progresso na barra de tarefas", true, s.progress, None::<&str>)?;
    let tray_close = CheckMenuItem::with_id(app, "close_to_tray", "Fechar continua tocando (bandeja)", true, s.close_to_tray, None::<&str>)?;
    let auto = CheckMenuItem::with_id(app, "autostart", "Iniciar com o Windows", true, autostart, None::<&str>)?;
    let glass = CheckMenuItem::with_id(app, "real_glass", "Real Glass (janela transparente)", true, s.real_glass, None::<&str>)?;
    // Real Glass background: one checked at a time (set_glass_bg fixes the marks)
    let bg_now = glass_bg_mode(&s.glass_bg);
    let bg_items: Vec<(&'static str, CheckMenuItem<Wry>)> = [
        ("acrylic", "Acrílico (desfocado)"),
        ("dim", "Transparente com véu escuro"),
        ("clear", "Totalmente transparente"),
    ]
    .into_iter()
    .map(|(id, label)| CheckMenuItem::with_id(app, format!("bg_{id}"), label, true, bg_now == id, None::<&str>).map(|c| (id, c)))
    .collect::<tauri::Result<_>>()?;
    let bg_refs: Vec<&dyn tauri::menu::IsMenuItem<Wry>> = bg_items.iter().map(|(_, c)| c as &dyn tauri::menu::IsMenuItem<Wry>).collect();
    let bg_menu = tauri::menu::Submenu::with_items(app, "Fundo do Real Glass", true, &bg_refs)?;
    *st.tray_bg.lock().unwrap() = Some(bg_items);
    let quit = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
    let (s1, s2, s3, s4) = (
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::separator(app)?,
    );
    let menu = Menu::with_items(
        app,
        &[&now, &s1, &pp, &next, &prev, &s2, &show, &s3, &notify, &progress, &tray_close, &auto, &glass, &bg_menu, &s4, &quit],
    )?;

    let (c_notify, c_progress, c_close, c_auto) = (notify.clone(), progress.clone(), tray_close.clone(), auto.clone());
    let c_glass = glass.clone();
    *st.tray_glass.lock().unwrap() = Some(glass);
    let tray = TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("sem icone"))
        .tooltip("YouTube Music")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                toggle_window(tray.app_handle());
            }
        })
        .on_menu_event(move |app, e| match e.id.as_ref() {
            "show" => toggle_window(app),
            "pp" => player(app, "toggle", 0.0),
            "next" => player(app, "next", 0.0),
            "prev" => player(app, "prev", 0.0),
            "quit" => app.exit(0),
            id if id.starts_with("bg_") => set_glass_bg(app, &id[3..]),
            "real_glass" => {
                let on = c_glass.is_checked().unwrap_or(false);
                set_real_glass(app, on);
                show_window(app);
            }
            "autostart" => {
                let al = app.autolaunch();
                let _ = if c_auto.is_checked().unwrap_or(false) { al.enable() } else { al.disable() };
                let _ = c_auto.set_checked(al.is_enabled().unwrap_or(false));
            }
            id @ ("notify" | "progress" | "close_to_tray") => {
                let st = app.state::<AppState>();
                let mut s = st.settings.lock().unwrap();
                s.notify = c_notify.is_checked().unwrap_or(s.notify);
                s.progress = c_progress.is_checked().unwrap_or(s.progress);
                s.close_to_tray = c_close.is_checked().unwrap_or(s.close_to_tray);
                save_settings(app, &s);
                if id == "progress" {
                    set_progress(app, &st.np.lock().unwrap(), s.progress);
                }
            }
            _ => {}
        })
        .build(app)?;

    *st.tray.lock().unwrap() = Some((tray, now, pp));
    Ok(())
}

// Windows media controls (SMTC): keyboard/headset media keys, volume panel, lock screen.
// Unlike a global shortcut, it does not steal other players' keys: Windows routes them to the active session.
fn build_smtc(app: &AppHandle, w: &WebviewWindow) {
    let Ok(hwnd) = w.hwnd() else { return };
    let cfg = PlatformConfig { display_name: "YouTube Music", dbus_name: "ytmusic_desktop", hwnd: Some(hwnd.0 as *mut _) };
    let Ok(mut mc) = MediaControls::new(cfg) else { return };
    let h = app.clone();
    let ok = mc.attach(move |e| match e {
        MediaControlEvent::Play => player(&h, "play", 0.0),
        MediaControlEvent::Pause | MediaControlEvent::Stop => player(&h, "pause", 0.0),
        MediaControlEvent::Toggle => player(&h, "toggle", 0.0),
        MediaControlEvent::Next => player(&h, "next", 0.0),
        MediaControlEvent::Previous => player(&h, "prev", 0.0),
        MediaControlEvent::SetPosition(MediaPosition(d)) => player(&h, "seek", d.as_secs_f64()),
        MediaControlEvent::Raise => show_window(&h),
        _ => {}
    });
    if ok.is_ok() {
        *app.state::<AppState>().smtc.lock().unwrap() = Some(Smtc(mc));
    }
}

// Windows only shows toasts from a "registered" app. The installer creates the shortcut with the ID; the loose .exe
// (out folder) has no shortcut, so the app itself registers the ID (name + icon) under its key in HKCU.
fn register_toast_id(app: &AppHandle) {
    let Ok(dir) = app.path().app_config_dir() else { return };
    let icon = dir.join("toast-icon-v2.png");
    if !icon.exists() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(&icon, include_bytes!("../icons/128x128.png"));
    }
    let key = format!(r"Software\Classes\AppUserModelId\{}", TOAST_AUMID);
    if let Ok((k, _)) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).create_subkey(key) {
        let _ = k.set_value("DisplayName", &"YouTube Music");
        let _ = k.set_value("IconUri", &icon.display().to_string());
    }
}

// Real Glass: on Windows 11 acrylic is the window's system backdrop, and Windows removes it when the window
// loses focus (WM_NCACTIVATE with FALSE). The window has no title bar, so always answering "active"
// only keeps the glass on; keyboard focus remains normal.
fn keep_backdrop_active(w: &WebviewWindow) {
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    const WM_NCACTIVATE: u32 = 0x0086;
    unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM, _id: usize, _data: usize) -> LRESULT {
        if msg == WM_NCACTIVATE {
            return DefSubclassProc(hwnd, msg, 1, lp);
        }
        DefSubclassProc(hwnd, msg, wp, lp)
    }
    if let Ok(hwnd) = w.hwnd() {
        unsafe {
            SetWindowSubclass(hwnd.0 as _, Some(proc), 0x5947_4C53, 0);
        }
    }
}

// Real Glass background. Windows 11 acrylic does not allow adjusting blur or color (the EffectsBuilder color is
// ignored); the only choice is turning it on or off. Without it, the desktop shows sharp behind the page, and
// "dim" puts a dark veil in the CSS (data-ytlg-bg on <html>) so the text stays readable.
// (Windows' "Blur" effect was tested and is unsuitable: in this window it turns the background black.)
fn glass_bg_mode(m: &str) -> &'static str {
    match m { "dim" => "dim", "clear" => "clear", _ => "acrylic" }
}
fn apply_glass_bg(w: &WebviewWindow, mode: &str) {
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_SYSTEMBACKDROP_TYPE};
    const DWMSBT_NONE: i32 = 1;
    const DWMSBT_TRANSIENTWINDOW: i32 = 3; // the acrylic
    let mode = glass_bg_mode(mode);
    let v: i32 = if mode == "acrylic" { DWMSBT_TRANSIENTWINDOW } else { DWMSBT_NONE };
    if let Ok(hwnd) = w.hwnd() {
        unsafe {
            DwmSetWindowAttribute(hwnd.0 as _, DWMWA_SYSTEMBACKDROP_TYPE as u32, &v as *const i32 as *const _, 4);
        }
    }
    let _ = w.eval(&format!("window.__YTLG_BG = '{mode}'; document.documentElement.dataset.ytlgBg = '{mode}';"));
}
fn set_glass_bg(app: &AppHandle, mode: &str) {
    let mode = glass_bg_mode(mode);
    let st = app.state::<AppState>();
    let real = {
        let mut s = st.settings.lock().unwrap();
        s.glass_bg = mode.into();
        save_settings(app, &s);
        s.real_glass
    };
    if let Some(items) = st.tray_bg.lock().unwrap().as_ref() {
        for (id, item) in items {
            let _ = item.set_checked(*id == mode);
        }
    }
    if real {
        if let Some(w) = main_window(app) { apply_glass_bg(&w, mode); }
    }
}

// Creates the main window. With Real Glass: transparent, Windows acrylic behind, no system bar
// (the page draws the buttons and the drag area) and Windows 11 rounded corners (shadow).
fn build_window(app: &AppHandle, hidden: bool) -> tauri::Result<WebviewWindow> {
    let real = app.state::<AppState>().settings.lock().unwrap().real_glass;
    let css = serde_json::to_string(THEME_CSS).expect("css invalido");
    let bg = glass_bg_mode(&app.state::<AppState>().settings.lock().unwrap().glass_bg);
    let script = format!("window.__YTLG_CSS = {css};\nwindow.__YTLG_REAL = {real};\nwindow.__YTLG_BG = '{bg}';\n{THEME_JS}\n{LYRICS_JS}");

    // Fixed browser profile folder (cookies = saved login). It is the same one the app already
    // used, now explicit: the login is not lost if the app's internal name changes.
    let data_dir = browser_data_dir(app);

    // Initial size 1280x800, but never larger than the primary screen (1080p at 150% scaling has only ~1280x720 usable).
    let (mut win_w, mut win_h) = (1280.0_f64, 800.0_f64);
    if let Ok(Some(m)) = app.primary_monitor() {
        let s = m.scale_factor();
        win_w = win_w.min(m.size().width as f64 / s - 40.0);
        win_h = win_h.min(m.size().height as f64 / s - 100.0);
    }
    let (win_w, win_h) = (win_w.max(900.0), win_h.max(640.0));

    let mut b = WebviewWindowBuilder::new(
        app,
        "main",
        WebviewUrl::External("https://music.youtube.com".parse().unwrap()),
    )
    .title("YouTube Music")
    .inner_size(win_w, win_h)
    .min_inner_size(900.0, 640.0)
    .visible(!hidden)
    .theme(Some(Theme::Dark))
    .data_directory(data_dir)
    // Tauri default + HardwareMediaKeyHandling: media keys stay only with the Windows
    // controls below, without a second media session from WebView2 itself
    .additional_browser_args(BROWSER_ARGS)
    .initialization_script(&script);
    b = if real {
        b.decorations(false)
            .transparent(true)
            .shadow(true)
            .background_color(Color(0, 0, 0, 0))
            .effects(EffectsBuilder::new().effect(Effect::Acrylic).color(Color(18, 18, 40, 18)).build())
    } else {
        b.background_color(Color(7, 7, 11, 255))
    };
    let window = b.build()?;
    if real {
        keep_backdrop_active(&window);
        let bg = app.state::<AppState>().settings.lock().unwrap().glass_bg.clone();
        if glass_bg_mode(&bg) != "acrylic" { apply_glass_bg(&window, &bg); }
    }

    // the X hides the window (if the option is on); "Quit" stays in the tray menu.
    // Destroyed: if Real Glass closed the window, creates the new one with the chosen mode.
    let h = app.clone();
    window.on_window_event(move |e| match e {
        WindowEvent::CloseRequested { api, .. } => {
            if h.state::<AppState>().settings.lock().unwrap().close_to_tray {
                api.prevent_close();
                if let Some(w) = main_window(&h) {
                    let _ = w.hide();
                }
            }
        }
        WindowEvent::Destroyed => {
            let st = h.state::<AppState>();
            if std::mem::take(&mut *st.rebuilding.lock().unwrap()) {
                *st.smtc.lock().unwrap() = None; // the media controls were stuck to the old window
                let h2 = h.clone();
                let _ = h.run_on_main_thread(move || {
                    if let Ok(w) = build_window(&h2, false) {
                        build_smtc(&h2, &w);
                        let _ = w.set_focus();
                    }
                });
            }
        }
        _ => {}
    });
    Ok(window)
}

// Browser profile folder and arguments: the splash window uses the same ones (WebView2 requires
// identical arguments to share the folder), so it comes up in the same browser process, at no extra cost.
const BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,HardwareMediaKeyHandling --autoplay-policy=no-user-gesture-required";
fn browser_data_dir(app: &AppHandle) -> PathBuf {
    std::env::var("LOCALAPPDATA")
        .map(|p| PathBuf::from(p).join("app.ytmusic.desktop"))
        .unwrap_or_else(|_| app.path().app_local_data_dir().expect("sem pasta de dados"))
}

// ---------- splash (video) ----------
// Only when really opening the app (not when starting hidden in the tray). The main window loads hidden
// behind; near the end of the video it appears under the splash, which fades out and closes.
fn build_splash(app: &AppHandle, main: &WebviewWindow) -> tauri::Result<()> {
    let splash = WebviewWindowBuilder::new(app, "splash", WebviewUrl::App("splash.html".into()))
        .title("YouTube Music")
        .decorations(false)
        .transparent(true)
        .background_color(Color(0, 0, 0, 0))
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .visible(false)
        .data_directory(browser_data_dir(app))
        .additional_browser_args(BROWSER_ARGS)
        .build()?;
    if main.is_maximized().unwrap_or(false) {
        let _ = splash.maximize();
    } else {
        if let Ok(p) = main.outer_position() { let _ = splash.set_position(p); }
        if let Ok(s) = main.outer_size() { let _ = splash.set_size(s); }
    }
    let _ = splash.show();
    let _ = splash.set_focus();
    // safety: if the video does not play/finish, the app appears anyway
    let h = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(16));
        let h2 = h.clone();
        let _ = h.run_on_main_thread(move || splash_step(&h2, "done"));
    });
    Ok(())
}

fn splash_step(app: &AppHandle, a: &str) {
    let Some(sp) = app.get_webview_window("splash") else { return };
    match a {
        // the main window appears underneath; the splash stays on top and fades
        // "always on top" for a moment: Windows does not always let an app take focus
        // (e.g. opened at startup), and without it the window appeared behind the others
        // The main window enters the window stack just BELOW the splash, never going over it.
        // (Before, it became "always on top" and covered the splash for a moment, until the splash was turned off
        // and on again from the top: that was the flicker near the end of the intro.) Staying right under the splash also
        // puts it in front of the other apps when Windows does not hand over focus (e.g. opened at startup).
        "reveal" => {
            if let Some(w) = main_window(app) {
                let _ = w.show();
                place_under(&w, &sp);
            }
        }
        _ => {
            if let Some(w) = main_window(app) { drop_topmost(&w); }
            show_window(app);
            let _ = sp.close();
        }
    }
}

// Puts `w` immediately below `over` in window order, without activating (activating would bring it to the top).
fn place_under(w: &WebviewWindow, over: &WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE};
    if let (Ok(a), Ok(b)) = (w.hwnd(), over.hwnd()) {
        unsafe { SetWindowPos(a.0 as _, b.0 as _, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE); }
    }
}
// When going under an "always on top" window, Windows makes it "always on top" too; here it goes back
// to normal, staying in front of ordinary windows. Directly via the API: tao thinks it never changed and would ignore it.
fn drop_topmost(w: &WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_NOTOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE};
    if let Ok(h) = w.hwnd() {
        unsafe { SetWindowPos(h.0 as _, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE); }
    }
}

#[tauri::command]
fn ytm_splash(app: AppHandle, a: String) {
    splash_step(&app, &a);
}

fn main() {
    tauri::Builder::default()
        // Single instance: opening the app again brings the existing window to the front
        // (before, it opened a second window and two players could play together). It must be the first plugin.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app)))
        // Remembers size, position and "maximized" between launches (login lives in another folder, unaffected).
        // "Visible" is left out: opening hidden (tray/Windows startup) must not become the default.
        // "Decorations" too: Real Glass decides that, not the last session.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&["splash"])
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE & !StateFlags::DECORATIONS)
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![MINIMIZED_ARG])))
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![ytm_state, ytm_win, ytm_real_glass, ytm_art, ytm_splash])
        .setup(|app| {
            let handle = app.handle().clone();
            app.manage(AppState {
                settings: Mutex::new(load_settings(&handle)),
                np: Mutex::new(NowPlaying::default()),
                smtc: Mutex::new(None),
                notified: Mutex::new(String::new()),
                art: Mutex::new((String::new(), None)),
                tray: Mutex::new(None),
                tray_glass: Mutex::new(None),
                tray_bg: Mutex::new(None),
                rebuilding: Mutex::new(false),
            });

            let start_hidden = std::env::args().any(|a| a == MINIMIZED_ARG);
            // with splash: the main window starts hidden and loads behind the video
            let window = build_window(&handle, true)?;
            if !start_hidden && build_splash(&handle, &window).is_err() {
                show_window(&handle);
            }

            build_tray(&handle)?;
            build_smtc(&handle, &window);
            register_toast_id(&handle);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o YouTube Music");
}

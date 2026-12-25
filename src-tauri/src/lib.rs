pub mod audio_engine;
pub mod dsp;
pub mod updater;
pub mod webview_opt;

use std::fs;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, RunEvent, State, WebviewWindowBuilder, WindowEvent, Wry,
};
use windows::core::{w, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, HWND};
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
    HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ,
};
use windows::Win32::System::Threading::{
    CreateEventW, OpenEventW, SetEvent, WaitForSingleObject, EVENT_MODIFY_STATE,
};
use windows::Win32::UI::Controls::Dialogs::{
    GetOpenFileNameW, GetSaveFileNameW, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_OVERWRITEPROMPT,
    OFN_PATHMUSTEXIST, OPENFILENAMEW,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT,
};
use windows::Win32::UI::WindowsAndMessaging::{PeekMessageW, MSG, PM_REMOVE, WM_HOTKEY};

use audio_engine::{
    current_render_signature, default_config_path, AudioRouterEngine, CalibrationResult,
    DevicesResponse, FastMetersEvent, MixerPatch, MixerState, SelectedIds, StatusPayload,
};

#[derive(Clone, Serialize)]
pub struct ToastEventPayload {
    pub text: String,
    pub tone: &'static str,
}

static ALLOW_EXIT: AtomicBool = AtomicBool::new(false);
static MAIN_MINIMIZED: AtomicBool = AtomicBool::new(false);
static MAIN_SPAWNING: AtomicBool = AtomicBool::new(false);
static UPDATE_BUSY: AtomicBool = AtomicBool::new(false);
static TRAY_LEFT_GEN: AtomicU64 = AtomicU64::new(0);
static TRAY_SUPPRESS_LEFT_UP: AtomicBool = AtomicBool::new(false);
static TRAY_STATUS_GEN: AtomicU64 = AtomicU64::new(0);

struct UpdateBusyGuard;

impl Drop for UpdateBusyGuard {
    fn drop(&mut self) {
        UPDATE_BUSY.store(false, Ordering::Release);
    }
}

pub struct TrayUiState {
    pub tray: TrayIcon<Wry>,
    pub presets: Vec<(String, CheckMenuItem<Wry>)>,
    pub mute_item: CheckMenuItem<Wry>,
    pub startup_item: CheckMenuItem<Wry>,
    pub auto_update_item: CheckMenuItem<Wry>,
    pub check_update_item: MenuItem<Wry>,
    pub last_sig: String,
}

pub struct AppState {
    pub engine: Arc<AudioRouterEngine>,
    pub emitter_stop: Arc<AtomicBool>,
    pub tray_ui: Mutex<Option<TrayUiState>>,
    pub latest_update: Mutex<Option<updater::UpdateInfo>>,
}

#[derive(Serialize)]
pub struct UpdateMixerResponse {
    pub ok: bool,
    pub mixer: MixerState,
}

#[derive(Serialize)]
pub struct OkStatusResponse {
    pub ok: bool,
    #[serde(flatten)]
    pub status: StatusPayload,
}

#[derive(Serialize)]
pub struct OkResponse {
    pub ok: bool,
}

#[derive(Serialize)]
pub struct ProfileIoResponse {
    pub ok: bool,
    pub cancelled: bool,
    pub path: Option<String>,
    pub status: Option<StatusPayload>,
}

fn preset_short_label(id: &str) -> &'static str {
    match id {
        "desk_triangle" => "Desk 4.2",
        "cinema_center" => "Cinema 4.2",
        "wide_room" => "Wide Room 4.2",
        "night_safe" => "Night Safe",
        "asym_desk" => "Offset 4.2",
        "pure_mirror" => "Pure Flat 4.2",
        _ => "Custom",
    }
}

fn sync_tray_ui(app: &tauri::AppHandle, force: bool) {
    let st = app.state::<AppState>();
    let (preset, vol, mute, delay_ms, running) = st.engine.tray_summary();
    let sig = format!("{preset}:{vol:.0}:{mute}:{delay_ms:.0}:{running}");
    let should_update = {
        let Ok(mut guard) = st.tray_ui.lock() else {
            return;
        };
        match guard.as_mut() {
            Some(ui) if force || ui.last_sig != sig => {
                ui.last_sig = sig;
                true
            }
            _ => false,
        }
    };
    if !should_update {
        return;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let st = handle.state::<AppState>();
        let Ok(guard) = st.tray_ui.lock() else {
            return;
        };
        let Some(ui) = guard.as_ref() else {
            return;
        };
        for (id, item) in &ui.presets {
            let _ = item.set_checked(id == &preset);
        }
        let _ = ui.mute_item.set_checked(mute);
        let state_txt = if !running {
            "Stopped".to_string()
        } else if mute {
            "MUTED".to_string()
        } else {
            format!("{:.0}%", vol)
        };
        let tip = format!(
            "PhaseMiX • {} • {} ({:.0} ms)",
            preset_short_label(&preset),
            state_txt,
            delay_ms
        );
        let _ = ui.tray.set_tooltip(Some(&tip));
    });
}

fn run_file_dialog(save: bool, default_name: &str) -> Option<PathBuf> {
    let filter: Vec<u16> = "PhaseMiX Profile (*.json)\0*.json\0All Files (*.*)\0*.*\0\0"
        .encode_utf16()
        .collect();
    let mut file_buf = vec![0_u16; 4096];
    for (i, ch) in default_name.encode_utf16().take(4000).enumerate() {
        file_buf[i] = ch;
    }
    let title = if save {
        w!("Export PhaseMiX Profile")
    } else {
        w!("Import PhaseMiX Profile")
    };
    let mut ofn: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    ofn.hwndOwner = HWND::default();
    ofn.lpstrFilter = PCWSTR(filter.as_ptr());
    ofn.lpstrFile = PWSTR(file_buf.as_mut_ptr());
    ofn.nMaxFile = file_buf.len() as u32;
    ofn.lpstrTitle = title;
    ofn.lpstrDefExt = w!("json");
    ofn.Flags = if save {
        OFN_PATHMUSTEXIST | OFN_OVERWRITEPROMPT | OFN_NOCHANGEDIR
    } else {
        OFN_PATHMUSTEXIST | OFN_FILEMUSTEXIST | OFN_NOCHANGEDIR
    };

    let ok = unsafe {
        if save {
            GetSaveFileNameW(&mut ofn).as_bool()
        } else {
            GetOpenFileNameW(&mut ofn).as_bool()
        }
    };
    if !ok {
        return None;
    }
    let end = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    Some(PathBuf::from(String::from_utf16_lossy(&file_buf[..end])))
}

#[tauri::command(rename_all = "snake_case")]
async fn get_devices(state: State<'_, AppState>) -> Result<DevicesResponse, String> {
    let eng = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || eng.refresh_devices())
        .await
        .map_err(|e| format!("{e}"))
}

#[tauri::command(rename_all = "snake_case")]
async fn set_devices(
    state: State<'_, AppState>,
    selected: SelectedIds,
) -> Result<StatusPayload, String> {
    let eng = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || eng.set_devices(selected))
        .await
        .map_err(|e| format!("{e}"))
}

#[tauri::command(rename_all = "snake_case")]
async fn get_state(state: State<'_, AppState>) -> Result<StatusPayload, String> {
    let eng = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || eng.status_payload())
        .await
        .map_err(|e| format!("{e}"))
}

#[tauri::command(rename_all = "snake_case")]
fn get_meters(state: State<'_, AppState>) -> FastMetersEvent {
    state.engine.fast_meters_event()
}

#[tauri::command(rename_all = "snake_case")]
fn update_mixer(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    patch: MixerPatch,
) -> UpdateMixerResponse {
    let mixer = state.engine.update_mixer(patch);
    sync_tray_ui(&app, false);
    UpdateMixerResponse { ok: true, mixer }
}

#[tauri::command(rename_all = "snake_case")]
async fn calibrate_sync_delay(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<CalibrationResult, String> {
    let eng = state.engine.clone();
    let res = tauri::async_runtime::spawn_blocking(move || eng.calibrate_sync_delay())
        .await
        .map_err(|e| format!("{e}"))?;
    if res.ok {
        let _ = app.emit("phasemix:mixer", res.status.mixer.clone());
        sync_tray_ui(&app, false);
    }
    Ok(res)
}

#[tauri::command(rename_all = "snake_case")]
async fn export_profile(state: State<'_, AppState>) -> Result<ProfileIoResponse, String> {
    let eng = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<ProfileIoResponse, String> {
        let Some(path) = run_file_dialog(true, "PhaseMiX-Profile.json") else {
            return Ok(ProfileIoResponse {
                ok: false,
                cancelled: true,
                path: None,
                status: None,
            });
        };
        let json = eng.export_profile_json()?;
        fs::write(&path, json).map_err(|e| format!("Failed to save profile: {e}"))?;
        Ok(ProfileIoResponse {
            ok: true,
            cancelled: false,
            path: Some(path.to_string_lossy().into_owned()),
            status: None,
        })
    })
    .await
    .map_err(|e| format!("{e}"))?
}

#[tauri::command(rename_all = "snake_case")]
async fn import_profile(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ProfileIoResponse, String> {
    let eng = state.engine.clone();
    let res = tauri::async_runtime::spawn_blocking(move || -> Result<ProfileIoResponse, String> {
        let Some(path) = run_file_dialog(false, "") else {
            return Ok(ProfileIoResponse {
                ok: false,
                cancelled: true,
                path: None,
                status: None,
            });
        };
        let raw =
            fs::read_to_string(&path).map_err(|e| format!("Failed to read profile: {e}"))?;
        let status = eng.import_profile_json(&raw)?;
        Ok(ProfileIoResponse {
            ok: true,
            cancelled: false,
            path: Some(path.to_string_lossy().into_owned()),
            status: Some(status),
        })
    })
    .await
    .map_err(|e| format!("{e}"))??;
    if let Some(ref st) = res.status {
        let _ = app.emit("phasemix:mixer", st.mixer.clone());
        sync_tray_ui(&app, false);
    }
    Ok(res)
}

#[tauri::command(rename_all = "snake_case")]
async fn reset_factory(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<StatusPayload, String> {
    let eng = state.engine.clone();
    let st = tauri::async_runtime::spawn_blocking(move || eng.reset_factory())
        .await
        .map_err(|e| format!("{e}"))?;
    let _ = app.emit("phasemix:mixer", st.mixer.clone());
    sync_tray_ui(&app, false);
    Ok(st)
}

#[tauri::command(rename_all = "snake_case")]
async fn start_engine(state: State<'_, AppState>) -> Result<StatusPayload, String> {
    let eng = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        eng.start();
        eng.status_payload()
    })
    .await
    .map_err(|e| format!("{e}"))
}

#[tauri::command(rename_all = "snake_case")]
async fn stop_engine(state: State<'_, AppState>) -> Result<StatusPayload, String> {
    let eng = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        eng.stop();
        eng.status_payload()
    })
    .await
    .map_err(|e| format!("{e}"))
}

#[tauri::command(rename_all = "snake_case")]
async fn boost_capture(state: State<'_, AppState>) -> Result<OkStatusResponse, String> {
    let eng = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (ok, status) = eng.boost_capture();
        OkStatusResponse { ok, status }
    })
    .await
    .map_err(|e| format!("{e}"))
}

#[tauri::command(rename_all = "snake_case")]
async fn set_win_vol(
    state: State<'_, AppState>,
    role: String,
    volume_pct: f64,
) -> Result<OkStatusResponse, String> {
    let eng = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (ok, status) = eng.set_win_vol(&role, volume_pct);
        OkStatusResponse { ok, status }
    })
    .await
    .map_err(|e| format!("{e}"))
}

#[tauri::command(rename_all = "snake_case")]
async fn pin_win_vol(
    state: State<'_, AppState>,
    role: String,
    pin: bool,
) -> Result<OkStatusResponse, String> {
    let eng = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (ok, status) = eng.pin_win_vol(&role, pin);
        OkStatusResponse { ok, status }
    })
    .await
    .map_err(|e| format!("{e}"))
}

#[tauri::command(rename_all = "snake_case")]
fn open_sound_settings() -> OkResponse {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let launched = Command::new("cmd")
        .args(["/c", "start", "", "ms-settings:sound"])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .is_ok();
    if !launched {
        let _ = Command::new("control")
            .arg("mmsys.cpl")
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();
    }
    OkResponse { ok: true }
}

const RUN_SUBKEY: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
const RUN_VALUE: PCWSTR = w!("PhaseMiX");

fn autostart_opt_out_marker() -> PathBuf {
    let appdata = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(appdata).join("PhaseMiX").join(".no_autostart")
}

#[tauri::command(rename_all = "snake_case")]
fn get_autostart() -> bool {
    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, RUN_SUBKEY, Some(0), KEY_READ, &mut hkey)
            != ERROR_SUCCESS
        {
            return false;
        }
        let mut size: u32 = 0;
        let status = RegQueryValueExW(hkey, RUN_VALUE, None, None, None, Some(&mut size));
        let _ = RegCloseKey(hkey);
        status == ERROR_SUCCESS && size > 2
    }
}

fn write_autostart_value(enabled: bool) -> Result<bool, String> {
    let marker = autostart_opt_out_marker();
    if let Some(parent) = marker.parent() {
        let _ = fs::create_dir_all(parent);
    }

    unsafe {
        let mut hkey = HKEY::default();
        let mut disp = Default::default();
        let rc = RegCreateKeyExW(
            HKEY_CURRENT_USER,
            RUN_SUBKEY,
            Some(0),
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            Some(&mut disp),
        );
        if rc != ERROR_SUCCESS {
            return Err(format!("Failed to open startup registry key: {:?}", rc));
        }

        if enabled {
            let exe = std::env::current_exe().map_err(|e| format!("{e}"))?;
            let cmd = format!("\"{}\" --autostart", exe.display());
            let wide: Vec<u16> = cmd.encode_utf16().chain(std::iter::once(0)).collect();
            let bytes =
                std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2);
            let res = RegSetValueExW(hkey, RUN_VALUE, Some(0), REG_SZ, Some(bytes));
            let _ = RegCloseKey(hkey);
            if res != ERROR_SUCCESS {
                return Err(format!("Failed to write startup value: {:?}", res));
            }
            let _ = fs::remove_file(&marker);
            Ok(true)
        } else {
            let res = RegDeleteValueW(hkey, RUN_VALUE);
            let _ = RegCloseKey(hkey);
            if res != ERROR_SUCCESS && res != ERROR_FILE_NOT_FOUND {
                return Err(format!("Failed to remove startup value: {:?}", res));
            }
            let _ = fs::write(&marker, b"disabled");
            Ok(false)
        }
    }
}

fn ensure_autostart_default_on() {
    if cfg!(debug_assertions) || autostart_opt_out_marker().exists() {
        return;
    }
    if !get_autostart() {
        let _ = write_autostart_value(true);
    }
}

#[tauri::command(rename_all = "snake_case")]
fn set_autostart(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    let result = write_autostart_value(enabled)?;
    update_tray_autostart(&app, result);
    let _ = app.emit("phasemix:autostart", result);
    Ok(result)
}

#[tauri::command(rename_all = "snake_case")]
fn get_app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[tauri::command(rename_all = "snake_case")]
fn get_auto_update(state: State<'_, AppState>) -> bool {
    state.engine.get_auto_update()
}

#[tauri::command(rename_all = "snake_case")]
fn set_auto_update(app: tauri::AppHandle, state: State<'_, AppState>, enabled: bool) -> bool {
    let val = state.engine.set_auto_update(enabled);
    update_tray_auto_update(&app, val);
    let _ = app.emit("phasemix:auto-update", val);
    val
}

#[tauri::command(rename_all = "snake_case")]
fn get_cached_update(state: State<'_, AppState>) -> Option<updater::UpdateInfo> {
    state.latest_update.lock().ok().and_then(|g| g.clone())
}

#[tauri::command(rename_all = "snake_case")]
async fn check_for_update(app: tauri::AppHandle) -> Result<updater::UpdateInfo, String> {
    let app_c = app.clone();
    tauri::async_runtime::spawn_blocking(move || check_update_with_lock(&app_c))
        .await
        .map_err(|e| format!("{e}"))?
}

#[tauri::command(rename_all = "snake_case")]
async fn install_update(app: tauri::AppHandle) -> Result<(), String> {
    let app_c = app.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let info = app_c
            .state::<AppState>()
            .latest_update
            .lock()
            .ok()
            .and_then(|g| g.clone());
        install_update_with_lock(&app_c, info).map(|_| ())
    })
    .await
    .map_err(|e| format!("{e}"))?
}

#[tauri::command(rename_all = "snake_case")]
fn open_external_url(url: String) -> Result<(), String> {
    updater::open_external_url(&url)
}

fn configure_webview2_memory_args() {
    let existing = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
    let mut parts: Vec<String> = existing.split_whitespace().map(str::to_string).collect();
    for flag in [
        "--disk-cache-size=41943040",
        "--media-cache-size=41943040",
        "--disable-features=BackForwardCache",
    ] {
        let prefix = flag.split('=').next().unwrap_or(flag);
        if !parts
            .iter()
            .any(|p| p == prefix || p.starts_with(&format!("{prefix}=")))
        {
            parts.push(flag.to_string());
        }
    }
    let merged = parts.join(" ");
    // Safety: Called once on startup before background threads or WebView2 start.
    unsafe {
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", merged);
    }
}

fn update_tray_autostart(app: &tauri::AppHandle, enabled: bool) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Ok(guard) = handle.state::<AppState>().tray_ui.lock()
            && let Some(ui) = guard.as_ref()
        {
            let _ = ui.startup_item.set_checked(enabled);
        }
    });
}

fn update_tray_auto_update(app: &tauri::AppHandle, enabled: bool) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Ok(guard) = handle.state::<AppState>().tray_ui.lock()
            && let Some(ui) = guard.as_ref()
        {
            let _ = ui.auto_update_item.set_checked(enabled);
        }
    });
}

fn update_tray_check_status(
    app: &tauri::AppHandle,
    text: &str,
    enabled: bool,
    restore_after: Option<Duration>,
) {
    let gen_id = TRAY_STATUS_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let label = text.to_string();
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Ok(guard) = handle.state::<AppState>().tray_ui.lock()
            && let Some(ui) = guard.as_ref()
        {
            let _ = ui.check_update_item.set_text(&label);
            let _ = ui.check_update_item.set_enabled(enabled);
        }
    });
    if let Some(delay) = restore_after {
        let app_c = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(delay).await;
            if TRAY_STATUS_GEN.load(Ordering::SeqCst) != gen_id {
                return;
            }
            let app_inner = app_c.clone();
            let _ = app_c.run_on_main_thread(move || {
                if let Ok(guard) = app_inner.state::<AppState>().tray_ui.lock()
                    && let Some(ui) = guard.as_ref()
                {
                    let _ = ui.check_update_item.set_text("Check for Updates");
                    let _ = ui.check_update_item.set_enabled(true);
                }
            });
        });
    }
}

pub(crate) fn update_tray_download_progress(
    app: &tauri::AppHandle,
    version: &str,
    stage: &str,
    percent: u8,
) {
    let label = match stage {
        "downloading" => format!("Downloading v{version} ({percent}%)..."),
        "verifying" => format!("Verifying v{version}..."),
        "launching" | "installing" => format!("Installing v{version}..."),
        _ => format!("Updating v{version}..."),
    };
    update_tray_check_status(app, &label, false, None);
}

fn check_update_with_lock(app: &tauri::AppHandle) -> Result<updater::UpdateInfo, String> {
    if UPDATE_BUSY
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("An update check or installation is already in progress.".to_string());
    }
    let _guard = UpdateBusyGuard;
    let info = updater::check_for_update_blocking(env!("CARGO_PKG_VERSION"))?;
    if let Ok(mut slot) = app.state::<AppState>().latest_update.lock() {
        *slot = Some(info.clone());
    }
    if info.update_available {
        let _ = app.emit("phasemix:update-available", info.clone());
    }
    Ok(info)
}

fn apply_update_inner(app: &tauri::AppHandle, info: &updater::UpdateInfo) -> Result<(), String> {
    let st = app.state::<AppState>();
    let cfg_dir = st.engine.config_dir();
    st.engine.save_now();

    let installer =
        updater::download_installer_blocking(app, &cfg_dir, info, env!("CARGO_PKG_VERSION"))?;

    let was_running = st.engine.is_running();
    ALLOW_EXIT.store(true, Ordering::SeqCst);
    st.emitter_stop.store(true, Ordering::Relaxed);
    signal_wake_event();
    st.engine.stop();

    if let Err(err) = updater::spawn_installer(&installer) {
        ALLOW_EXIT.store(false, Ordering::SeqCst);
        if was_running {
            st.engine.start();
        }
        return Err(err);
    }

    app.exit(0);
    Ok(())
}

fn install_update_with_lock(
    app: &tauri::AppHandle,
    info: Option<updater::UpdateInfo>,
) -> Result<updater::UpdateInfo, String> {
    if UPDATE_BUSY
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("An update operation is already in progress.".to_string());
    }
    let _guard = UpdateBusyGuard;
    let resolved = match info {
        Some(i) if i.update_available => i,
        _ => updater::check_for_update_blocking(env!("CARGO_PKG_VERSION"))?,
    };
    if let Ok(mut slot) = app.state::<AppState>().latest_update.lock() {
        *slot = Some(resolved.clone());
    }
    if !resolved.update_available {
        return Ok(resolved);
    }
    let _ = app.emit("phasemix:update-available", resolved.clone());
    update_tray_download_progress(app, &resolved.latest_version, "downloading", 0);
    if let Err(err) = apply_update_inner(app, &resolved) {
        update_tray_check_status(
            app,
            "Update Failed",
            true,
            Some(Duration::from_secs(5)),
        );
        let _ = app.emit("phasemix:update-error", err.clone());
        return Err(err);
    }
    Ok(resolved)
}

fn run_update_cycle(app: &tauri::AppHandle, interactive: bool) {
    if UPDATE_BUSY
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let _guard = UpdateBusyGuard;

    if interactive {
        update_tray_check_status(app, "Checking for Updates...", false, None);
    }

    let info = match updater::check_for_update_blocking(env!("CARGO_PKG_VERSION")) {
        Ok(i) => i,
        Err(err) => {
            if interactive {
                update_tray_check_status(
                    app,
                    "Update Check Failed",
                    true,
                    Some(Duration::from_secs(5)),
                );
                let _ = app.emit("phasemix:update-error", err.clone());
                let _ = app.emit(
                    "phasemix:toast",
                    ToastEventPayload {
                        text: format!("Update check failed: {err}"),
                        tone: "warn",
                    },
                );
            }
            return;
        }
    };

    if let Ok(mut slot) = app.state::<AppState>().latest_update.lock() {
        *slot = Some(info.clone());
    }

    if !info.update_available {
        if interactive {
            update_tray_check_status(
                app,
                "Up to Date",
                true,
                Some(Duration::from_secs(4)),
            );
            let _ = app.emit(
                "phasemix:toast",
                ToastEventPayload {
                    text: format!("PhaseMiX v{} is up to date", info.current_version),
                    tone: "success",
                },
            );
        }
        return;
    }

    let _ = app.emit("phasemix:update-available", info.clone());
    update_tray_download_progress(app, &info.latest_version, "downloading", 0);

    if let Err(err) = apply_update_inner(app, &info) {
        let _ = app.emit("phasemix:update-error", err.clone());
        if interactive {
            update_tray_check_status(
                app,
                "Update Failed",
                true,
                Some(Duration::from_secs(5)),
            );
            let _ = app.emit(
                "phasemix:toast",
                ToastEventPayload {
                    text: format!("Update install failed: {err}"),
                    tone: "warn",
                },
            );
        } else {
            update_tray_check_status(app, "Check for Updates", true, None);
        }
    }
}

fn signal_wake_event() {
    unsafe {
        if let Ok(ev) = OpenEventW(EVENT_MODIFY_STATE, false, w!("Local\\PhaseMiXShowEvent")) {
            let _ = SetEvent(ev);
            let _ = CloseHandle(ev);
        }
    }
}

fn show_main_window(app: &tauri::AppHandle, maximize: bool) {
    MAIN_MINIMIZED.store(false, Ordering::Relaxed);
    if app.get_webview_window("main").is_some() {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(win) = handle.get_webview_window("main") {
                webview_opt::resume_for_active(&win);
                let _ = win.unminimize();
                let _ = win.show();
                if maximize {
                    let _ = win.maximize();
                }
                let _ = win.set_focus();
                let _ = win.emit("phasemix:minimized", false);
            }
        });
        return;
    }

    if MAIN_SPAWNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }

    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let join = tauri::async_runtime::spawn_blocking(move || {
            if let Some(win_cfg) = handle.config().app.windows.first().cloned()
                && let Ok(mut builder) = WebviewWindowBuilder::from_config(&handle, &win_cfg)
            {
                    if maximize {
                        builder = builder.maximized(true);
                    }
                    if let Ok(win) = builder.build() {
                        let _ = win.show();
                        if maximize {
                            let _ = win.maximize();
                        }
                        let _ = win.set_focus();
                        let _ = win.emit("phasemix:minimized", false);
                    }
            }
            MAIN_SPAWNING.store(false, Ordering::SeqCst);
        })
        .await;
        if join.is_err() {
            MAIN_SPAWNING.store(false, Ordering::SeqCst);
        }
    });
}

pub fn run() {
    configure_webview2_memory_args();

    let engine = Arc::new(AudioRouterEngine::new(default_config_path()));
    let emitter_stop = Arc::new(AtomicBool::new(false));
    let smoke = std::env::args().any(|a| a == "--smoke-test");
    let start_in_tray = !smoke && std::env::args().any(|a| a == "--tray" || a == "--autostart");

    let app_state = AppState {
        engine: engine.clone(),
        emitter_stop: emitter_stop.clone(),
        tray_ui: Mutex::new(None),
        latest_update: Mutex::new(None),
    };

    tauri::Builder::default()
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            get_devices,
            set_devices,
            get_state,
            get_meters,
            update_mixer,
            start_engine,
            stop_engine,
            boost_capture,
            set_win_vol,
            pin_win_vol,
            open_sound_settings,
            get_autostart,
            set_autostart,
            get_app_version,
            get_auto_update,
            set_auto_update,
            get_cached_update,
            check_for_update,
            install_update,
            open_external_url,
            calibrate_sync_delay,
            export_profile,
            import_profile,
            reset_factory,
        ])
        .setup(move |app| {
            // In --tray silent boot, defer WebView2 creation until user opens tray/app (~6 MB RAM)
            if !start_in_tray
                && let Some(win_cfg) = app.config().app.windows.first().cloned()
            {
                let mut builder = WebviewWindowBuilder::from_config(app.handle(), &win_cfg)?;
                if smoke {
                    let smoke_wv_dir = std::env::temp_dir().join("phasemix_smoke_webview");
                    let _ = std::fs::create_dir_all(&smoke_wv_dir);
                    builder = builder.visible(false).data_directory(smoke_wv_dir);
                }
                builder.build()?;
            }

            // Clean up any leftover updates from a previous install, ensure first-run autostart, then start audio core
            let state = app.state::<AppState>();
            if !smoke {
                updater::cleanup_updates_dir(&state.engine.config_dir());
                ensure_autostart_default_on();
            }
            state.engine.start();

            if smoke {
                let handle = app.handle().clone();
                let eng = state.engine.clone();
                let stop_sig = state.emitter_stop.clone();
                thread::spawn(move || {
                    thread::sleep(Duration::from_millis(700));
                    let st = eng.status_payload();
                    println!(
                        "TAURI_SMOKE_PASS running={} preset={}",
                        st.running, st.mixer.position_preset
                    );
                    stop_sig.store(true, Ordering::Relaxed);
                    eng.stop();
                    handle.exit(0);
                });
                return Ok(());
            }

            // Build native Windows system tray menu with live checkmarks & Sound Presets submenu
            let initial_tray = state.engine.tray_summary();
            let cur_p = initial_tray.0.as_str();
            let open_item = MenuItem::with_id(app, "open", "Open PhaseMiX", true, None::<&str>)?;
            let p_desk = CheckMenuItem::with_id(
                app,
                "preset:desk_triangle",
                "Desk 4.2 Full Range",
                true,
                cur_p == "desk_triangle",
                None::<&str>,
            )?;
            let p_cinema = CheckMenuItem::with_id(
                app,
                "preset:cinema_center",
                "Cinema 4.2 Dialogue",
                true,
                cur_p == "cinema_center",
                None::<&str>,
            )?;
            let p_music = CheckMenuItem::with_id(
                app,
                "preset:wide_room",
                "Wide Room 4.2 Music",
                true,
                cur_p == "wide_room",
                None::<&str>,
            )?;
            let p_night = CheckMenuItem::with_id(
                app,
                "preset:night_safe",
                "Night Ear-Safe (-15 dB)",
                true,
                cur_p == "night_safe",
                None::<&str>,
            )?;
            let p_offset = CheckMenuItem::with_id(
                app,
                "preset:asym_desk",
                "Offset Desk 4.2",
                true,
                cur_p == "asym_desk",
                None::<&str>,
            )?;
            let p_flat = CheckMenuItem::with_id(
                app,
                "preset:pure_mirror",
                "Pure Flat 4.2",
                true,
                cur_p == "pure_mirror",
                None::<&str>,
            )?;
            let presets_sub = Submenu::with_items(
                app,
                "Sound Presets",
                true,
                &[&p_desk, &p_cinema, &p_music, &p_night, &p_offset, &p_flat],
            )?;
            let mute_item = CheckMenuItem::with_id(
                app,
                "mute",
                "Mute / Unmute All  (Ctrl+Alt+M)",
                true,
                initial_tray.2,
                None::<&str>,
            )?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let startup_item = CheckMenuItem::with_id(
                app,
                "startup",
                "Start with Windows",
                true,
                get_autostart(),
                None::<&str>,
            )?;
            let auto_update_item = CheckMenuItem::with_id(
                app,
                "auto_update",
                "Automatic Updates",
                true,
                state.engine.get_auto_update(),
                None::<&str>,
            )?;
            let check_update_item = MenuItem::with_id(
                app,
                "check_updates",
                "Check for Updates",
                true,
                None::<&str>,
            )?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let ver_item = MenuItem::with_id(
                app,
                "version_info",
                format!("PhaseMiX v{}", env!("CARGO_PKG_VERSION")),
                false,
                None::<&str>,
            )?;
            let github_item =
                MenuItem::with_id(app, "github", "GitHub Repository", true, None::<&str>)?;
            let sep3 = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit PhaseMiX", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &open_item,
                    &presets_sub,
                    &mute_item,
                    &sep1,
                    &startup_item,
                    &auto_update_item,
                    &check_update_item,
                    &sep2,
                    &ver_item,
                    &github_item,
                    &sep3,
                    &quit_item,
                ],
            )?;

            let mut tray_builder = TrayIconBuilder::with_id("phasemix-tray")
                .tooltip("PhaseMiX Audio Console")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app_h, event| {
                    let id = event.id.as_ref();
                    if id == "open" {
                        show_main_window(app_h, false);
                    } else if id == "mute" {
                        let st = app_h.state::<AppState>();
                        let cur_mute = st.engine.fast_meters_event().master_mute;
                        let updated = st.engine.update_mixer(MixerPatch {
                            master_mute: Some(!cur_mute),
                            ..Default::default()
                        });
                        let msg = if updated.master_mute {
                            "Master Muted"
                        } else {
                            "Master Unmuted"
                        };
                        let _ = app_h.emit("phasemix:mixer", updated);
                        let _ = app_h.emit(
                            "phasemix:toast",
                            ToastEventPayload {
                                text: msg.to_string(),
                                tone: if !cur_mute { "warn" } else { "info" },
                            },
                        );
                        sync_tray_ui(app_h, true);
                    } else if let Some(preset_id) = id.strip_prefix("preset:") {
                        let st = app_h.state::<AppState>();
                        if let Some(updated) = st.engine.apply_preset(preset_id) {
                            let label = preset_short_label(&updated.position_preset);
                            let _ = app_h.emit("phasemix:mixer", updated);
                            let _ = app_h.emit(
                                "phasemix:toast",
                                ToastEventPayload {
                                    text: format!("Preset: {label}"),
                                    tone: "info",
                                },
                            );
                        }
                        sync_tray_ui(app_h, true);
                    } else if id == "startup" {
                        let next = !get_autostart();
                        let _ = set_autostart(app_h.clone(), next);
                    } else if id == "auto_update" {
                        let st = app_h.state::<AppState>();
                        let next = !st.engine.get_auto_update();
                        let applied = st.engine.set_auto_update(next);
                        update_tray_auto_update(app_h, applied);
                        let _ = app_h.emit("phasemix:auto-update", applied);
                    } else if id == "check_updates" {
                        let app_c = app_h.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = tauri::async_runtime::spawn_blocking(move || {
                                run_update_cycle(&app_c, true);
                            })
                            .await;
                        });
                    } else if id == "github" {
                        let _ = updater::open_external_url(updater::REPO_URL);
                    } else if id == "quit" {
                        ALLOW_EXIT.store(true, Ordering::SeqCst);
                        let st = app_h.state::<AppState>();
                        st.emitter_stop.store(true, Ordering::Relaxed);
                        signal_wake_event();
                        st.engine.stop();
                        app_h.exit(0);
                    }
                })
                .on_tray_icon_event(|tray, event| match event {
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Down,
                        ..
                    } => {
                        TRAY_SUPPRESS_LEFT_UP.store(false, Ordering::SeqCst);
                        TRAY_LEFT_GEN.fetch_add(1, Ordering::SeqCst);
                    }
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } => {
                        if TRAY_SUPPRESS_LEFT_UP.swap(false, Ordering::SeqCst) {
                            return;
                        }
                        let gen_id = TRAY_LEFT_GEN.fetch_add(1, Ordering::SeqCst) + 1;
                        let app_c = tray.app_handle().clone();
                        let wait_ms = updater::double_click_delay_ms();
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(Duration::from_millis(wait_ms)).await;
                            if TRAY_LEFT_GEN.load(Ordering::SeqCst) != gen_id {
                                return;
                            }
                            let _ = tokio::task::spawn_blocking(move || {
                                if let Some(t) = app_c.tray_by_id("phasemix-tray") {
                                    let _ = t.with_inner_tray_icon(|inner| {
                                        #[cfg(windows)]
                                        inner.show_menu();
                                        #[cfg(not(windows))]
                                        let _ = inner;
                                    });
                                }
                            })
                            .await;
                        });
                    }
                    TrayIconEvent::Click {
                        button: MouseButton::Right,
                        ..
                    } => {
                        TRAY_LEFT_GEN.fetch_add(1, Ordering::SeqCst);
                        TRAY_SUPPRESS_LEFT_UP.store(false, Ordering::SeqCst);
                    }
                    TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    } => {
                        TRAY_LEFT_GEN.fetch_add(1, Ordering::SeqCst);
                        TRAY_SUPPRESS_LEFT_UP.store(true, Ordering::SeqCst);
                        show_main_window(tray.app_handle(), true);
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let tray = tray_builder.build(app)?;
            if let Ok(mut guard) = state.tray_ui.lock() {
                *guard = Some(TrayUiState {
                    tray,
                    presets: vec![
                        ("desk_triangle".to_string(), p_desk),
                        ("cinema_center".to_string(), p_cinema),
                        ("wide_room".to_string(), p_music),
                        ("night_safe".to_string(), p_night),
                        ("asym_desk".to_string(), p_offset),
                        ("pure_mirror".to_string(), p_flat),
                    ],
                    mute_item,
                    startup_item,
                    auto_update_item,
                    check_update_item,
                    last_sig: String::new(),
                });
            }
            sync_tray_ui(app.handle(), true);

            // Global hotkeys: Ctrl+Alt+M (Mute), Ctrl+Alt+P (Cycle Preset), Ctrl+Alt+N (Midnight Guard toggle)
            let hk_handle = app.handle().clone();
            let hk_stop = state.emitter_stop.clone();
            thread::Builder::new()
                .name("global-hotkeys".to_string())
                .spawn(move || unsafe {
                    let mut msg = MSG::default();
                    let _ = PeekMessageW(&mut msg, None, WM_HOTKEY, WM_HOTKEY, PM_REMOVE);
                    let mods = MOD_CONTROL | MOD_ALT | MOD_NOREPEAT;
                    let _ = RegisterHotKey(None, 1, mods, 0x4D);
                    let _ = RegisterHotKey(None, 2, mods, 0x50);
                    let _ = RegisterHotKey(None, 3, mods, 0x4E);
                    while !hk_stop.load(Ordering::Relaxed) {
                        while PeekMessageW(&mut msg, None, WM_HOTKEY, WM_HOTKEY, PM_REMOVE)
                            .as_bool()
                        {
                            let st = hk_handle.state::<AppState>();
                            let (updated, toast): (Option<MixerState>, Option<ToastEventPayload>) =
                                match msg.wParam.0 as i32 {
                                    1 => {
                                        let cur = st.engine.fast_meters_event().master_mute;
                                        let next = st.engine.update_mixer(MixerPatch {
                                            master_mute: Some(!cur),
                                            ..Default::default()
                                        });
                                        let t = ToastEventPayload {
                                            text: if next.master_mute {
                                                "Master Muted".to_string()
                                            } else {
                                                "Master Unmuted".to_string()
                                            },
                                            tone: if next.master_mute { "warn" } else { "info" },
                                        };
                                        (Some(next), Some(t))
                                    }
                                    2 => {
                                        let next = st.engine.cycle_smart_preset();
                                        let label = preset_short_label(&next.position_preset);
                                        let t = ToastEventPayload {
                                            text: format!("Preset: {label}"),
                                            tone: "info",
                                        };
                                        (Some(next), Some(t))
                                    }
                                    3 => {
                                        let next = st.engine.toggle_night_guard();
                                        let t = if next.position_preset == "night_safe" {
                                            ToastEventPayload {
                                                text: "Midnight Guard On (-15 dB)".to_string(),
                                                tone: "success",
                                            }
                                        } else {
                                            let label =
                                                preset_short_label(&next.position_preset);
                                            ToastEventPayload {
                                                text: format!("Midnight Guard Off • {label}"),
                                                tone: "info",
                                            }
                                        };
                                        (Some(next), Some(t))
                                    }
                                    _ => (None, None),
                                };
                            if let Some(m) = updated {
                                let _ = hk_handle.emit("phasemix:mixer", m);
                                if let Some(tp) = toast {
                                    let _ = hk_handle.emit("phasemix:toast", tp);
                                }
                                sync_tray_ui(&hk_handle, false);
                            }
                        }
                        thread::sleep(Duration::from_millis(35));
                    }
                    let _ = UnregisterHotKey(None, 1);
                    let _ = UnregisterHotKey(None, 2);
                    let _ = UnregisterHotKey(None, 3);
                })?;

            // Listen for single-instance wake event (when launching shortcut while UI is unloaded in tray)
            let wake_handle = app.handle().clone();
            let wake_stop = state.emitter_stop.clone();
            thread::Builder::new()
                .name("wake-listener".to_string())
                .spawn(move || unsafe {
                    if let Ok(ev) =
                        CreateEventW(None, false, false, w!("Local\\PhaseMiXShowEvent"))
                    {
                        while !wake_stop.load(Ordering::Relaxed) {
                            let wait = WaitForSingleObject(ev, 500);
                            if wake_stop.load(Ordering::Relaxed) {
                                break;
                            }
                            if wait.0 == 0 {
                                show_main_window(&wake_handle, false);
                            }
                        }
                        let _ = CloseHandle(ev);
                    }
                })?;

            // Push live 60 Hz meter snapshots over WebView2 IPC + tray sync + hot-plug device watcher
            let emit_handle = app.handle().clone();
            let emit_eng = state.engine.clone();
            let emit_stop = state.emitter_stop.clone();
            thread::Builder::new()
                .name("meters-emitter".to_string())
                .spawn(move || {
                    let mut sent_stopped = false;
                    let mut last_dev_sig = String::new();
                    let mut last_dev_check = Instant::now();
                    let mut last_tray_sync = Instant::now();
                    while !emit_stop.load(Ordering::Relaxed) {
                        if last_tray_sync.elapsed() >= Duration::from_millis(250) {
                            last_tray_sync = Instant::now();
                            sync_tray_ui(&emit_handle, false);
                        }
                        let (visible, minimized) = emit_handle
                            .get_webview_window("main")
                            .map(|w| {
                                (
                                    w.is_visible().unwrap_or(false),
                                    w.is_minimized().unwrap_or(false),
                                )
                            })
                            .unwrap_or((false, false));
                        if !visible || minimized || MAIN_MINIMIZED.load(Ordering::Relaxed) {
                            thread::sleep(Duration::from_millis(300));
                            continue;
                        }
                        if last_dev_check.elapsed() >= Duration::from_millis(1600) {
                            last_dev_check = Instant::now();
                            let sig = current_render_signature();
                            if !sig.is_empty() {
                                if last_dev_sig.is_empty() {
                                    last_dev_sig = sig;
                                } else if sig != last_dev_sig {
                                    last_dev_sig = sig;
                                    let devs = emit_eng.refresh_devices_passive();
                                    let _ = emit_handle.emit("phasemix:devices", devs);
                                    sync_tray_ui(&emit_handle, false);
                                }
                            }
                        }
                        let is_running = emit_eng.is_running();
                        if is_running || !sent_stopped {
                            let snap = emit_eng.fast_meters_event();
                            let _ = emit_handle.emit("phasemix:meters", snap);
                            sent_stopped = !is_running;
                        }
                        thread::sleep(Duration::from_millis(if is_running { 16 } else { 200 }));
                    }
                })?;

            // Periodic GitHub release auto-updater (startup check after 10s, then every 6 hours)
            let upd_handle = app.handle().clone();
            let upd_stop = state.emitter_stop.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(10)).await;
                loop {
                    if upd_stop.load(Ordering::Relaxed) {
                        break;
                    }
                    let auto_enabled = upd_handle.state::<AppState>().engine.get_auto_update();
                    if auto_enabled {
                        let app_c = upd_handle.clone();
                        let _ = tauri::async_runtime::spawn_blocking(move || {
                            run_update_cycle(&app_c, false);
                        })
                        .await;
                    }
                    tokio::time::sleep(Duration::from_secs(6 * 60 * 60)).await;
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::Destroyed => {
                    MAIN_MINIMIZED.store(false, Ordering::Relaxed);
                    MAIN_SPAWNING.store(false, Ordering::SeqCst);
                }
                WindowEvent::CloseRequested { .. } => {
                    MAIN_MINIMIZED.store(false, Ordering::Relaxed);
                    let running = window
                        .app_handle()
                        .try_state::<AppState>()
                        .map(|st| st.engine.is_running())
                        .unwrap_or(false);
                    if running {
                        // Trim residual WebView2/child working set when unloading UI to tray
                        let app_c = window.app_handle().clone();
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(Duration::from_millis(220)).await;
                            if app_c.get_webview_window("main").is_none() {
                                webview_opt::trim_process_tree();
                            }
                        });
                    }
                }
                WindowEvent::Resized(_) => {
                    let is_min = window.is_minimized().unwrap_or(false);
                    let was_min = MAIN_MINIMIZED.swap(is_min, Ordering::Relaxed);
                    if is_min != was_min {
                        let _ = window.emit("phasemix:minimized", is_min);
                        if is_min {
                            let app_c = window.app_handle().clone();
                            tauri::async_runtime::spawn(async move {
                                tokio::time::sleep(Duration::from_millis(160)).await;
                                if !MAIN_MINIMIZED.load(Ordering::Relaxed) {
                                    return;
                                }
                                let app_inner = app_c.clone();
                                let _ = app_c.run_on_main_thread(move || {
                                    if let Some(w) = app_inner.get_webview_window("main")
                                        && w.is_minimized().unwrap_or(false)
                                    {
                                        webview_opt::suspend_for_idle(&w);
                                        webview_opt::trim_process_tree();
                                    }
                                });
                            });
                        } else if let Some(w) = window.app_handle().get_webview_window("main") {
                            webview_opt::resume_for_active(&w);
                        }
                    }
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building PhaseMiX")
        .run(|app_h, event| {
            // Closing [X] while running unloads WebView2 (~283 MB freed to ~6 MB tray core)
            if let RunEvent::ExitRequested {
                code: None, api, ..
            } = event
            {
                if ALLOW_EXIT.load(Ordering::SeqCst) {
                    return;
                }
                let st = app_h.state::<AppState>();
                if st.engine.is_running() {
                    api.prevent_exit();
                } else {
                    st.emitter_stop.store(true, Ordering::Relaxed);
                    signal_wake_event();
                    st.engine.stop();
                }
            }
        });
}

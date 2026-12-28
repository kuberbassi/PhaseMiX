//! Native zero-bloat Windows WinHTTP + Ed25519/SHA-256 GitHub Releases auto-updater.

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::ffi::c_void;
use std::fs::{self, File};
use std::io::Write;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use windows::core::{w, PCWSTR, PWSTR};
use windows::Win32::Networking::WinHttp::{
    WinHttpCloseHandle, WinHttpConnect, WinHttpCrackUrl, WinHttpOpen, WinHttpOpenRequest,
    WinHttpQueryHeaders, WinHttpQueryOption, WinHttpReadData, WinHttpReceiveResponse,
    WinHttpSendRequest, WinHttpSetOption, WinHttpSetTimeouts, URL_COMPONENTS,
    WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_FLAG_SECURE,
    WINHTTP_OPTION_REDIRECT_POLICY, WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP,
    WINHTTP_OPTION_URL, WINHTTP_QUERY_CONTENT_LENGTH, WINHTTP_QUERY_FLAG_NUMBER,
    WINHTTP_QUERY_STATUS_CODE,
};
use windows::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

pub const REPO_URL: &str = "https://github.com/kuberbassi/PhaseMiX";
const LATEST_RELEASE_API: &str = "https://api.github.com/repos/kuberbassi/PhaseMiX/releases/latest";
const UPDATE_SIGNING_PUBLIC_KEY_B64: &str = include_str!("../../keys/update-signing.pub");
/// RFC 8410 DER SPKI prefix for a 32-byte raw Ed25519 public key.
const ED25519_SPKI_PREFIX: [u8; 12] = [
    0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
];
const MAX_RELEASE_PAYLOAD_BYTES: usize = 2 * 1024 * 1024;
const MAX_CHECKSUMS_BYTES: usize = 256 * 1024;
const MAX_SIG_BYTES: usize = 4 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: u64,
    pub sha256_digest: Option<String>,
    #[serde(default)]
    pub checksums_url: Option<String>,
    #[serde(default)]
    pub checksums_sig_url: Option<String>,
    pub notes: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: u8,
}

struct WinHttpHandle(*mut c_void);

impl WinHttpHandle {
    fn new(ptr: *mut c_void) -> Option<Self> {
        if ptr.is_null() {
            None
        } else {
            Some(Self(ptr))
        }
    }
}

impl Drop for WinHttpHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = WinHttpCloseHandle(self.0);
            }
        }
    }
}

fn to_wide_z(s: &str) -> Vec<u16> {
    std::ffi::OsStr::new(s).encode_wide().chain([0]).collect()
}

pub fn double_click_delay_ms() -> u64 {
    let ms = unsafe { GetDoubleClickTime() };
    (ms as u64).clamp(200, 320)
}

pub fn open_external_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    let is_http = trimmed.starts_with("https://") || trimmed.starts_with("http://");
    let is_mailto = trimmed.starts_with("mailto:")
        && !trimmed.chars().any(|c| c.is_whitespace() || c.is_control());
    if !is_http && !is_mailto {
        return Err("Only http://, https://, or mailto: URLs can be opened".into());
    }
    let wide = to_wide_z(trimmed);
    let res = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(wide.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    if (res.0 as isize) <= 32 {
        return Err(format!("Failed to open URL (code {})", res.0 as isize));
    }
    Ok(())
}

fn parse_semver_tuple(raw: &str) -> Option<(u64, u64, u64)> {
    let cleaned = raw.trim().trim_start_matches(['v', 'V']);
    let core = cleaned.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver_tuple(current), parse_semver_tuple(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

fn select_installer_asset(
    assets: &[serde_json::Value],
) -> Option<(String, String, u64, Option<String>)> {
    let pick = |predicate: &dyn Fn(&str) -> bool| -> Option<(String, String, u64, Option<String>)> {
        for asset in assets {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let lower = name.to_lowercase();
            if predicate(&lower) {
                let url = asset
                    .get("browser_download_url")
                    .and_then(|v| v.as_str())?
                    .to_string();
                let size = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                let digest = asset
                    .get("digest")
                    .and_then(|v| v.as_str())
                    .and_then(|d| d.strip_prefix("sha256:"))
                    .map(|s| s.to_lowercase());
                return Some((name.to_string(), url, size, digest));
            }
        }
        None
    };

    pick(&|n| n.ends_with("-windows-x64-setup.exe"))
        .or_else(|| pick(&|n| n.ends_with("-setup.exe")))
        .or_else(|| pick(&|n| n.ends_with(".exe")))
        .or_else(|| pick(&|n| n.ends_with(".msi")))
}

fn is_allowed_release_download_url(url: &str) -> bool {
    let trimmed = url.trim();
    trimmed.starts_with("https://github.com/kuberbassi/PhaseMiX/releases/download/")
        || trimmed.starts_with("https://objects.githubusercontent.com/")
        || trimmed.starts_with("https://release-assets.githubusercontent.com/")
}

fn crack_https_url(url: &str) -> Result<(String, u16, String), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err(format!("Refusing non-HTTPS URL '{trimmed}'"));
    }
    let url_w: Vec<u16> = trimmed.encode_utf16().collect();
    let mut host_buf = vec![0u16; 256];
    let mut path_buf = vec![0u16; 2048];
    let mut extra_buf = vec![0u16; 2048];

    let mut comps = URL_COMPONENTS {
        dwStructSize: std::mem::size_of::<URL_COMPONENTS>() as u32,
        lpszHostName: PWSTR(host_buf.as_mut_ptr()),
        dwHostNameLength: host_buf.len() as u32,
        lpszUrlPath: PWSTR(path_buf.as_mut_ptr()),
        dwUrlPathLength: path_buf.len() as u32,
        lpszExtraInfo: PWSTR(extra_buf.as_mut_ptr()),
        dwExtraInfoLength: extra_buf.len() as u32,
        ..Default::default()
    };

    unsafe { WinHttpCrackUrl(&url_w, 0, &mut comps) }
        .map_err(|e| format!("Invalid URL '{trimmed}': {e}"))?;

    let host = String::from_utf16_lossy(&host_buf[..comps.dwHostNameLength as usize]);
    let path = String::from_utf16_lossy(&path_buf[..comps.dwUrlPathLength as usize]);
    let extra = String::from_utf16_lossy(&extra_buf[..comps.dwExtraInfoLength as usize]);
    let full_path = if path.is_empty() {
        format!("/{extra}")
    } else {
        format!("{path}{extra}")
    };
    let port = if comps.nPort == 0 { 443 } else { comps.nPort };
    Ok((host, port, full_path))
}

fn query_final_url(req: *mut c_void) -> Result<String, String> {
    let mut byte_len: u32 = 0;
    let _ = unsafe { WinHttpQueryOption(req, WINHTTP_OPTION_URL, None, &mut byte_len) };
    if byte_len == 0 {
        return Err("WinHttpQueryOption(WINHTTP_OPTION_URL) returned empty URL".into());
    }
    let mut buf = vec![0u16; (byte_len as usize).div_ceil(2)];
    unsafe {
        WinHttpQueryOption(
            req,
            WINHTTP_OPTION_URL,
            Some(buf.as_mut_ptr().cast()),
            &mut byte_len,
        )
        .map_err(|e| format!("Failed reading final download URL: {e}"))?;
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Ok(String::from_utf16_lossy(&buf[..end]))
}

fn read_winhttp_body(req: *mut c_void, max_bytes: usize, label: &str) -> Result<Vec<u8>, String> {
    let mut raw = Vec::with_capacity(max_bytes.min(16 * 1024));
    let mut buf = [0u8; 8192];
    loop {
        let mut read: u32 = 0;
        unsafe {
            WinHttpReadData(req, buf.as_mut_ptr().cast(), buf.len() as u32, &mut read)
                .map_err(|e| format!("Failed reading {label}: {e}"))?;
        }
        if read == 0 {
            break;
        }
        let next_len = raw.len().saturating_add(read as usize);
        if next_len > max_bytes {
            return Err(format!("{label} exceeded size limit"));
        }
        raw.extend_from_slice(&buf[..read as usize]);
    }
    Ok(raw)
}

fn open_winhttp_get(
    url: &str,
    user_agent: &str,
    accept_header: Option<&str>,
    recv_timeout_ms: i32,
) -> Result<(WinHttpHandle, WinHttpHandle, WinHttpHandle, u32, u64, String), String> {
    let (host, port, path) = crack_https_url(url)?;
    let ua_w = to_wide_z(user_agent);

    let session_ptr = unsafe {
        let h = WinHttpOpen(
            PCWSTR(ua_w.as_ptr()),
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            None,
            None,
            0,
        );
        if h.is_null() {
            WinHttpOpen(
                PCWSTR(ua_w.as_ptr()),
                WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                None,
                None,
                0,
            )
        } else {
            h
        }
    };
    let session = WinHttpHandle::new(session_ptr)
        .ok_or_else(|| format!("WinHttpOpen failed: {}", std::io::Error::last_os_error()))?;

    unsafe {
        let _ = WinHttpSetTimeouts(session.0, 10_000, 15_000, 20_000, recv_timeout_ms);
    }

    let host_w = to_wide_z(&host);
    let conn = WinHttpHandle::new(unsafe { WinHttpConnect(session.0, PCWSTR(host_w.as_ptr()), port, 0) })
        .ok_or_else(|| format!("WinHttpConnect failed: {}", std::io::Error::last_os_error()))?;

    let path_w = to_wide_z(&path);
    let req = WinHttpHandle::new(unsafe {
        WinHttpOpenRequest(
            conn.0,
            w!("GET"),
            PCWSTR(path_w.as_ptr()),
            None,
            None,
            std::ptr::null(),
            WINHTTP_FLAG_SECURE,
        )
    })
    .ok_or_else(|| format!("WinHttpOpenRequest failed: {}", std::io::Error::last_os_error()))?;

    let policy = WINHTTP_OPTION_REDIRECT_POLICY_DISALLOW_HTTPS_TO_HTTP.to_ne_bytes();
    unsafe {
        let _ = WinHttpSetOption(Some(req.0), WINHTTP_OPTION_REDIRECT_POLICY, Some(&policy));
    }

    let headers_w: Option<Vec<u16>> = accept_header.map(|h| format!("Accept: {h}\r\n").encode_utf16().collect());
    unsafe {
        WinHttpSendRequest(
            req.0,
            headers_w.as_deref(),
            None,
            0,
            0,
            0,
        )
        .map_err(|e| format!("Network request failed: {e}"))?;
        WinHttpReceiveResponse(req.0, std::ptr::null_mut())
            .map_err(|e| format!("Network response failed: {e}"))?;
    }

    let mut status: u32 = 0;
    let mut status_len: u32 = std::mem::size_of::<u32>() as u32;
    let mut idx: u32 = 0;
    unsafe {
        WinHttpQueryHeaders(
            req.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            PCWSTR::null(),
            Some((&mut status as *mut u32).cast()),
            &mut status_len,
            &mut idx,
        )
        .map_err(|e| format!("Failed reading HTTP status: {e}"))?;
    }

    let mut content_len: u64 = 0;
    let mut len_buf = [0u16; 32];
    let mut len_bytes = (len_buf.len() * 2) as u32;
    let mut idx2: u32 = 0;
    if unsafe {
        WinHttpQueryHeaders(
            req.0,
            WINHTTP_QUERY_CONTENT_LENGTH,
            PCWSTR::null(),
            Some(len_buf.as_mut_ptr().cast()),
            &mut len_bytes,
            &mut idx2,
        )
    }
    .is_ok()
    {
        let chars = (len_bytes as usize) / 2;
        if let Ok(parsed) = String::from_utf16_lossy(&len_buf[..chars]).trim().parse::<u64>() {
            content_len = parsed;
        }
    }

    let final_url = query_final_url(req.0)?;

    Ok((session, conn, req, status, content_len, final_url))
}

fn verify_ed25519_signature(
    manifest: &[u8],
    sig_b64: &str,
    spki_pub_b64: &str,
) -> Result<(), String> {
    let spki = BASE64_STANDARD
        .decode(spki_pub_b64.trim())
        .map_err(|_| "Embedded Ed25519 public key is invalid base64".to_string())?;
    if spki.len() != 44 || spki[..12] != ED25519_SPKI_PREFIX {
        return Err("Embedded Ed25519 public key has unexpected DER SPKI header".into());
    }
    let sig = BASE64_STANDARD
        .decode(sig_b64.trim())
        .map_err(|_| "Update manifest signature is invalid base64".to_string())?;
    UnparsedPublicKey::new(&ED25519, &spki[12..])
        .verify(manifest, &sig)
        .map_err(|_| "Ed25519 signature verification failed for release checksums".into())
}

fn parse_checksum_for_asset(manifest: &str, asset_name: &str) -> Option<String> {
    for line in manifest.lines() {
        let mut parts = line.trim().split_whitespace();
        let Some(hash) = parts.next() else {
            continue;
        };
        let Some(name_raw) = parts.next() else {
            continue;
        };
        let name = name_raw.trim_start_matches('*');
        if name.eq_ignore_ascii_case(asset_name)
            && hash.len() == 64
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

fn fetch_verified_manifest_hash(
    checksums_url: &str,
    sig_url: &str,
    asset_name: &str,
    user_agent: &str,
) -> Result<String, String> {
    if !is_allowed_release_download_url(checksums_url)
        || !is_allowed_release_download_url(sig_url)
    {
        return Err("Checksums URL points outside the official PhaseMiX repository".into());
    }
    let (_s1, _c1, sums_req, sums_status, _, sums_final_url) =
        open_winhttp_get(checksums_url, user_agent, None, 20_000)?;
    if !is_allowed_release_download_url(&sums_final_url) {
        return Err("Checksums download redirected to an untrusted host".into());
    }
    if !(200..300).contains(&sums_status) {
        return Err(format!("Checksums fetch returned HTTP {sums_status}"));
    }
    let manifest_bytes = read_winhttp_body(sums_req.0, MAX_CHECKSUMS_BYTES, "release checksums")?;

    let (_s2, _c2, sig_req, sig_status, _, sig_final_url) =
        open_winhttp_get(sig_url, user_agent, None, 20_000)?;
    if !is_allowed_release_download_url(&sig_final_url) {
        return Err("Signature download redirected to an untrusted host".into());
    }
    if !(200..300).contains(&sig_status) {
        return Err(format!("Signature fetch returned HTTP {sig_status}"));
    }
    let sig_bytes = read_winhttp_body(sig_req.0, MAX_SIG_BYTES, "checksum signature")?;
    let sig_text = std::str::from_utf8(&sig_bytes)
        .map_err(|_| "Checksum signature is not valid UTF-8".to_string())?;

    verify_ed25519_signature(&manifest_bytes, sig_text, UPDATE_SIGNING_PUBLIC_KEY_B64)?;

    let manifest_text = std::str::from_utf8(&manifest_bytes)
        .map_err(|_| "Release checksums manifest is not valid UTF-8".to_string())?;
    parse_checksum_for_asset(manifest_text, asset_name)
        .ok_or_else(|| format!("Signed manifest does not contain a checksum for {asset_name}"))
}

pub fn check_for_update_blocking(current_version: &str) -> Result<UpdateInfo, String> {
    let ua = format!("PhaseMiX/{current_version}");
    let (_sess, _conn, req, status, _, _final_url) = open_winhttp_get(
        LATEST_RELEASE_API,
        &ua,
        Some("application/vnd.github+json"),
        20_000,
    )?;

    if status == 404 {
        return Err("No public release found on GitHub yet".into());
    }
    if status == 403 || status == 429 {
        return Err("GitHub API rate limit reached; try again shortly".into());
    }
    if !(200..300).contains(&status) {
        return Err(format!("GitHub returned HTTP {status}"));
    }

    let raw = read_winhttp_body(req.0, MAX_RELEASE_PAYLOAD_BYTES, "release payload")?;

    let body: serde_json::Value =
        serde_json::from_slice(&raw).map_err(|e| format!("Invalid GitHub release payload: {e}"))?;

    let raw_tag = body
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or(current_version);
    let latest_version = raw_tag.trim().trim_start_matches(['v', 'V']).to_string();
    let release_url = body
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("{REPO_URL}/releases/latest"));
    let notes = body
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let assets = body
        .get("assets")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let chosen = select_installer_asset(assets);
    let (asset_name, download_url, asset_size, sha256_digest) = match chosen {
        Some((name, url, sz, dig)) => (Some(name), Some(url), sz, dig),
        None => (None, None, 0, None),
    };

    let find_asset_url = |target_name: &str| -> Option<String> {
        assets.iter().find_map(|asset| {
            let name = asset.get("name").and_then(|v| v.as_str())?;
            if name.eq_ignore_ascii_case(target_name) {
                let url = asset.get("browser_download_url").and_then(|v| v.as_str())?;
                is_allowed_release_download_url(url).then(|| url.to_string())
            } else {
                None
            }
        })
    };

    Ok(UpdateInfo {
        current_version: current_version.to_string(),
        latest_version: latest_version.clone(),
        update_available: is_newer_version(current_version, &latest_version),
        release_url,
        download_url,
        asset_name,
        asset_size,
        sha256_digest,
        checksums_url: find_asset_url("checksums-sha256.txt"),
        checksums_sig_url: find_asset_url("checksums-sha256.txt.sig"),
        notes,
    })
}

pub fn download_installer_blocking(
    app: &AppHandle,
    app_data_dir: &Path,
    info: &UpdateInfo,
    current_version: &str,
) -> Result<PathBuf, String> {
    let url = info
        .download_url
        .as_deref()
        .filter(|u| is_allowed_release_download_url(u))
        .ok_or_else(|| {
            "Release download URL is missing or points outside the official PhaseMiX GitHub repository"
                .to_string()
        })?;

    let asset_name = info.asset_name.as_deref().unwrap_or("PhaseMiX-Setup.exe");
    let safe_name: String = asset_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();

    let updates_dir = app_data_dir.join("updates");
    fs::create_dir_all(&updates_dir).map_err(|e| e.to_string())?;
    let dest = updates_dir.join(&safe_name);
    let part = updates_dir.join(format!("{safe_name}.part"));

    let ua = format!("PhaseMiX/{current_version}");

    let expected_sha256 = match (info.checksums_url.as_deref(), info.checksums_sig_url.as_deref())
    {
        (Some(sums_url), Some(sig_url)) => {
            Some(fetch_verified_manifest_hash(sums_url, sig_url, asset_name, &ua)?)
        }
        _ => info.sha256_digest.clone(),
    };
    let expected_sha256 = expected_sha256.ok_or_else(|| {
        "Release is missing both a signed checksum manifest and SHA-256 digest; refusing unverified install".to_string()
    })?;

    let (_sess, _conn, req, status, resp_len, final_url) =
        open_winhttp_get(url, &ua, None, 120_000)?;
    if !is_allowed_release_download_url(&final_url) {
        return Err("Installer download redirected to an untrusted host".into());
    }
    if !(200..300).contains(&status) {
        return Err(format!("Installer download returned HTTP {status}"));
    }

    let total_bytes = if resp_len > 0 { resp_len } else { info.asset_size };
    let mut out = File::create(&part).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut first_two = [0u8; 2];
    let mut header_seen: usize = 0;
    let mut last_emit = Instant::now();
    let mut last_tray_bucket: i16 = -1;

    crate::update_tray_download_progress(app, &info.latest_version, "downloading", 0);
    let _ = app.emit(
        "phasemix:update-progress",
        UpdateProgress {
            stage: "downloading".into(),
            downloaded_bytes: 0,
            total_bytes,
            percent: 0,
        },
    );

    let mut chunk = vec![0u8; 32 * 1024];
    loop {
        let mut read: u32 = 0;
        unsafe {
            WinHttpReadData(req.0, chunk.as_mut_ptr().cast(), chunk.len() as u32, &mut read)
                .map_err(|e| format!("Installer download interrupted: {e}"))?;
        }
        if read == 0 {
            break;
        }
        let slice = &chunk[..read as usize];
        for &b in slice {
            if header_seen < 2 {
                first_two[header_seen] = b;
                header_seen += 1;
            } else {
                break;
            }
        }
        out.write_all(slice).map_err(|e| e.to_string())?;
        hasher.update(slice);
        downloaded += read as u64;

        if last_emit.elapsed() >= Duration::from_millis(100) {
            last_emit = Instant::now();
            let pct = if total_bytes > 0 {
                ((downloaded as f64 / total_bytes as f64) * 96.0).min(96.0) as u8
            } else {
                0
            };
            let bucket = (pct / 10) as i16;
            if bucket > last_tray_bucket {
                last_tray_bucket = bucket;
                crate::update_tray_download_progress(app, &info.latest_version, "downloading", pct);
            }
            let _ = app.emit(
                "phasemix:update-progress",
                UpdateProgress {
                    stage: "downloading".into(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    percent: pct,
                },
            );
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);

    crate::update_tray_download_progress(app, &info.latest_version, "verifying", 98);
    let _ = app.emit(
        "phasemix:update-progress",
        UpdateProgress {
            stage: "verifying".into(),
            downloaded_bytes: downloaded,
            total_bytes: total_bytes.max(downloaded),
            percent: 98,
        },
    );

    if downloaded == 0 || (safe_name.to_lowercase().ends_with(".exe") && &first_two != b"MZ") {
        let _ = fs::remove_file(&part);
        return Err("Downloaded file is not a valid Windows installer".into());
    }

    let actual: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if !actual.eq_ignore_ascii_case(&expected_sha256) {
        let _ = fs::remove_file(&part);
        return Err("Installer SHA-256 verification failed".into());
    }

    if dest.exists() {
        let _ = fs::remove_file(&dest);
    }
    fs::rename(&part, &dest).map_err(|e| e.to_string())?;

    crate::update_tray_download_progress(app, &info.latest_version, "launching", 100);
    let _ = app.emit(
        "phasemix:update-progress",
        UpdateProgress {
            stage: "launching".into(),
            downloaded_bytes: downloaded,
            total_bytes: downloaded,
            percent: 100,
        },
    );
    Ok(dest)
}

const INSTALLER_ARGS: [&str; 3] = ["/S", "/UPDATE", "/R"];

pub fn spawn_installer(installer_path: &Path) -> Result<(), String> {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let lower = installer_path.to_string_lossy().to_lowercase();
    if lower.ends_with(".msi") {
        Command::new("msiexec")
            .args(["/i", &installer_path.to_string_lossy(), "/passive"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to launch MSI installer: {e}"))?;
    } else {
        // Tauri NSIS installer: /S silent (per-user install, no UAC), /UPDATE keep config/shortcuts, /R relaunch.
        Command::new(installer_path)
            .args(INSTALLER_ARGS)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to launch setup installer: {e}"))?;
    }
    Ok(())
}

pub fn cleanup_updates_dir(app_data_dir: &Path) {
    let dir = app_data_dir.join("updates");
    if dir.exists() {
        let _ = fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn semver_comparison_handles_multi_digit_and_tags() {
        assert!(is_newer_version("3.7.2", "v3.7.3"));
        assert!(is_newer_version("3.7.9", "v3.7.10"));
        assert!(is_newer_version("3.7.2", "v3.8.0-beta.1"));
        assert!(!is_newer_version("3.7.2", "v3.7.2"));
        assert!(!is_newer_version("3.8.0", "v3.7.9"));
        assert!(!is_newer_version("3.7.2", "invalid"));
    }

    #[test]
    fn installer_selection_prefers_setup_exe_and_parses_sha256() {
        let assets = vec![
            json!({
                "name": "PhaseMiX_3.8.0_x64_en-US.msi",
                "browser_download_url": "https://github.com/kuberbassi/PhaseMiX/releases/download/v3.8.0/PhaseMiX_3.8.0_x64_en-US.msi",
                "size": 5600000
            }),
            json!({
                "name": "PhaseMiX-3.8.0-windows-x64-setup.exe",
                "browser_download_url": "https://github.com/kuberbassi/PhaseMiX/releases/download/v3.8.0/PhaseMiX-3.8.0-windows-x64-setup.exe",
                "size": 2447849,
                "digest": "sha256:ABCDEF123456"
            }),
        ];
        let picked = select_installer_asset(&assets).unwrap();
        assert_eq!(picked.0, "PhaseMiX-3.8.0-windows-x64-setup.exe");
        assert_eq!(picked.2, 2_447_849);
        assert_eq!(picked.3.as_deref(), Some("abcdef123456"));
    }

    #[test]
    fn installer_selection_prefers_standard_windows_x64_name() {
        let assets = vec![
            json!({
                "name": "PhaseMiX-3.8.1-windows-x64.msi",
                "browser_download_url": "https://github.com/kuberbassi/PhaseMiX/releases/download/v3.8.1/PhaseMiX-3.8.1-windows-x64.msi",
                "size": 1
            }),
            json!({
                "name": "PhaseMiX_3.8.1_x64-setup.exe",
                "browser_download_url": "https://github.com/kuberbassi/PhaseMiX/releases/download/v3.8.1/PhaseMiX_3.8.1_x64-setup.exe",
                "size": 2
            }),
            json!({
                "name": "PhaseMiX-3.8.1-windows-x64-setup.exe",
                "browser_download_url": "https://github.com/kuberbassi/PhaseMiX/releases/download/v3.8.1/PhaseMiX-3.8.1-windows-x64-setup.exe",
                "size": 3,
                "digest": "sha256:aa"
            }),
        ];
        let picked = select_installer_asset(&assets).unwrap();
        assert_eq!(picked.0, "PhaseMiX-3.8.1-windows-x64-setup.exe");
        assert_eq!(picked.3.as_deref(), Some("aa"));
    }

    #[test]
    fn installer_selection_falls_back_to_msi() {
        let assets = vec![json!({
            "name": "PhaseMiX-3.8.1-windows-x64.msi",
            "browser_download_url": "https://github.com/kuberbassi/PhaseMiX/releases/download/v3.8.1/PhaseMiX-3.8.1-windows-x64.msi",
            "size": 1
        })];
        assert_eq!(
            select_installer_asset(&assets).unwrap().0,
            "PhaseMiX-3.8.1-windows-x64.msi"
        );
    }

    #[test]
    fn installer_runs_silently_and_relaunches() {
        assert_eq!(INSTALLER_ARGS, ["/S", "/UPDATE", "/R"]);
    }

    #[test]
    fn release_download_url_policy_rejects_untrusted_origins() {
        assert!(is_allowed_release_download_url(
            "https://github.com/kuberbassi/PhaseMiX/releases/download/v3.8.0/PhaseMiX-Setup.exe"
        ));
        assert!(is_allowed_release_download_url(
            "https://objects.githubusercontent.com/github-production-release-asset/123"
        ));
        assert!(is_allowed_release_download_url(
            "https://release-assets.githubusercontent.com/github-production-release-asset/456"
        ));
        assert!(!is_allowed_release_download_url("https://evil.example.com/setup.exe"));
        assert!(!is_allowed_release_download_url(
            "http://github.com/kuberbassi/PhaseMiX/releases/download/v3.8.0/PhaseMiX.exe"
        ));
    }

    #[test]
    fn embedded_ed25519_public_key_has_valid_spki_header() {
        let spki = BASE64_STANDARD
            .decode(UPDATE_SIGNING_PUBLIC_KEY_B64.trim())
            .unwrap();
        assert_eq!(spki.len(), 44);
        assert_eq!(&spki[..12], &ED25519_SPKI_PREFIX);
    }

    #[test]
    fn ed25519_manifest_verification_accepts_valid_and_rejects_tampered() {
        use ring::rand::SystemRandom;
        use ring::signature::{Ed25519KeyPair, KeyPair};

        let rng = SystemRandom::new();
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let mut spki = Vec::with_capacity(44);
        spki.extend_from_slice(&ED25519_SPKI_PREFIX);
        spki.extend_from_slice(kp.public_key().as_ref());
        let pub_b64 = BASE64_STANDARD.encode(&spki);

        let manifest = b"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  PhaseMiX-3.8.7-windows-x64-setup.exe\n";
        let sig_b64 = BASE64_STANDARD.encode(kp.sign(manifest).as_ref());

        assert!(verify_ed25519_signature(manifest, &sig_b64, &pub_b64).is_ok());
        assert!(verify_ed25519_signature(b"tampered", &sig_b64, &pub_b64).is_err());
        assert!(verify_ed25519_signature(manifest, "not-base64!!!", &pub_b64).is_err());
        assert!(
            verify_ed25519_signature(manifest, &sig_b64, UPDATE_SIGNING_PUBLIC_KEY_B64).is_err()
        );
    }

    #[test]
    fn parse_checksum_for_asset_matches_standard_and_binary_mode() {
        let hash = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        let manifest = format!("\n{hash} *PhaseMiX-3.8.7-windows-x64-setup.exe\n");
        assert_eq!(
            parse_checksum_for_asset(&manifest, "PhaseMiX-3.8.7-windows-x64-setup.exe").as_deref(),
            Some(hash)
        );
        assert!(parse_checksum_for_asset(&manifest, "Other.exe").is_none());
    }
}

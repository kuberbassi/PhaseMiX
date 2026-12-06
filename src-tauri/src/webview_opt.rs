//! Windows WebView2 memory target control and multi-process working-set trimming.
//! Leaves audio engine threads and DSP buffers untouched while shedding idle UI/WebView2 RAM.

use std::collections::HashSet;
use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, SetProcessWorkingSetSize, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_SET_QUOTA,
};
use windows_core::Interface;

/// Switches WebView2 renderer to LOW memory usage target while minimized or hidden.
pub fn suspend_for_idle(win: &WebviewWindow) {
    let _ = win.with_webview(|wv| unsafe {
        if let Ok(core) = wv.controller().CoreWebView2()
            && let Ok(core19) = core.cast::<ICoreWebView2_19>()
        {
            let _ = core19.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW);
        }
    });
}

/// Restores WebView2 renderer to NORMAL memory target when window is active.
pub fn resume_for_active(win: &WebviewWindow) {
    let _ = win.with_webview(|wv| unsafe {
        if let Ok(core) = wv.controller().CoreWebView2()
            && let Ok(core19) = core.cast::<ICoreWebView2_19>()
        {
            let _ =
                core19.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL);
        }
    });
}

/// Trims unused working-set pages from PhaseMiX and its WebView2 child process tree.
pub fn trim_process_tree() {
    unsafe {
        let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);

        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return;
        };

        let mut entries: Vec<(u32, u32)> = Vec::with_capacity(256);
        let mut pe = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snap, &mut pe).is_ok() {
            loop {
                entries.push((pe.th32ProcessID, pe.th32ParentProcessID));
                if Process32NextW(snap, &mut pe).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);

        let root_pid = std::process::id();
        let mut owned = HashSet::from([root_pid]);
        for _ in 0..3 {
            let mut added = false;
            for &(pid, ppid) in &entries {
                if owned.contains(&ppid) && owned.insert(pid) {
                    added = true;
                }
            }
            if !added {
                break;
            }
        }

        let access = PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION;
        for pid in owned {
            if pid == root_pid {
                continue;
            }
            if let Ok(proc_handle) = OpenProcess(access, false, pid) {
                let _ = SetProcessWorkingSetSize(proc_handle, usize::MAX, usize::MAX);
                let _ = CloseHandle(proc_handle);
            }
        }
    }
}

<div align="center">

<img src="src-tauri/icons/128x128@2x.png" alt="PhaseMiX" width="84" />

# PhaseMiX

**Route Windows audio to multiple outputs and adjust their timing for more coherent playback.**

![Windows 10 / 11](https://img.shields.io/badge/Windows-10%20%2F%2011-0f1014?style=flat-square&logo=windows&logoColor=white)
![Audio Engine](https://img.shields.io/badge/WASAPI-48%20kHz%20Loopback-181a20?style=flat-square)
![Frontend](https://img.shields.io/badge/UI-React%2019%20%2B%20Three.js-181a20?style=flat-square&logo=react&logoColor=61DAFB)
![Backend](https://img.shields.io/badge/Rust-Tauri%20v2-22c55e?style=flat-square&logo=rust&logoColor=white)
[![Download Latest](https://img.shields.io/github/v/release/kuberbassi/PhaseMiX?style=flat-square&color=22c55e&label=Download)](https://github.com/kuberbassi/PhaseMiX/releases/latest)
![License](https://img.shields.io/badge/License-GPL--3.0--only-181a20?style=flat-square)

<br />

[**Download PhaseMiX-Setup.exe**](https://github.com/kuberbassi/PhaseMiX/releases/latest) · [All Releases](https://github.com/kuberbassi/PhaseMiX/releases)

</div>

---

## The synchronization problem

Independent Windows playback devices have different buffering and latency, and their clocks can drift. PhaseMiX captures Windows audio from a selected loopback device and routes it to multiple outputs. Per-output delay and continuous drift correction help bring those paths closer together; results depend on the devices, room, microphone position and network or Bluetooth conditions. This is not a guarantee of sample-perfect synchronization.

```mermaid
flowchart LR
    CAP["WASAPI loopback capture"] --> RING["Shared audio ring buffer"]
    RING --> P["Primary output: delay and DSP"]
    RING --> B["Built-in output: delay and DSP"]
    RING --> X["Optional output: delay and DSP"]
    P --> OUT["Output devices"]
    B --> OUT
    X --> OUT
```

Capture writes audio to a shared four-second ring buffer. Output threads read at independent positions with a timing cushion, per-device delay and drift correction. Per-output processing includes EQ, filtering, phase, gain and channel controls; master controls and PeakGuard limit output separately. Device buffering and Bluetooth delay still affect the result.

### Microphone calibration

With routing active and both outputs assigned, Auto-Align plays two calibration chirps through each output and records the default microphone. A quadrature matched filter estimates the four arrivals. The engine checks signal-to-noise and agreement between the two delay estimates before averaging and clamping the result to 0–450 ms, then saves the delay setting. Noise, echoes, speaker placement and microphone response can cause failure or an inaccurate estimate; retry in a quiet room and verify by listening.

### Desktop resource use

The tray mode defers the main WebView until needed. The app also reduces WebView memory pressure and pauses visual activity when minimized. Resource usage depends on the machine and active devices; no reproducible benchmark is published. To measure it, record the Windows Task Manager process tree after the same startup and idle period, then compare tray-only, visible and active-routing states on the same machine and build.

---

## Quick Setup

| Step | Action | Why |
| :--- | :--- | :--- |
| **1. Virtual Cable** | Install [**VB-Audio Virtual Cable**](https://vb-audio.com/Cable/) (`Run as admin` -> `Install Driver`) | Captures all Windows audio cleanly without launcher resets |
| **2. Windows Sound** | Set **Default Playback** -> `CABLE Input`<br/>Keep **Default Mic** -> your real laptop/USB mic | Keeps Bluetooth in stereo `A2DP` (never drops to `16 kHz` Hands-Free) |
| **3. Launch & Sync** | Open **PhaseMiX** -> pick **Primary + Built-in** -> click **Auto-Align Delay via Mic** | Estimates relative delay (`0–450 ms`) and applies compensation |

> **Tip:** Prefer wired zero-lag? Hit **Wired AUX** (`0 ms`) or switch back to **Bluetooth** (`~224 ms` / mic-saved delay) in one click.

---

## What You Get

| Module | Highlights |
| :--- | :--- |
| **4.2 / 5.2 Routing** | **Primary 2.2** (full bass + satellites) + **Built-in 2.0** (near-field vocals & air) + optional **3rd Speaker** |
| **Smart Delay & Sync** | `0–450 ms` per-channel delay (`±2 ms` steps), auto BT drift lock (`±400 ppm`), saved across presets |
| **Per-Speaker Studio EQ** | `20 Hz – 20 kHz` real-time curve, `110 Hz / 1 kHz / 4.5 kHz` (`±12 dB`), `HPF / LPF`, `180°` phase flip |
| **Bluetooth Gain Match** | Custom `wireless_master_gain` curve matches raw BT loudness to Realtek/Dolby laptop speakers |
| **Ear-Safe Protection** | Master cap (`15–200%`), hold-release **PeakGuard** (`-3 dB` day / `-15 dB` night), Windows volume pin |
| **3D Soundstage & UI** | Interactive Three.js room (`Click` to solo), responsive down to `720×560`, Compact dock mode |
| **Lightweight Tray Core** | `[X]` unloads WebView2 (deferred tray core), pauses GPU/IPC on minimize, `ICoreWebView2_19` trim |
| **Native Auto-Updater** | Checks GitHub Releases via `WinHTTP`, verifies **SHA-256**, installs silently (`/P /UPDATE /R`) |

---

## Tray Controls & Hotkeys

| Input | Action |
| :--- | :--- |
| **Single Click Tray** *(Left or Right)* | Open tray menu (`Presets`, `Mute`, `Start with Windows`, `Auto-Update`, `Version`, `GitHub Repo`) |
| **Double Click Tray** | Open / restore **PhaseMiX Full-Screen (Maximized)** |
| `Ctrl + Alt + M` | Mute / Unmute All |
| `Ctrl + Alt + P` | Cycle Sound Presets |
| `Ctrl + Alt + N` | Toggle **Night Ear-Safe** (`-15 dB` ceiling) |

---

## Position Presets

| Preset | Vibe | Best For |
| :--- | :--- | :--- |
| **Desk 4.2 Full Range** | Balanced 2.2 bass + `210 Hz–20 kHz` near-field vocals | Everyday listening |
| **Cinema 4.2 Dialogue** | Wide `132%` stage + deep subs + locked center voice | Movies & shows |
| **Wide Room 4.2 Music** | Punchy `+3.5 dB` dual subs + sparkling air | Music across the room |
| **Night Ear-Safe** | Tamed bass (`-4.5 dB`), `60%` max cap, `-15 dB` PeakGuard | Late-night sessions |
| **Offset Desk 4.2** | Shifts L/R balance (`+16`) for off-center speaker desks | Asymmetric setups |
| **Pure Flat 4.2** | `0 dB` flat response (`180 Hz` sub-guard) | Neutral reference |

---

## Auto-Align Calibration Flow

```mermaid
sequenceDiagram
    participant App as PhaseMiX
    participant BT as Bluetooth / Primary
    participant PC as Built-in / Wired
    participant Mic as Default Mic

    App->>BT: 2x Log Chirps (600 Hz -> 3.4 kHz)
    App->>PC: 2x Log Chirps (600 Hz -> 3.4 kHz)
    Mic-->>App: Quadrature Matched Filter (SNR >= 4.0)
    Note over App: Pairs must match within <= 18 ms -> apply estimated 0-450 ms delay
```

- **Works for music, video & general media:** Built with a `125 ms` buffer cushion + BT latency (`~180–250 ms`), so use **Wired AUX** (`0 ms`) for rhythm/competitive gaming.
- **Two Bluetooth speakers?** Windows adapters handle one stereo `A2DP` stream best — use a **USB Bluetooth Transmitter dongle** for a 2nd wireless speaker and align with **Sync Click**.

---

<details>
<summary><b>Under the Hood · Architecture & Tech Stack</b></summary>

<br />

| Layer | Implementation | Key Numbers |
| :--- | :--- | :--- |
| **Capture (`WASAPI`)** | `EventsShared` loopback (`PollingShared` fallback), `timeBeginPeriod(1)` | `48 kHz` stereo `f32`, `80 ms` capture buffer, `20 ms` media-key bridge |
| **Ring & Sync (`Rust`)** | `4 s` (`192,000`-frame) lockless `SharedRing`, `Pro Audio` threads | `125 ms` cushion, `70 ms` BT / `35 ms` wired slack, `±400 ppm` Catmull-Rom drift sync |
| **DSP (`src-tauri/src/dsp.rs`)** | Direct Form II biquads, perceptual curve, hold-release `PeakGuard` | Windows curve (`Wired`), `(v/60)^0.80` (`BT`), `ISimpleAudioVolume` unity |
| **Shell (`Tauri v2`)** | Deferred `--tray` boot, `ICoreWebView2_19` `LOW` target + `SetProcessWorkingSetSize` | `40 MiB` WebView2 cache cap, `60 Hz` meters (paused when minimized), `WinHTTP` + `SHA-256` updater |
| **Frontend** | React 19 · TypeScript · Tailwind v4 · Three.js · Phosphor Icons | Container-responsive (`720×560` min), WebGL Aurora, 3D stage orbit |

Config saves to `%APPDATA%\PhaseMiX\config.json` and updates stage cleanly inside `%APPDATA%\PhaseMiX\updates\`.

</details>

---

## Build or Run Locally

Requires **Node.js 18+**, **Rust (Cargo)**, and **Windows Tauri v2 prerequisites** (MSVC Build Tools + WebView2).

```powershell
git clone https://github.com/kuberbassi/PhaseMiX.git
cd PhaseMiX
npm --prefix frontend install

# Dev mode
.\frontend\node_modules\.bin\tauri dev

# Production NSIS installer
.\frontend\node_modules\.bin\tauri build --bundles nsis
```

---

<div align="center">
Released under the <a href="LICENSE">GPL-3.0-only</a> · Free to use, mod, and share.
</div>


Copyright © 2026 kuberbassi. Original project source code is licensed under the [GNU General Public License v3.0 only](LICENSE). Third-party components and assets retain their own licenses and notices.


## Code signing policy

See [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md) for signing status, team roles, privacy policy, and verification details. Windows installers are currently unsigned and verified with SHA-256 checksums and GitHub Artifact Attestations (free SignPath Foundation signing deferred until broader community visibility).

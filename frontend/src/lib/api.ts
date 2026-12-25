import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  DevicesResponse,
  Meters,
  MixerState,
  Role,
  StatusPayload,
  Telemetry,
  UpdateInfo,
  UpdateProgress,
} from "@/types/mixer";

export interface FastMetersResponse {
  running: boolean;
  meters: Meters;
  telemetry: Telemetry;
  master_vol: number;
  master_mute: boolean;
}

export interface CalibrationResult {
  ok: boolean;
  measured_ms: number;
  confidence: number;
  message: string;
  status: StatusPayload;
}

export interface ProfileIoResult {
  ok: boolean;
  cancelled?: boolean;
  path?: string;
  status?: StatusPayload;
}

export interface ToastEvent {
  text: string;
  tone?: "info" | "success" | "warn";
}

export const IS_TAURI =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function req<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const mixerApi = {
  getDevices: () =>
    IS_TAURI ? invoke<DevicesResponse>("get_devices") : req<DevicesResponse>("/api/devices"),
  setDevices: (payload: { input_id: string; intex_id: string; boat_id: string; laptop_id: string }) =>
    IS_TAURI
      ? invoke<StatusPayload>("set_devices", { selected: payload })
      : req<StatusPayload>("/api/devices", "POST", payload),
  getState: () =>
    IS_TAURI ? invoke<StatusPayload>("get_state") : req<StatusPayload>("/api/state"),
  getMeters: () =>
    IS_TAURI ? invoke<FastMetersResponse>("get_meters") : req<FastMetersResponse>("/api/meters"),
  updateMixer: (patch: Partial<MixerState>) =>
    IS_TAURI
      ? invoke<{ ok: boolean; mixer: MixerState }>("update_mixer", { patch })
      : req<{ ok: boolean; mixer: MixerState }>("/api/mixer", "POST", patch),
  startEngine: () =>
    IS_TAURI ? invoke<StatusPayload>("start_engine") : req<StatusPayload>("/api/start", "POST", {}),
  stopEngine: () =>
    IS_TAURI ? invoke<StatusPayload>("stop_engine") : req<StatusPayload>("/api/stop", "POST", {}),
  boostCapture: () =>
    IS_TAURI ? invoke<StatusPayload>("boost_capture") : req<StatusPayload>("/api/boost_capture", "POST", {}),
  setWinVol: (role: Role, volume_pct: number) =>
    IS_TAURI
      ? invoke<StatusPayload>("set_win_vol", { role, volume_pct })
      : req<StatusPayload>("/api/set_win_vol", "POST", { role, volume_pct }),
  pinWinVol: (role: Role, pin: boolean) =>
    IS_TAURI
      ? invoke<StatusPayload>("pin_win_vol", { role, pin })
      : req<StatusPayload>("/api/pin_win_vol", "POST", { role, pin }),
  openSoundSettings: () =>
    IS_TAURI ? invoke<{ ok: boolean }>("open_sound_settings") : req<{ ok: boolean }>("/api/open_sound_settings", "POST", {}),
  getAutostart: () =>
    IS_TAURI ? invoke<boolean>("get_autostart") : Promise.resolve(false),
  setAutostart: (enabled: boolean) =>
    IS_TAURI ? invoke<boolean>("set_autostart", { enabled }) : Promise.resolve(false),
  getAppVersion: () =>
    IS_TAURI ? invoke<string>("get_app_version") : Promise.resolve("3.8.0"),
  getAutoUpdate: () =>
    IS_TAURI ? invoke<boolean>("get_auto_update") : Promise.resolve(true),
  setAutoUpdate: (enabled: boolean) =>
    IS_TAURI ? invoke<boolean>("set_auto_update", { enabled }) : Promise.resolve(enabled),
  getCachedUpdate: () =>
    IS_TAURI ? invoke<UpdateInfo | null>("get_cached_update") : Promise.resolve(null),
  checkForUpdate: () =>
    IS_TAURI
      ? invoke<UpdateInfo>("check_for_update")
      : Promise.resolve<UpdateInfo>({
          currentVersion: "3.8.0",
          latestVersion: "3.8.0",
          updateAvailable: false,
          releaseUrl: "https://github.com/kuberbassi/PhaseMiX/releases",
          assetSize: 0,
          notes: "",
        }),
  installUpdate: () =>
    IS_TAURI ? invoke<void>("install_update") : Promise.resolve(),
  openExternalUrl: (url: string) =>
    IS_TAURI
      ? invoke<void>("open_external_url", { url })
      : Promise.resolve().then(() => {
          window.open(url, "_blank", "noopener,noreferrer");
        }),
  calibrateSyncDelay: () =>
    IS_TAURI
      ? invoke<CalibrationResult>("calibrate_sync_delay")
      : req<CalibrationResult>("/api/calibrate_delay", "POST", {}),
  exportProfile: () =>
    IS_TAURI
      ? invoke<ProfileIoResult>("export_profile")
      : Promise.resolve<ProfileIoResult>({ ok: false, cancelled: true }),
  importProfile: () =>
    IS_TAURI
      ? invoke<ProfileIoResult>("import_profile")
      : Promise.resolve<ProfileIoResult>({ ok: false, cancelled: true }),
  resetFactory: () =>
    IS_TAURI ? invoke<StatusPayload>("reset_factory") : req<StatusPayload>("/api/reset_factory", "POST", {}),
};

export async function subscribeMetersEvent(
  onData: (ev: FastMetersResponse) => void
): Promise<() => void> {
  if (!IS_TAURI) return () => {};
  return await listen<FastMetersResponse>("phasemix:meters", (event) => {
    onData(event.payload);
  });
}

export async function subscribeMixerEvent(
  onMixer: (mixer: MixerState) => void
): Promise<() => void> {
  if (!IS_TAURI) return () => {};
  return await listen<MixerState>("phasemix:mixer", (event) => {
    onMixer(event.payload);
  });
}

export async function subscribeDevicesEvent(
  onDevices: (devices: DevicesResponse) => void
): Promise<() => void> {
  if (!IS_TAURI) return () => {};
  return await listen<DevicesResponse>("phasemix:devices", (event) => {
    onDevices(event.payload);
  });
}

export async function subscribeToastEvent(
  onToast: (toast: ToastEvent) => void
): Promise<() => void> {
  if (!IS_TAURI) return () => {};
  return await listen<ToastEvent>("phasemix:toast", (event) => {
    onToast(event.payload);
  });
}

export async function subscribeMinimizedEvent(
  onMinimized: (minimized: boolean) => void
): Promise<() => void> {
  if (!IS_TAURI) return () => {};
  return await listen<boolean>("phasemix:minimized", (event) => {
    onMinimized(Boolean(event.payload));
  });
}

export async function subscribeAutostartEvent(
  onAutostart: (enabled: boolean) => void
): Promise<() => void> {
  if (!IS_TAURI) return () => {};
  return await listen<boolean>("phasemix:autostart", (event) => {
    onAutostart(Boolean(event.payload));
  });
}

export async function subscribeAutoUpdateEvent(
  onAutoUpdate: (enabled: boolean) => void
): Promise<() => void> {
  if (!IS_TAURI) return () => {};
  return await listen<boolean>("phasemix:auto-update", (event) => {
    onAutoUpdate(Boolean(event.payload));
  });
}

export async function subscribeUpdateAvailableEvent(
  onUpdate: (info: UpdateInfo) => void
): Promise<() => void> {
  if (!IS_TAURI) return () => {};
  return await listen<UpdateInfo>("phasemix:update-available", (event) => {
    onUpdate(event.payload);
  });
}

export async function subscribeUpdateProgressEvent(
  onProgress: (progress: UpdateProgress) => void
): Promise<() => void> {
  if (!IS_TAURI) return () => {};
  return await listen<UpdateProgress>("phasemix:update-progress", (event) => {
    onProgress(event.payload);
  });
}

export async function subscribeUpdateErrorEvent(
  onError: (message: string) => void
): Promise<() => void> {
  if (!IS_TAURI) return () => {};
  return await listen<string>("phasemix:update-error", (event) => {
    onError(String(event.payload || "Update failed"));
  });
}

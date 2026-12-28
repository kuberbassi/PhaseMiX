import { memo, useEffect, useState } from "react";
import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  ArrowsLeftRight,
  CheckCircle,
  Copyright,
  DownloadSimple,
  EnvelopeSimple,
  GithubLogo,
  Globe,
  Keyboard,
  LinkSimple,
  Metronome,
  Microphone,
  Stop,
  UploadSimple,
  Waveform,
} from "@phosphor-icons/react";
import CometDial from "@/components/CometDial";
import SquishSwitch from "@/components/SquishSwitch";
import WarmTooltip from "@/components/WarmTooltip";
import type { MixerState, UpdateInfo, UpdateProgress } from "@/types/mixer";

interface SystemProtectionDrawerProps {
  mixer: MixerState;
  autostart: boolean;
  appVersion: string;
  autoUpdate: boolean;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  installingUpdate: boolean;
  updateProgress: UpdateProgress | null;
  updateError: string | null;
  calibrating: boolean;
  calStatus: string | null;
  calError: boolean;
  onPatch: (patch: Partial<MixerState>) => void;
  onToggleAutostart: (enabled: boolean) => void;
  onToggleAutoUpdate: (enabled: boolean) => void;
  onCheckUpdate: () => void;
  onInstallUpdate: () => void;
  onOpenReleasePage: (url: string) => void;
  onAutoCalibrate: () => void;
  onExportProfile: () => void;
  onImportProfile: () => void;
  onResetFactory: () => void;
}

export const SystemProtectionDrawer = memo(function SystemProtectionDrawer({
  mixer,
  autostart,
  appVersion,
  autoUpdate,
  updateInfo,
  checkingUpdate,
  installingUpdate,
  updateProgress,
  updateError,
  calibrating,
  calStatus,
  calError,
  onPatch,
  onToggleAutostart,
  onToggleAutoUpdate,
  onCheckUpdate,
  onInstallUpdate,
  onOpenReleasePage,
  onAutoCalibrate,
  onExportProfile,
  onImportProfile,
  onResetFactory,
}: SystemProtectionDrawerProps) {
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (!confirmReset) return;
    const t = window.setTimeout(() => setConfirmReset(false), 3200);
    return () => window.clearTimeout(t);
  }, [confirmReset]);

  const handleResetClick = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    onResetFactory();
  };

  const activeTest = mixer.test_mode !== "off";

  return (
    <div className="@container rounded-b-2xl border-t border-white/[0.06] bg-[#16181d] px-3.5 py-4 sm:px-4">
      <div className="grid grid-cols-1 gap-3.5 @[740px]:grid-cols-12">
        {/* LEFT CARD: EAR-SAFE PROTECTION & SYSTEM CONTROLS */}
        <div className="@container flex min-w-0 flex-col justify-between gap-3 overflow-hidden rounded-xl border border-white/[0.05] bg-[#121317] p-3.5 @[740px]:col-span-6">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-zinc-200">Ear-Safe Protection</div>
              <div className="mt-0.5 text-[11px] text-zinc-500">
                Master volume cap &amp; transparent transient ceiling.
              </div>
            </div>
            <span
              className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${
                mixer.protection_enabled
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-300"
              }`}
            >
              {mixer.protection_enabled
                ? `${mixer.protection_max_master}% • ${mixer.protection_ceiling_db} dB`
                : "Bypassed"}
            </span>
          </div>

          <div className="grid grid-cols-2 items-center gap-2 rounded-xl border border-white/[0.04] bg-[#16181e]/75 px-2.5 py-3">
            <div className="flex flex-col items-center gap-1.5">
              <CometDial
                value={mixer.protection_max_master}
                min={15}
                max={200}
                step={5}
                unit="%"
                label="Max Master Cap"
                size={82}
                thickness={7}
                speed={45}
                cometReach={100}
                accent="#f4f5f7"
                ink="#a1a1aa"
                disabled={!mixer.protection_enabled}
                onChange={(v) => onPatch({ protection_max_master: v })}
              />
              <div className="text-center">
                <div className="text-[11px] font-medium leading-tight text-zinc-200">Max Master Cap</div>
                <div className="text-[10px] leading-tight text-zinc-500">Hard ceiling</div>
              </div>
            </div>
            <div className="flex flex-col items-center gap-1.5 border-l border-white/[0.05] pl-2">
              <CometDial
                value={mixer.protection_ceiling_db}
                min={-24}
                max={-1}
                step={1}
                unit="dB"
                label="Peak Limiter Ceiling"
                size={82}
                thickness={7}
                speed={45}
                cometReach={100}
                accent="#f4f5f7"
                ink="#a1a1aa"
                disabled={!mixer.protection_enabled}
                onChange={(v) => onPatch({ protection_ceiling_db: v })}
              />
              <div className="text-center">
                <div className="text-[11px] font-medium leading-tight text-zinc-200">Spike Ceiling</div>
                <div className="text-[10px] leading-tight text-zinc-500">Hold limiter</div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 @[320px]:grid-cols-3">
            <div className="flex items-center justify-between gap-1.5 rounded-lg border border-white/[0.05] bg-[#16181e] px-2 py-2">
              <span className="truncate text-[11px] font-medium text-zinc-300">Ear-Safe</span>
              <SquishSwitch
                checked={mixer.protection_enabled}
                width={34}
                height={19}
                trackColor="#2e3139"
                trackOnColor="#22c55e"
                onChange={(c) => onPatch({ protection_enabled: c })}
              />
            </div>

            <WarmTooltip
              className="w-full"
              content="Launch PhaseMiX silently in the system tray at Windows login"
              surfaceColor="#242730"
              inkColor="#f4f5f7"
              size="sm"
            >
              <div className="flex w-full items-center justify-between gap-1.5 rounded-lg border border-white/[0.05] bg-[#16181e] px-2 py-2">
                <span className="truncate text-[11px] font-medium text-zinc-300">Tray Boot</span>
                <SquishSwitch
                  checked={autostart}
                  width={34}
                  height={19}
                  trackColor="#2e3139"
                  trackOnColor="#22c55e"
                  onChange={onToggleAutostart}
                />
              </div>
            </WarmTooltip>

            <div className="flex items-center justify-between gap-1.5 rounded-lg border border-white/[0.05] bg-[#16181e] px-2 py-2">
              <span className="truncate text-[11px] font-medium text-zinc-300">Mute All</span>
              <SquishSwitch
                checked={mixer.master_mute}
                width={34}
                height={19}
                trackColor="#2e3139"
                trackOnColor="#ef4444"
                onChange={(c) => onPatch({ master_mute: c })}
              />
            </div>
          </div>
        </div>

        {/* RIGHT CARD: SYNC & LATENCY CHECK */}
        <div className="flex min-w-0 flex-col justify-between gap-3 overflow-hidden rounded-xl border border-white/[0.05] bg-[#121317] p-3.5 @[740px]:col-span-6">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-zinc-200">Sync &amp; Latency Check</div>
              <div className="mt-0.5 text-[11px] text-zinc-500">
                Measure Bluetooth vs Built-in delay via mic, or tune by ear.
              </div>
            </div>
            {(calStatus || mixer.calibrated_delay_ms != null) && (
              <span
                className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${
                  calStatus && calError
                    ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                }`}
                title={
                  calStatus ??
                  `Retained mic calibration: ${mixer.calibrated_delay_ms} ms (kept across presets)`
                }
              >
                {mixer.calibrated_delay_ms != null && !calError
                  ? `Saved ${mixer.calibrated_delay_ms} ms`
                  : "Attention"}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-2 rounded-xl border border-white/[0.04] bg-[#16181e]/75 p-2.5">
            <WarmTooltip
              className="w-full"
              content="Plays short Bluetooth & Built-in frequency chirps and aligns delay automatically"
              surfaceColor="#242730"
              inkColor="#f4f5f7"
              size="sm"
            >
              <button
                type="button"
                disabled={calibrating}
                onClick={onAutoCalibrate}
                className={`inline-flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  calibrating
                    ? "cursor-wait border-emerald-500/40 bg-emerald-500/15 text-emerald-300 animate-pulse"
                    : "border-white/15 bg-white/[0.08] text-white hover:bg-white/[0.14]"
                }`}
              >
                <Microphone size={14} weight={calibrating ? "fill" : "regular"} />
                {calibrating ? "Measuring BT vs Laptop (3 s)..." : "Auto-Align Delay via Mic"}
              </button>
            </WarmTooltip>

            {(calStatus || mixer.calibrated_delay_ms != null) && (
              <div
                className={`truncate rounded-lg px-2.5 py-1.5 text-[11px] font-medium ${
                  calStatus && calError
                    ? "bg-rose-500/10 text-rose-300"
                    : "bg-emerald-500/10 text-emerald-300"
                }`}
              >
                {calStatus ?? `Saved mic calibration: ${mixer.calibrated_delay_ms} ms (kept across presets)`}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2 rounded-xl border border-white/[0.04] bg-[#16181e]/75 p-2.5">
            <div className="flex items-center justify-between px-0.5 text-[10.5px]">
              <span className="font-medium text-zinc-400">Ear-Tuning Test Tones</span>
              <span
                className={`font-mono ${
                  activeTest ? "text-emerald-300" : "text-zinc-500"
                }`}
              >
                {activeTest ? `ACTIVE: ${mixer.test_mode.toUpperCase()}` : "Idle"}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {[
                { id: "click", label: "Sync Click", tip: "Play crisp 2-ms impulse click across active speakers to dial out delay", icon: <Metronome size={14} /> },
                { id: "chirp", label: "Bass + Vocal", tip: "Sweep punchy sub-bass and spoken midrange across 4.2 speakers", icon: <Waveform size={14} /> },
                { id: "lr", label: "L / C / R", tip: "Alternating stereo cue to verify left, center, and right imaging", icon: <ArrowsLeftRight size={14} /> },
                { id: "off", label: "Stop Test", tip: "Stop active test signal and return to live audio", icon: <Stop size={14} /> },
              ].map((btn) => {
                const isStop = btn.id === "off";
                const active = mixer.test_mode === btn.id && !isStop;
                return (
                  <WarmTooltip
                    key={btn.id}
                    className="w-full"
                    content={btn.tip}
                    surfaceColor="#242730"
                    inkColor="#f4f5f7"
                    size="sm"
                  >
                    <button
                      type="button"
                      onClick={() => onPatch({ test_mode: btn.id as MixerState["test_mode"] })}
                      className={`inline-flex w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition ${
                        active
                          ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                          : isStop && activeTest
                            ? "border-rose-500/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                            : isStop
                              ? "border-white/[0.05] bg-[#191b22] text-zinc-500 hover:bg-[#22252e] hover:text-zinc-300"
                              : "border-white/[0.06] bg-[#22242b] text-zinc-300 hover:bg-[#2b2e37] hover:text-white"
                      }`}
                    >
                      {btn.icon}
                      {btn.label}
                    </button>
                  </WarmTooltip>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-white/[0.06] pt-3">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
          <Keyboard size={14} className="text-zinc-500" />
          <span className="text-zinc-500">Hotkeys:</span>
          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
            Ctrl+Alt+M
          </span>
          <span className="text-zinc-500">Mute</span>
          <span className="text-zinc-600">·</span>
          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
            Ctrl+Alt+P
          </span>
          <span className="text-zinc-500">Cycle</span>
          <span className="text-zinc-600">·</span>
          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
            Ctrl+Alt+N
          </span>
          <span className="text-zinc-500">Night Safe</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <WarmTooltip
            content="Save your tuning, delays & device mapping as a shareable .json file"
            surfaceColor="#242730"
            inkColor="#f4f5f7"
            size="sm"
          >
            <button
              type="button"
              onClick={onExportProfile}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#1e2027] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-[#292c36]"
            >
              <DownloadSimple size={13} />
              Export .json
            </button>
          </WarmTooltip>

          <WarmTooltip
            content="Load a saved .json PhaseMiX profile (Ear-Safe caps are enforced on import)"
            surfaceColor="#242730"
            inkColor="#f4f5f7"
            size="sm"
          >
            <button
              type="button"
              onClick={onImportProfile}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#1e2027] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-[#292c36]"
            >
              <UploadSimple size={13} />
              Import .json
            </button>
          </WarmTooltip>

          <WarmTooltip
            content="Restore factory 4.2 defaults (Desk 4.2 Full Range, Ear-Safe on)"
            surfaceColor="#242730"
            inkColor="#f4f5f7"
            size="sm"
          >
            <button
              type="button"
              onClick={handleResetClick}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                confirmReset
                  ? "border-amber-500/45 bg-amber-500/15 text-amber-200"
                  : "border-white/[0.07] bg-[#1e2027] text-zinc-300 hover:bg-[#292c36]"
              }`}
            >
              <ArrowCounterClockwise size={13} />
              {confirmReset ? "Click Again to Reset" : "Reset Factory"}
            </button>
          </WarmTooltip>
        </div>
      </div>

      {/* SOFTWARE UPDATES & VERSION BAR */}
      <div className="mt-3 flex flex-col gap-2 rounded-xl border border-white/[0.05] bg-[#121317] px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border border-white/[0.07] bg-[#191b22] px-2 py-0.5 font-mono text-[10.5px] font-medium text-zinc-200">
              v{appVersion}
            </span>
            {updateInfo?.updateAvailable ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-medium text-emerald-300">
                <CheckCircle size={12} weight="fill" />
                v{updateInfo.latestVersion} available
              </span>
            ) : updateInfo ? (
              <span className="text-[11px] text-zinc-500">Up to date</span>
            ) : (
              <span className="text-[11px] text-zinc-500">GitHub Releases Auto-Updater</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <WarmTooltip
              content="Automatically check & apply verified GitHub Release updates"
              surfaceColor="#242730"
              inkColor="#f4f5f7"
              size="sm"
            >
              <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.05] bg-[#16181e] px-2 py-1">
                <span className="text-[11px] font-medium text-zinc-300">Auto-Update</span>
                <SquishSwitch
                  checked={autoUpdate}
                  width={32}
                  height={18}
                  trackColor="#2e3139"
                  trackOnColor="#22c55e"
                  onChange={onToggleAutoUpdate}
                />
              </div>
            </WarmTooltip>

            {updateInfo?.updateAvailable ? (
              <button
                type="button"
                disabled={installingUpdate}
                onClick={onInstallUpdate}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/30 disabled:cursor-wait disabled:opacity-65"
              >
                <DownloadSimple size={13} />
                {installingUpdate
                  ? updateProgress
                    ? `${updateProgress.stage === "verifying" ? "Verifying" : updateProgress.stage === "launching" ? "Launching" : "Downloading"} ${updateProgress.percent}%`
                    : "Preparing..."
                  : `Install v${updateInfo.latestVersion}`}
              </button>
            ) : (
              <button
                type="button"
                disabled={checkingUpdate || installingUpdate}
                onClick={onCheckUpdate}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#1e2027] px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-[#292c36] disabled:cursor-wait disabled:opacity-60"
              >
                <ArrowsClockwise size={13} className={checkingUpdate ? "animate-spin" : ""} />
                {checkingUpdate ? "Checking..." : "Check for Updates"}
              </button>
            )}

            <WarmTooltip
              content="Open PhaseMiX releases on GitHub"
              surfaceColor="#242730"
              inkColor="#f4f5f7"
              size="sm"
            >
              <button
                type="button"
                onClick={() =>
                  onOpenReleasePage(
                    updateInfo?.releaseUrl ?? "https://github.com/kuberbassi/PhaseMiX/releases"
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#1e2027] px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-[#292c36] hover:text-white"
              >
                <LinkSimple size={12} />
                Releases
              </button>
            </WarmTooltip>
          </div>
        </div>

        {installingUpdate && updateProgress && (
          <div className="flex flex-col gap-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-emerald-400 transition-[width] duration-200"
                style={{ width: `${Math.min(100, Math.max(4, updateProgress.percent))}%` }}
              />
            </div>
          </div>
        )}

        {updateError && (
          <div className="rounded-lg bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-300">
            {updateError}
          </div>
        )}

        {!installingUpdate && updateInfo?.updateAvailable && updateInfo.notes && (
          <div className="line-clamp-2 rounded-lg border border-white/[0.04] bg-[#16181e]/75 px-2.5 py-1.5 text-[11px] leading-relaxed text-zinc-400">
            {updateInfo.notes}
          </div>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-2.5">
          <button
            type="button"
            onClick={() => onOpenReleasePage("https://kuberbassi.com")}
            title="kuberbassi.com"
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-400 transition hover:text-zinc-100"
          >
            <Copyright size={13} className="text-zinc-500" />
            <span>Kuber Bassi</span>
          </button>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenReleasePage("https://phasemix.kuberbassi.com/")}
              aria-label="PhaseMiX website"
              title="phasemix.kuberbassi.com"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.07] bg-[#1e2027] text-zinc-400 transition hover:bg-[#292c36] hover:text-white"
            >
              <Globe size={14} weight="duotone" />
            </button>
            <button
              type="button"
              onClick={() => onOpenReleasePage("https://github.com/kuberbassi/PhaseMiX")}
              aria-label="PhaseMiX on GitHub"
              title="GitHub"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.07] bg-[#1e2027] text-zinc-400 transition hover:bg-[#292c36] hover:text-white"
            >
              <GithubLogo size={14} weight="fill" />
            </button>
            <button
              type="button"
              onClick={() => onOpenReleasePage("mailto:me@kuberbassi.com")}
              aria-label="Email me@kuberbassi.com"
              title="me@kuberbassi.com"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/[0.07] bg-[#1e2027] text-zinc-400 transition hover:bg-[#292c36] hover:text-white"
            >
              <EnvelopeSimple size={14} weight="fill" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});

export default SystemProtectionDrawer;

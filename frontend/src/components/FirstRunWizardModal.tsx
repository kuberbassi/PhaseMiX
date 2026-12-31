import { memo, useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowUpRight,
  CheckCircle,
  Metronome,
  Microphone,
  Plugs,
  SpeakerHigh,
  X,
} from "@phosphor-icons/react";
import GlideSelect, { type GlideSelectOption } from "@/components/GlideSelect";
import type { StatusPayload } from "@/types/mixer";

interface FirstRunWizardModalProps {
  open: boolean;
  hasVirtualCable: boolean;
  selected: StatusPayload["selected"];
  inputOptions: GlideSelectOption[];
  outputOptions: GlideSelectOption[];
  calibratedDelayMs: number | null | undefined;
  calibrating: boolean;
  onClose: (dismissFuture: boolean) => void;
  onSelectDevice: (key: keyof StatusPayload["selected"], value: string) => void;
  onOpenExternal: (url: string) => void;
  onAutoCalibrate: () => void;
  onTestClick: () => void;
}

export const FirstRunWizardModal = memo(function FirstRunWizardModal({
  open,
  hasVirtualCable,
  selected,
  inputOptions,
  outputOptions,
  calibratedDelayMs,
  calibrating,
  onClose,
  onSelectDevice,
  onOpenExternal,
  onAutoCalibrate,
  onTestClick,
}: FirstRunWizardModalProps) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const step1Done = hasVirtualCable || Boolean(selected.input_id);
  const step2Done = Boolean(selected.intex_id && selected.laptop_id);
  const step3Done = calibratedDelayMs != null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) onClose(true);
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pm-wizard-title"
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-[540px] rounded-3xl border border-white/[0.11] bg-[#181a20] p-5 shadow-[0_30px_90px_rgba(0,0,0,0.82)] sm:p-6"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id="pm-wizard-title" className="text-base font-semibold text-zinc-100">
                  Quick Setup Guide
                </h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  Three steps to route and align any speakers on Windows.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onClose(true)}
                aria-label="Close setup guide"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
              >
                <X size={15} weight="bold" />
              </button>
            </div>

            <div className="flex flex-col gap-2.5">
              {/* Step 1: Virtual Cable */}
              <div
                className={`rounded-2xl border p-3.5 transition ${
                  step1Done
                    ? "border-emerald-500/25 bg-emerald-500/[0.05]"
                    : "border-white/[0.07] bg-[#13151a]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {step1Done ? (
                      <CheckCircle size={16} weight="fill" className="text-emerald-400" />
                    ) : (
                      <Plugs size={16} className="text-zinc-300" />
                    )}
                    <span className="text-xs font-semibold text-zinc-100">
                      1. Loopback Input (Virtual Cable)
                    </span>
                  </div>
                  {!hasVirtualCable && (
                    <button
                      type="button"
                      onClick={() => onOpenExternal("https://vb-audio.com/Cable/")}
                      className="inline-flex items-center gap-1 rounded-md border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10.5px] font-medium text-sky-200 transition hover:bg-sky-500/25"
                    >
                      Get VB-Cable
                      <ArrowUpRight size={11} />
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                  {hasVirtualCable
                    ? "VB-Audio Virtual Cable is ready. Select it as your loopback input below."
                    : "Install VB-Audio Virtual Cable (free), restart Windows, and set CABLE Input as default playback."}
                </p>
                <div className="mt-2.5">
                  <GlideSelect
                    options={inputOptions}
                    value={selected.input_id}
                    size="sm"
                    menuWidth={300}
                    accentColor="#ffffff"
                    surfaceColor="#242730"
                    highlightColor="#333744"
                    textColor="#eceef2"
                    className="w-full [&>button]:w-full [&>button]:justify-between"
                    onChange={(v) => onSelectDevice("input_id", v)}
                  />
                </div>
              </div>

              {/* Step 2: Output Speakers */}
              <div
                className={`rounded-2xl border p-3.5 transition ${
                  step2Done
                    ? "border-emerald-500/25 bg-emerald-500/[0.05]"
                    : "border-white/[0.07] bg-[#13151a]"
                }`}
              >
                <div className="flex items-center gap-2">
                  {step2Done ? (
                    <CheckCircle size={16} weight="fill" className="text-emerald-400" />
                  ) : (
                    <SpeakerHigh size={16} className="text-zinc-300" />
                  )}
                  <span className="text-xs font-semibold text-zinc-100">
                    2. Choose Your Outputs
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-zinc-400">
                  Pick any two speakers, soundbars, or DACs to play together.
                </p>
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <div className="mb-1 text-[10px] font-medium text-zinc-500">Primary Output</div>
                    <GlideSelect
                      options={outputOptions}
                      value={selected.intex_id}
                      size="sm"
                      menuWidth={260}
                      accentColor="#ffffff"
                      surfaceColor="#242730"
                      highlightColor="#333744"
                      textColor="#eceef2"
                      className="w-full [&>button]:w-full [&>button]:justify-between"
                      onChange={(v) => onSelectDevice("intex_id", v)}
                    />
                  </div>
                  <div>
                    <div className="mb-1 text-[10px] font-medium text-zinc-500">Secondary Output</div>
                    <GlideSelect
                      options={outputOptions}
                      value={selected.laptop_id}
                      size="sm"
                      menuWidth={260}
                      align="right"
                      accentColor="#ffffff"
                      surfaceColor="#242730"
                      highlightColor="#333744"
                      textColor="#eceef2"
                      className="w-full [&>button]:w-full [&>button]:justify-between"
                      onChange={(v) => onSelectDevice("laptop_id", v)}
                    />
                  </div>
                </div>
              </div>

              {/* Step 3: Auto-Align */}
              <div
                className={`rounded-2xl border p-3.5 transition ${
                  step3Done
                    ? "border-emerald-500/25 bg-emerald-500/[0.05]"
                    : "border-white/[0.07] bg-[#13151a]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {step3Done ? (
                      <CheckCircle size={16} weight="fill" className="text-emerald-400" />
                    ) : (
                      <Microphone size={16} className="text-zinc-300" />
                    )}
                    <span className="text-xs font-semibold text-zinc-100">
                      3. Align Timing
                    </span>
                  </div>
                  {step3Done && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                      Saved {calibratedDelayMs} ms
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-zinc-400">
                  PhaseMiX measures delay automatically with your microphone and remembers it per speaker pair.
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={calibrating}
                    onClick={onAutoCalibrate}
                    className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      calibrating
                        ? "cursor-wait border-emerald-500/40 bg-emerald-500/15 text-emerald-200 animate-pulse"
                        : "border-white/15 bg-white/[0.08] text-white hover:bg-white/[0.14]"
                    }`}
                  >
                    <Microphone size={13} weight={calibrating ? "fill" : "regular"} />
                    {calibrating ? "Measuring (3 s)..." : "Auto-Align via Mic"}
                  </button>
                  <button
                    type="button"
                    onClick={onTestClick}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#22242b] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-[#2b2e37]"
                  >
                    <Metronome size={13} />
                    Sync Click
                  </button>
                </div>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-zinc-500">
                Tip: Double-click any speaker name to rename it.
              </span>
              <button
                type="button"
                onClick={() => onClose(true)}
                className="rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-900 transition hover:bg-zinc-200"
              >
                Done
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});

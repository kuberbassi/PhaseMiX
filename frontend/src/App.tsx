import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowsClockwise,
  ArrowsLeftRight,
  Bluetooth,
  CheckCircle,
  Compass,
  Cube,
  Equalizer,
  FilmSlate,
  Gauge,
  Laptop,
  Layout,
  LinkBreak,
  LinkSimple,
  Metronome,
  Microphone,
  MoonStars,
  MusicNotes,
  Play,
  Plugs,
  Plus,
  Power,
  Record,
  ShieldCheck,
  ShieldWarning,
  Sliders,
  SlidersHorizontal,
  SpeakerHigh,
  Stop,
  X,
} from "@phosphor-icons/react";
import { FirstRunWizardModal } from "@/components/FirstRunWizardModal";
import GlideSelect, { type GlideSelectOption } from "@/components/GlideSelect";
import {
  LiveLedMeter,
  LiveOrbBadge,
  LiveProtectionSummary,
  LiveTelemetryFooter,
} from "@/components/LiveWidgets";
import { PillVolumeSlider } from "@/components/PillVolumeSlider";
import { ProfileSwitcher } from "@/components/ProfileSwitcher";
import { SmoothCollapse } from "@/components/SmoothCollapse";
import { SpeakerRow } from "@/components/SpeakerRow";
import SplitFlapText from "@/components/SplitFlapText";
import SquishSwitch from "@/components/SquishSwitch";
import WarmTooltip, { WarmTooltipGroup } from "@/components/WarmTooltip";
import {
  IS_TAURI,
  mixerApi,
  subscribeAutoUpdateEvent,
  subscribeAutostartEvent,
  subscribeDevicesEvent,
  subscribeMetersEvent,
  subscribeMinimizedEvent,
  subscribeMixerEvent,
  subscribeToastEvent,
  subscribeUpdateAvailableEvent,
  subscribeUpdateErrorEvent,
  subscribeUpdateProgressEvent,
  type FastMetersResponse,
  type ToastEvent,
} from "@/lib/api";
import {
  isWizardDismissed,
  loadPairDelay,
  loadProfiles,
  persistProfiles,
  savePairDelay,
  setWizardDismissed,
  type SavedSetupProfile,
} from "@/lib/setupStorage";
import { telemetryStore } from "@/lib/telemetryStore";
import {
  POSITION_PRESETS,
  type DevicesResponse,
  type MixerState,
  type PositionPreset,
  type Role,
  type StatusPayload,
  type UpdateInfo,
  type UpdateProgress,
} from "@/types/mixer";

const Aurora = lazy(() => import("@/components/Aurora"));
const SpeakerStage3D = lazy(() => import("@/components/SpeakerStage3D"));
const SystemProtectionDrawer = lazy(() => import("@/components/SystemProtectionDrawer"));

type PerfMode = "eco" | "balanced" | "studio";

const INITIAL_MIXER: MixerState = {
  master_vol: 25,
  master_mute: false,
  protection_enabled: true,
  protection_max_master: 60,
  protection_ceiling_db: -3,
  position_preset: "desk_triangle",
  intex_vol: 105,
  intex_mute: false,
  intex_delay_ms: 0,
  intex_balance: 0,
  intex_bass_db: 1.0,
  intex_mid_db: -0.5,
  intex_treble_db: 1.0,
  intex_width: 108,
  boat_vol: 95,
  boat_mute: false,
  boat_delay_ms: 0,
  boat_mode: "stereo",
  boat_hpf_hz: 120,
  boat_lpf_hz: 18000,
  boat_bass_db: 0.0,
  boat_mid_db: 0.5,
  boat_treble_db: 0.5,
  boat_invert: false,
  laptop_vol: 115,
  laptop_mute: false,
  laptop_delay_ms: 0,
  laptop_mode: "stereo",
  laptop_hpf_hz: 210,
  laptop_lpf_hz: 18000,
  laptop_bass_db: -1.0,
  laptop_mid_db: 1.5,
  laptop_treble_db: 2.0,
  laptop_invert: false,
  solo: null,
  test_mode: "off",
  calibrated_delay_ms: null,
};

function isWirelessName(name?: string | null): boolean {
  if (!name) return false;
  return /\b(bt|bluetooth|anc)\b|3\.0 bt|stone|earbuds|soundcore|jbl|sony|bose|marshall|airpods|sennheiser|jabra|beats/i.test(
    name
  );
}

function presetIcon(id: string) {
  switch (id) {
    case "desk_triangle":
      return <Compass size={15} />;
    case "cinema_center":
      return <FilmSlate size={15} />;
    case "wide_room":
      return <MusicNotes size={15} />;
    case "night_safe":
      return <MoonStars size={15} />;
    case "asym_desk":
      return <Sliders size={15} />;
    default:
      return <Equalizer size={15} />;
  }
}

export function App() {
  const [mixer, setMixer] = useState<MixerState>(INITIAL_MIXER);
  const [running, setRunning] = useState(false);
  const [devices, setDevices] = useState<DevicesResponse | null>(null);
  const [selected, setSelected] = useState<StatusPayload["selected"]>({
    input_id: "",
    intex_id: "",
    boat_id: "",
    laptop_id: "",
  });
  const [winVols, setWinVols] = useState<StatusPayload["win_vols"]>({
    input: null,
    intex: null,
    boat: null,
    laptop: null,
  });

  const [expandedRole, setExpandedRole] = useState<Role | null>(null);
  const [thirdSpeakerManual, setThirdSpeakerManual] = useState(false);
  const [systemDrawerOpen, setSystemDrawerOpen] = useState(false);
  const [stageOpen, setStageOpen] = useState(true);
  const [offline, setOffline] = useState(false);
  const [windowMinimized, setWindowMinimized] = useState(false);
  const [autostart, setAutostart] = useState(false);
  const [appVersion, setAppVersion] = useState("3.8.0");
  const [autoUpdate, setAutoUpdate] = useState(true);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const checkingUpdateRef = useRef(false);
  const installingUpdateRef = useRef(false);
  const lastUpdateCheckAtRef = useRef(0);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [calStatus, setCalStatus] = useState<string | null>(null);
  const [calError, setCalError] = useState(false);
  const [compactMode, setCompactMode] = useState<boolean>(
    () => localStorage.getItem("phasemix_compact_mode") === "1"
  );
  const [delayLinked, setDelayLinked] = useState<boolean>(
    () => localStorage.getItem("phasemix_delay_linked") === "1"
  );
  const [vbTipDismissed, setVbTipDismissed] = useState<boolean>(
    () => localStorage.getItem("phasemix_vb_tip_dismissed") === "1"
  );
  const [wizardOpen, setWizardOpen] = useState(false);
  const wizardCheckedRef = useRef(false);
  const [profiles, setProfiles] = useState<SavedSetupProfile[]>(() => loadProfiles());
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const selectedRef = useRef(selected);
  const mixerStateRef = useRef(mixer);
  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);
  useEffect(() => {
    mixerStateRef.current = mixer;
  }, [mixer]);
  const [roleLabels, setRoleLabels] = useState<Record<Role, string>>(() => {
    const defaults: Record<Role, string> = {
      intex: "Primary Output",
      laptop: "Secondary Output",
      boat: "Auxiliary Output",
    };
    try {
      const raw = localStorage.getItem("phasemix_role_labels");
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<Record<Role, string>>;
      return {
        intex: parsed.intex?.trim() || defaults.intex,
        laptop: parsed.laptop?.trim() || defaults.laptop,
        boat: parsed.boat?.trim() || defaults.boat,
      };
    } catch {
      return defaults;
    }
  });
  const handleRenameRole = useCallback((role: Role, nextName: string) => {
    setRoleLabels((prev) => {
      const updated = { ...prev, [role]: nextName };
      try {
        localStorage.setItem("phasemix_role_labels", JSON.stringify(updated));
      } catch {}
      return updated;
    });
  }, []);
  const showThirdSpeaker = thirdSpeakerManual || Boolean(selected.boat_id);
  const showThirdRef = useRef(showThirdSpeaker);
  const delayLinkedRef = useRef(delayLinked);
  useEffect(() => {
    showThirdRef.current = showThirdSpeaker;
    delayLinkedRef.current = delayLinked;
  }, [showThirdSpeaker, delayLinked]);

  const [toast, setToast] = useState<ToastEvent | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((text: string, tone: ToastEvent["tone"] = "info") => {
    setToast({ text, tone });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, 2600);
  }, []);

  const [perfMode, setPerfMode] = useState<PerfMode>(() => {
    const saved =
      localStorage.getItem("phasemix_perf_mode") ?? localStorage.getItem("sonix_perf_mode");
    return saved === "eco" || saved === "studio" ? saved : "balanced";
  });

  // Leading-edge + trailing flush throttle refs for 0 ms perceived slider latency
  const pendingPatchRef = useRef<Partial<MixerState>>({});
  const patchTimerRef = useRef<number | null>(null);
  const lastPatchSentRef = useRef<number>(0);

  const pendingWinRef = useRef<{ role: Role; pct: number } | null>(null);
  const winTimerRef = useRef<number | null>(null);
  const lastWinSentRef = useRef<number>(0);
  const winReqSeqRef = useRef<number>(0);

  const lastLocalEditRef = useRef<number>(0);
  const lastWinEditRef = useRef<number>(0);
  const failCountRef = useRef<number>(0);

  const applyFullPayload = useCallback((res: StatusPayload, forceMixer = false) => {
    failCountRef.current = 0;
    setOffline((prev) => (prev ? false : prev));
    setRunning(Boolean(res.running));
    if (res.selected) setSelected(res.selected);
    if (res.win_vols && (forceMixer || Date.now() - lastWinEditRef.current > 650)) {
      setWinVols(res.win_vols);
    }
    telemetryStore.publish({
      running: Boolean(res.running),
      meters: res.meters,
      telemetry: res.telemetry,
      master_vol: res.mixer?.master_vol ?? 25,
      master_mute: Boolean(res.mixer?.master_mute),
    });
    if (
      res.mixer &&
      (forceMixer ||
        (Object.keys(pendingPatchRef.current).length === 0 &&
          Date.now() - lastLocalEditRef.current > 1200))
    ) {
      setMixer((prev) => ({ ...prev, ...res.mixer }));
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      const data = await mixerApi.getDevices();
      failCountRef.current = 0;
      setOffline((prev) => (prev ? false : prev));
      setDevices(data);
      setSelected(data.selected);
      if (data.win_vols) setWinVols(data.win_vols);
      if (!wizardCheckedRef.current) {
        wizardCheckedRef.current = true;
        if (
          !isWizardDismissed() &&
          (!data.has_virtual_cable || !data.selected.intex_id || !data.selected.laptop_id)
        ) {
          setWizardOpen(true);
        }
      }
    } catch {
      // Backend starting up
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await refreshDevices();
      try {
        const [st, auto, ver, updEnabled, cachedUpd] = await Promise.all([
          mixerApi.getState(),
          mixerApi.getAutostart(),
          mixerApi.getAppVersion(),
          mixerApi.getAutoUpdate(),
          mixerApi.getCachedUpdate(),
        ]);
        applyFullPayload(st, true);
        setAutostart(auto);
        setAppVersion(ver);
        setAutoUpdate(updEnabled);
        if (cachedUpd) setUpdateInfo(cachedUpd);
      } catch {
        // Ignore initial miss
      }
    })();

    const preloadDrawers = () => {
      void import("@/components/SpeakerEqDrawer");
      void import("@/components/SystemProtectionDrawer");
    };
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === "function") {
      const idleId = win.requestIdleCallback(preloadDrawers, { timeout: 1200 });
      return () => win.cancelIdleCallback?.(idleId);
    }
    const timer = globalThis.setTimeout(preloadDrawers, 700);
    return () => globalThis.clearTimeout(timer);
  }, [refreshDevices, applyFullPayload]);

  useEffect(() => {
    const flushOnHide = () => {
      if (patchTimerRef.current !== null) {
        window.clearTimeout(patchTimerRef.current);
        patchTimerRef.current = null;
      }
      const batch = pendingPatchRef.current;
      if (Object.keys(batch).length > 0) {
        pendingPatchRef.current = {};
        if (IS_TAURI) {
          void mixerApi.updateMixer(batch).catch(() => {});
        } else {
          void fetch("/api/mixer", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(batch),
            keepalive: true,
          }).catch(() => {});
        }
      }
    };
    window.addEventListener("pagehide", flushOnHide);
    return () => {
      window.removeEventListener("pagehide", flushOnHide);
      if (patchTimerRef.current !== null) window.clearTimeout(patchTimerRef.current);
      if (winTimerRef.current !== null) window.clearTimeout(winTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let ecoSkip = 0;

    const handleMeters = (res: FastMetersResponse) => {
      if (!alive || document.hidden) return;
      if (perfMode === "eco") {
        ecoSkip = (ecoSkip + 1) % 3;
        if (ecoSkip !== 0) return;
      }
      failCountRef.current = 0;
      setOffline((prev) => (prev ? false : prev));
      telemetryStore.publish({
        running: res.running,
        meters: res.meters,
        telemetry: res.telemetry,
        master_vol: res.master_vol,
        master_mute: res.master_mute,
      });
      setRunning((prev) => (prev === res.running ? prev : res.running));
      if (
        Object.keys(pendingPatchRef.current).length === 0 &&
        Date.now() - lastLocalEditRef.current > 1200
      ) {
        setMixer((prev) => {
          if (prev.master_vol === res.master_vol && prev.master_mute === res.master_mute) {
            return prev;
          }
          return { ...prev, master_vol: res.master_vol, master_mute: res.master_mute };
        });
      }
    };

    if (IS_TAURI) {
      let unlistenMeters: (() => void) | null = null;
      let unlistenMixer: (() => void) | null = null;
      let unlistenDevices: (() => void) | null = null;
      let unlistenToast: (() => void) | null = null;
      let unlistenMinimized: (() => void) | null = null;
      let unlistenAutostart: (() => void) | null = null;
      let unlistenAutoUpdate: (() => void) | null = null;
      let unlistenUpdateAvailable: (() => void) | null = null;
      let unlistenUpdateProgress: (() => void) | null = null;
      let unlistenUpdateError: (() => void) | null = null;
      void subscribeMetersEvent(handleMeters).then((fn) => {
        if (alive) {
          unlistenMeters = fn;
        } else {
          fn();
        }
      });
      void subscribeMixerEvent((m) => {
        if (!alive) return;
        pendingPatchRef.current = {};
        lastLocalEditRef.current = 0;
        setMixer((prev) => ({ ...prev, ...m }));
      }).then((fn) => {
        if (alive) {
          unlistenMixer = fn;
        } else {
          fn();
        }
      });
      void subscribeDevicesEvent((d) => {
        if (!alive) return;
        setDevices(d);
        setSelected(d.selected);
        if (d.win_vols) setWinVols(d.win_vols);
      }).then((fn) => {
        if (alive) {
          unlistenDevices = fn;
        } else {
          fn();
        }
      });
      void subscribeToastEvent((t) => {
        if (!alive) return;
        showToast(t.text, t.tone ?? "info");
      }).then((fn) => {
        if (alive) {
          unlistenToast = fn;
        } else {
          fn();
        }
      });
      void subscribeMinimizedEvent((min) => {
        if (!alive) return;
        setWindowMinimized(min);
        if (!min) {
          void mixerApi.getMeters().then(handleMeters).catch(() => {});
        }
      }).then((fn) => {
        if (alive) {
          unlistenMinimized = fn;
        } else {
          fn();
        }
      });
      void subscribeAutostartEvent((enabled) => {
        if (!alive) return;
        setAutostart(enabled);
      }).then((fn) => {
        if (alive) {
          unlistenAutostart = fn;
        } else {
          fn();
        }
      });
      void subscribeAutoUpdateEvent((enabled) => {
        if (!alive) return;
        setAutoUpdate(enabled);
      }).then((fn) => {
        if (alive) {
          unlistenAutoUpdate = fn;
        } else {
          fn();
        }
      });
      void subscribeUpdateAvailableEvent((info) => {
        if (!alive) return;
        setUpdateInfo(info);
        setUpdateError(null);
      }).then((fn) => {
        if (alive) {
          unlistenUpdateAvailable = fn;
        } else {
          fn();
        }
      });
      void subscribeUpdateProgressEvent((progress) => {
        if (!alive) return;
        setInstallingUpdate(true);
        setUpdateProgress(progress);
      }).then((fn) => {
        if (alive) {
          unlistenUpdateProgress = fn;
        } else {
          fn();
        }
      });
      void subscribeUpdateErrorEvent((msg) => {
        if (!alive) return;
        setInstallingUpdate(false);
        setUpdateProgress(null);
        setUpdateError(msg);
      }).then((fn) => {
        if (alive) {
          unlistenUpdateError = fn;
        } else {
          fn();
        }
      });
      const onVis = () => {
        if (document.hidden) {
          setWindowMinimized(true);
        } else if (alive) {
          setWindowMinimized(false);
          void mixerApi.getMeters().then(handleMeters).catch(() => {});
        }
      };
      document.addEventListener("visibilitychange", onVis);
      return () => {
        alive = false;
        document.removeEventListener("visibilitychange", onVis);
        unlistenMeters?.();
        unlistenMixer?.();
        unlistenDevices?.();
        unlistenToast?.();
        unlistenMinimized?.();
        unlistenAutostart?.();
        unlistenAutoUpdate?.();
        unlistenUpdateAvailable?.();
        unlistenUpdateProgress?.();
        unlistenUpdateError?.();
      };
    }

    const pollMs = perfMode === "eco" ? 100 : perfMode === "studio" ? 28 : 40;
    const tick = async () => {
      if (document.hidden || !alive) return;
      try {
        const res = await mixerApi.getMeters();
        if (!alive) return;
        handleMeters(res);
      } catch {
        if (!alive) return;
        failCountRef.current += 1;
        if (failCountRef.current >= 6) {
          setOffline(true);
        }
      }
    };

    const onVisChange = () => {
      if (!document.hidden && alive) void tick();
    };
    document.addEventListener("visibilitychange", onVisChange);
    const id = window.setInterval(() => void tick(), pollMs);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisChange);
      window.clearInterval(id);
    };
  }, [perfMode, showToast]);

  const flushPatch = useCallback(() => {
    const batch = pendingPatchRef.current;
    if (Object.keys(batch).length === 0) return;
    pendingPatchRef.current = {};
    lastPatchSentRef.current = performance.now();
    void mixerApi.updateMixer(batch);
  }, []);

  const patchMixer = useCallback(
    (patch: Partial<MixerState>) => {
      lastLocalEditRef.current = Date.now();
      const toSend = { ...patch };
      if (delayLinkedRef.current && showThirdRef.current) {
        if (toSend.intex_delay_ms !== undefined && toSend.laptop_delay_ms === undefined) {
          toSend.laptop_delay_ms = toSend.intex_delay_ms;
        } else if (toSend.laptop_delay_ms !== undefined && toSend.intex_delay_ms === undefined) {
          toSend.intex_delay_ms = toSend.laptop_delay_ms;
        }
      }
      setMixer((prev) => {
        const next = { ...prev, ...toSend };
        if (next.protection_enabled && next.master_vol > next.protection_max_master) {
          next.master_vol = next.protection_max_master;
          toSend.master_vol = next.protection_max_master;
        }
        if (
          toSend.intex_delay_ms !== undefined ||
          toSend.laptop_delay_ms !== undefined ||
          toSend.boat_delay_ms !== undefined ||
          toSend.calibrated_delay_ms !== undefined
        ) {
          savePairDelay(selectedRef.current, {
            intex_delay_ms: next.intex_delay_ms,
            laptop_delay_ms: next.laptop_delay_ms,
            boat_delay_ms: next.boat_delay_ms,
            calibrated_delay_ms: next.calibrated_delay_ms ?? null,
          });
        }
        return next;
      });
      pendingPatchRef.current = { ...pendingPatchRef.current, ...toSend };

      const elapsed = performance.now() - lastPatchSentRef.current;
      if (elapsed >= 18) {
        if (patchTimerRef.current !== null) {
          window.clearTimeout(patchTimerRef.current);
          patchTimerRef.current = null;
        }
        flushPatch();
      } else if (patchTimerRef.current === null) {
        patchTimerRef.current = window.setTimeout(() => {
          patchTimerRef.current = null;
          flushPatch();
        }, 18 - elapsed);
      }
    },
    [flushPatch]
  );

  const flushWinVol = useCallback(() => {
    const item = pendingWinRef.current;
    if (!item) return;
    pendingWinRef.current = null;
    lastWinSentRef.current = performance.now();
    const reqSeq = winReqSeqRef.current;
    void mixerApi.setWinVol(item.role, item.pct).then((res) => {
      if (reqSeq === winReqSeqRef.current && res.win_vols) {
        setWinVols(res.win_vols);
      }
      applyFullPayload(res, false);
    });
  }, [applyFullPayload]);

  const handleSetWinVol = useCallback(
    (role: Role, pct: number) => {
      lastWinEditRef.current = Date.now();
      winReqSeqRef.current += 1;
      setWinVols((prev) => {
        const cur = prev[role];
        return cur
          ? {
              ...prev,
              [role]: { ...cur, volume_pct: pct, db: undefined, mute: false, saved_pct: Math.round(pct) },
            }
          : prev;
      });
      pendingWinRef.current = { role, pct };
      const elapsed = performance.now() - lastWinSentRef.current;
      if (elapsed >= 30) {
        if (winTimerRef.current !== null) {
          window.clearTimeout(winTimerRef.current);
          winTimerRef.current = null;
        }
        flushWinVol();
      } else if (winTimerRef.current === null) {
        winTimerRef.current = window.setTimeout(() => {
          winTimerRef.current = null;
          flushWinVol();
        }, 30 - elapsed);
      }
    },
    [flushWinVol]
  );

  const handlePinWinVol = useCallback(
    async (role: Role, pin: boolean) => {
      lastWinEditRef.current = Date.now();
      winReqSeqRef.current += 1;
      const reqSeq = winReqSeqRef.current;
      try {
        const res = await mixerApi.pinWinVol(role, pin);
        if (reqSeq === winReqSeqRef.current && res.win_vols) {
          setWinVols(res.win_vols);
        }
        applyFullPayload(res, false);
      } catch {
        // Ignored on offline
      }
    },
    [applyFullPayload]
  );

  const handleDeviceChange = useCallback(
    async (key: keyof StatusPayload["selected"], val: string) => {
      const next = { ...selected, [key]: val };
      setSelected(next);
      setActiveProfileId(null);
      try {
        const res = await mixerApi.setDevices(next);
        applyFullPayload(res, true);
        // Auto-restore calibrated delay memory for this exact speaker pair (on swap or BT reconnect)
        if (key !== "input_id") {
          const remembered = loadPairDelay(res.selected ?? next);
          if (remembered) {
            const curIntex = res.mixer?.intex_delay_ms ?? mixerStateRef.current.intex_delay_ms;
            const curLaptop = res.mixer?.laptop_delay_ms ?? mixerStateRef.current.laptop_delay_ms;
            const curBoat = res.mixer?.boat_delay_ms ?? mixerStateRef.current.boat_delay_ms;
            if (
              remembered.intex_delay_ms !== curIntex ||
              remembered.laptop_delay_ms !== curLaptop ||
              remembered.boat_delay_ms !== curBoat
            ) {
              patchMixer({
                intex_delay_ms: remembered.intex_delay_ms,
                laptop_delay_ms: remembered.laptop_delay_ms,
                boat_delay_ms: remembered.boat_delay_ms,
                calibrated_delay_ms: remembered.calibrated_delay_ms ?? null,
              });
              const displayMs = Math.max(
                remembered.intex_delay_ms,
                remembered.laptop_delay_ms,
                remembered.calibrated_delay_ms ?? 0
              );
              showToast(`Restored ${displayMs} ms delay for this speaker pair`, "info");
            }
          }
        }
      } catch {
        // Ignored on offline
      }
    },
    [selected, applyFullPayload, patchMixer, showToast]
  );

  const handleSaveProfile = useCallback(
    (name: string) => {
      const { test_mode: _t, solo: _s, ...savedMixer } = mixerStateRef.current;
      const existing = profiles.find((p) => p.name.toLowerCase() === name.toLowerCase());
      const id = existing?.id ?? `prof_${Date.now()}`;
      const record: SavedSetupProfile = {
        id,
        name,
        updatedAt: Date.now(),
        selected: { ...selectedRef.current },
        roleLabels: { ...roleLabels },
        showThirdSpeaker: showThirdRef.current,
        mixer: savedMixer,
      };
      const next = persistProfiles([record, ...profiles.filter((p) => p.id !== id)]);
      setProfiles(next);
      setActiveProfileId(id);
      showToast(`Saved setup "${name}"`, "success");
    },
    [profiles, roleLabels, showToast]
  );

  const handleApplyProfile = useCallback(
    async (profile: SavedSetupProfile) => {
      setActiveProfileId(profile.id);
      setRoleLabels({ ...profile.roleLabels });
      try {
        localStorage.setItem("phasemix_role_labels", JSON.stringify(profile.roleLabels));
      } catch {}
      setThirdSpeakerManual(profile.showThirdSpeaker);
      setSelected(profile.selected);
      try {
        const res = await mixerApi.setDevices(profile.selected);
        applyFullPayload(res, false);
      } catch {
        // Continue applying tuning patch offline
      }
      patchMixer(profile.mixer);
      showToast(`Loaded setup "${profile.name}"`, "success");
    },
    [applyFullPayload, patchMixer, showToast]
  );

  const handleDeleteProfile = useCallback(
    (id: string) => {
      const next = persistProfiles(profiles.filter((p) => p.id !== id));
      setProfiles(next);
      if (activeProfileId === id) setActiveProfileId(null);
      showToast("Deleted saved setup", "info");
    },
    [profiles, activeProfileId, showToast]
  );

  const intexDeviceObj = useMemo(
    () => devices?.outputs.find((d) => String(d.id) === String(selected.intex_id)) ?? null,
    [devices, selected.intex_id]
  );
  const intexIsWireless = useMemo(() => isWirelessName(intexDeviceObj?.name), [intexDeviceObj]);

  const switchIntexMode = useCallback(
    async (mode: "wired" | "bt") => {
      const outs = devices?.outputs ?? [];
      const laptopDev = outs.find((d) => d.name.toLowerCase().includes("speakers (realtek"));
      const targetDev =
        mode === "wired"
          ? outs.find((d) => d.name.toLowerCase().includes("headphones (realtek"))
          : outs.find((d) => d.name.toLowerCase().includes("3.0 bt")) ??
            outs.find((d) => {
              const nl = d.name.toLowerCase();
              return (
                isWirelessName(nl) &&
                !nl.includes("hands-free") &&
                !nl.includes("ag audio") &&
                !nl.includes("realtek")
              );
            });

      if (!targetDev) {
        showToast(
          mode === "wired"
            ? "Plug in 3.5mm AUX cable & click Refresh"
            : "Connect a Bluetooth speaker in Windows first",
          "warn"
        );
        return;
      }

      const next = {
        ...selected,
        intex_id: String(targetDev.id),
        boat_id: "",
        laptop_id: laptopDev ? String(laptopDev.id) : selected.laptop_id,
      };
      setThirdSpeakerManual(false);
      setSelected(next);
      try {
        const res = await mixerApi.setDevices(next);
        const btDelay = Math.round(res.mixer.calibrated_delay_ms ?? 224);
        const delayPatch =
          mode === "wired"
            ? { intex_delay_ms: 0, laptop_delay_ms: 0 }
            : { intex_delay_ms: 0, laptop_delay_ms: btDelay };
        const updated = await mixerApi.updateMixer(delayPatch);
        applyFullPayload({ ...res, mixer: updated.mixer }, true);
        showToast(
          mode === "wired"
            ? "Wired 4.2 AUX active (0 ms zero-lag)"
            : `Bluetooth 4.2 active (${btDelay} ms sync)`,
          "success"
        );
      } catch {
        showToast("Could not switch speaker mode", "warn");
      }
    },
    [devices, selected, applyFullPayload, showToast]
  );

  const toggleThirdSpeaker = useCallback(async () => {
    if (showThirdSpeaker) {
      setThirdSpeakerManual(false);
      if (expandedRole === "boat") setExpandedRole(null);
      if (selected.boat_id) {
        await handleDeviceChange("boat_id", "");
      }
    } else {
      setThirdSpeakerManual(true);
    }
  }, [showThirdSpeaker, expandedRole, selected.boat_id, handleDeviceChange]);

  const onIntexDev = useCallback((v: string) => void handleDeviceChange("intex_id", v), [handleDeviceChange]);
  const onBoatDev = useCallback((v: string) => void handleDeviceChange("boat_id", v), [handleDeviceChange]);
  const onLaptopDev = useCallback((v: string) => void handleDeviceChange("laptop_id", v), [handleDeviceChange]);

  const toggleIntexExpand = useCallback(() => setExpandedRole((c) => (c === "intex" ? null : "intex")), []);
  const toggleBoatExpand = useCallback(() => setExpandedRole((c) => (c === "boat" ? null : "boat")), []);
  const toggleLaptopExpand = useCallback(() => setExpandedRole((c) => (c === "laptop" ? null : "laptop")), []);

  const cyclePerfMode = () => {
    const next: PerfMode = perfMode === "balanced" ? "studio" : perfMode === "studio" ? "eco" : "balanced";
    setPerfMode(next);
    localStorage.setItem("phasemix_perf_mode", next);
  };

  const applyPreset = (preset: PositionPreset) => {
    patchMixer(preset.patch);
  };

  const toggleEngine = async () => {
    try {
      const res = running ? await mixerApi.stopEngine() : await mixerApi.startEngine();
      applyFullPayload(res, false);
    } catch {
      setOffline(true);
    }
  };

  const unmuteAll = () => {
    patchMixer({ master_mute: false, intex_mute: false, boat_mute: false, laptop_mute: false, solo: null });
  };

  const toggleAutostart = useCallback(async (enabled: boolean) => {
    setAutostart(enabled);
    try {
      const actual = await mixerApi.setAutostart(enabled);
      setAutostart(actual);
    } catch {
      setAutostart(!enabled);
    }
  }, []);

  const toggleAutoUpdate = useCallback(async (enabled: boolean) => {
    setAutoUpdate(enabled);
    try {
      const actual = await mixerApi.setAutoUpdate(enabled);
      setAutoUpdate(actual);
    } catch {
      setAutoUpdate(!enabled);
    }
  }, []);

  const runInstallUpdate = useCallback(
    async (assetSize = 0) => {
      setInstallingUpdate(true);
      setUpdateError(null);
      setUpdateProgress({
        stage: "downloading",
        downloadedBytes: 0,
        totalBytes: assetSize,
        percent: 0,
      });
      try {
        await mixerApi.installUpdate();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Update install failed";
        setInstallingUpdate(false);
        setUpdateProgress(null);
        setUpdateError(msg);
        showToast(msg, "warn");
      }
    },
    [showToast]
  );

  const handleCheckUpdate = useCallback(async () => {
    if (checkingUpdateRef.current || installingUpdateRef.current || checkingUpdate || installingUpdate) return;
    if (Date.now() - lastUpdateCheckAtRef.current < 2500) return;
    lastUpdateCheckAtRef.current = Date.now();
    checkingUpdateRef.current = true;
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      const info = await mixerApi.checkForUpdate();
      setUpdateInfo(info);
      if (info.updateAvailable && info.downloadUrl && autoUpdate) {
        showToast(`Installing PhaseMiX v${info.latestVersion}...`, "info");
        checkingUpdateRef.current = false;
        setCheckingUpdate(false);
        installingUpdateRef.current = true;
        await runInstallUpdate(info.assetSize);
        installingUpdateRef.current = false;
        return;
      }
      showToast(
        info.updateAvailable
          ? `Update available: v${info.latestVersion}`
          : `PhaseMiX v${info.currentVersion} is up to date`,
        info.updateAvailable ? "info" : "success"
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Update check failed";
      setUpdateError(msg);
      showToast(msg, "warn");
    } finally {
      checkingUpdateRef.current = false;
      installingUpdateRef.current = false;
      setCheckingUpdate(false);
    }
  }, [checkingUpdate, installingUpdate, autoUpdate, runInstallUpdate, showToast]);

  const handleInstallUpdate = useCallback(async () => {
    if (installingUpdate) return;
    await runInstallUpdate(updateInfo?.assetSize ?? 0);
  }, [installingUpdate, updateInfo?.assetSize, runInstallUpdate]);

  const handleOpenReleasePage = useCallback((url: string) => {
    void mixerApi.openExternalUrl(url).catch(() => {});
  }, []);

  const handleAutoCalibrate = useCallback(async () => {
    if (calibrating) return;
    setCalibrating(true);
    setCalError(false);
    setCalStatus("Playing 2 BT + Wired chirp pairs... keep room quiet (~3 s)");
    try {
      const res = await mixerApi.calibrateSyncDelay();
      applyFullPayload(res.status, true);
      if (res.ok && res.status?.mixer) {
        savePairDelay(res.status.selected ?? selectedRef.current, {
          intex_delay_ms: res.status.mixer.intex_delay_ms,
          laptop_delay_ms: res.status.mixer.laptop_delay_ms,
          boat_delay_ms: res.status.mixer.boat_delay_ms,
          calibrated_delay_ms: res.status.mixer.calibrated_delay_ms ?? null,
        });
      }
      setCalError(!res.ok);
      setCalStatus(res.message);
      showToast(res.message, res.ok ? "success" : "warn");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Auto-align failed";
      setCalError(true);
      setCalStatus(msg);
      showToast(msg, "warn");
    } finally {
      setCalibrating(false);
    }
  }, [calibrating, applyFullPayload, showToast]);

  const handleExportProfile = useCallback(async () => {
    try {
      const res = await mixerApi.exportProfile();
      if (res.cancelled) return;
      if (res.ok) {
        const name = res.path?.split(/[/\\]/).pop() ?? "profile.json";
        setCalError(false);
        setCalStatus(`Exported profile to ${name}`);
        showToast(`Exported ${name}`, "success");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Profile export failed";
      setCalError(true);
      setCalStatus(msg);
      showToast(msg, "warn");
    }
  }, [showToast]);

  const handleImportProfile = useCallback(async () => {
    try {
      const res = await mixerApi.importProfile();
      if (res.cancelled) return;
      if (res.ok && res.status) {
        applyFullPayload(res.status, true);
        const name = res.path?.split(/[/\\]/).pop() ?? "profile.json";
        setCalError(false);
        setCalStatus(`Loaded profile ${name}`);
        showToast(`Loaded ${name}`, "success");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid profile JSON";
      setCalError(true);
      setCalStatus(msg);
      showToast(msg, "warn");
    }
  }, [applyFullPayload, showToast]);

  const handleResetFactory = useCallback(async () => {
    try {
      const st = await mixerApi.resetFactory();
      applyFullPayload(st, true);
      setCalError(false);
      setCalStatus("Restored factory 4.2 defaults (Desk Full Range)");
      showToast("Factory defaults restored", "info");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Reset failed";
      setCalError(true);
      setCalStatus(msg);
      showToast(msg, "warn");
    }
  }, [applyFullPayload, showToast]);

  const toggleCompactMode = useCallback(() => {
    setCompactMode((v) => {
      const next = !v;
      localStorage.setItem("phasemix_compact_mode", next ? "1" : "0");
      return next;
    });
  }, []);

  const toggleDelayLink = useCallback(() => {
    setDelayLinked((prev) => {
      const next = !prev;
      localStorage.setItem("phasemix_delay_linked", next ? "1" : "0");
      if (next) {
        patchMixer({ laptop_delay_ms: mixer.intex_delay_ms });
        showToast(`Delays linked (${mixer.intex_delay_ms} ms)`, "info");
      } else {
        showToast("Independent speaker delays enabled", "info");
      }
      return next;
    });
  }, [patchMixer, mixer.intex_delay_ms, showToast]);

  const handle3dSolo = useCallback(
    (r: Role) => {
      const next = mixer.solo === r ? null : r;
      patchMixer({ solo: next });
      const label = r === "intex" ? "Primary 2.2" : r === "boat" ? "Auxiliary Speaker" : "Built-in Speakers";
      showToast(next ? `Soloed ${label}` : "Solo cleared", "info");
    },
    [mixer.solo, patchMixer, showToast]
  );

  const inputOptions = useMemo<GlideSelectOption[]>(() => {
    const base: GlideSelectOption[] = [{ value: "", label: "Test Signal Only", tag: "GEN" }];
    for (const d of devices?.inputs ?? []) {
      const nl = d.name.toLowerCase();
      const isVirtual =
        nl.includes("steam streaming speakers") || nl.includes("cable") || nl.includes("voicemeeter");
      if (!isVirtual && String(d.id) !== selected.input_id) continue;

      let shortLabel = d.name.replace(" [Loopback]", "");
      if (nl.includes("steam streaming speakers")) shortLabel = "Steam Virtual Audio";
      else if (nl.includes("cable")) shortLabel = "VB-Audio Cable";
      else if (nl.includes("voicemeeter")) shortLabel = "Voicemeeter VAIO";

      base.push({
        value: String(d.id),
        label: shortLabel,
        tag: d.is_loopback ? "LOOP" : "IN",
      });
    }
    return base;
  }, [devices, selected.input_id]);

  const outputOptions = useMemo<GlideSelectOption[]>(() => {
    const base: GlideSelectOption[] = [{ value: "", label: "Disabled", tag: "OFF" }];
    const selectedSet = new Set([selected.intex_id, selected.boat_id, selected.laptop_id]);
    const stereoNames = new Set(
      (devices?.outputs ?? [])
        .map((d) => d.name.toLowerCase())
        .filter((nl) => !nl.includes("hands-free") && !nl.includes("ag audio"))
    );

    for (const d of devices?.outputs ?? []) {
      const nl = d.name.toLowerCase();
      const isVirtualSink = nl.includes("steam streaming") || nl.includes("cable input");
      const isSelected = selectedSet.has(String(d.id));
      if (isVirtualSink && !isSelected) continue;

      // Filter cluttered HFP Hands-Free duplicates whenever a Stereo output exists
      const isHandsFree = nl.includes("hands-free") || nl.includes("ag audio");
      if (isHandsFree && !isSelected && stereoNames.size > 0) continue;

      let shortLabel = d.name;
      let tag = "OUT";
      if (nl.includes("headphones (realtek")) {
        shortLabel = "AUX Output (Realtek)";
        tag = "AUX";
      } else if (nl.includes("speakers (realtek")) {
        shortLabel = "Built-in Speakers";
        tag = "PC";
      } else if (
        nl.includes("bt") ||
        nl.includes("bluetooth") ||
        nl.includes("anc") ||
        nl.includes("stone") ||
        nl.includes("soundcore") ||
        nl.includes("jbl") ||
        nl.includes("sony") ||
        nl.includes("bose") ||
        nl.includes("marshall") ||
        nl.includes("sennheiser") ||
        nl.includes("jabra") ||
        nl.includes("beats") ||
        nl.includes("airpods") ||
        nl.includes("earbuds") ||
        nl.includes("wh-") ||
        nl.includes("wf-") ||
        nl.includes("qc")
      ) {
        const parenMatch = d.name.match(/^Headphones\s*\((.+)\)$/i);
        shortLabel = parenMatch ? parenMatch[1].trim() : d.name;
        tag = "BT";
      } else if (nl.includes("usb") || nl.includes("dac") || nl.includes("focusrite") || nl.includes("scarlett")) {
        tag = "USB";
      } else if (nl.includes("hdmi") || nl.includes("nvidia") || nl.includes("display") || nl.includes("amd")) {
        tag = "HDMI";
      }
      base.push({ value: String(d.id), label: shortLabel, tag });
    }
    return base;
  }, [devices, selected.intex_id, selected.boat_id, selected.laptop_id]);

  const isVirtualInputSelected = useMemo(() => {
    const d = devices?.inputs.find((x) => String(x.id) === String(selected.input_id));
    if (!d) return false;
    const nl = d.name.toLowerCase();
    return nl.includes("steam streaming") || nl.includes("cable") || nl.includes("voicemeeter");
  }, [devices, selected.input_id]);

  const selectedVirtualInputLabel = useMemo(() => {
    const d = devices?.inputs.find((x) => String(x.id) === String(selected.input_id));
    if (!d) return "VB-Audio Cable";
    const nl = d.name.toLowerCase();
    if (nl.includes("cable")) return "CABLE Input (VB-Audio Virtual Cable)";
    if (nl.includes("steam streaming")) return "Steam Streaming Speakers";
    if (nl.includes("voicemeeter")) return "Voicemeeter Input";
    return d.name.replace(" [Loopback]", "");
  }, [devices, selected.input_id]);

  const showDefaultOutputGuard =
    isVirtualInputSelected &&
    devices?.default_output_is_virtual === false &&
    Boolean(devices?.default_output_name);

  const effectiveMaster = mixer.protection_enabled
    ? Math.min(mixer.master_vol, mixer.protection_max_master)
    : mixer.master_vol;
  const masterMax = mixer.protection_enabled ? mixer.protection_max_master : 200;
  const anyMuted =
    mixer.master_mute ||
    mixer.intex_mute ||
    mixer.laptop_mute ||
    (showThirdSpeaker && mixer.boat_mute);

  const activeSyncMs = Math.max(mixer.intex_delay_ms, mixer.laptop_delay_ms);
  const flapText = useMemo(() => {
    if (anyMuted) return "MUTED";
    if (!running) return "PAUSED";
    const modeTag = intexIsWireless ? "BT4.2" : "4.2";
    const badge = POSITION_PRESETS.find((p) => p.id === mixer.position_preset)?.badge ?? "CUSTOM";
    return activeSyncMs > 0 ? `${modeTag} +${activeSyncMs}MS` : `${modeTag} ${badge}`;
  }, [anyMuted, running, intexIsWireless, mixer.position_preset, activeSyncMs]);

  return (
    <WarmTooltipGroup delay={260} warmWindow={450}>
      <div className="relative flex min-h-screen flex-col justify-center bg-[#0f1014] px-3 py-2.5 text-zinc-100 sm:px-5 sm:py-3.5 lg:px-7">
        {/* Centered Full-Width Studio Container */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className={`relative z-10 mx-auto w-full transition-[max-width] duration-300 ${
            compactMode ? "max-w-[820px]" : "max-w-[1720px]"
          }`}
        >
          <div className="relative overflow-visible rounded-3xl border border-white/[0.07] bg-[#16171b]/95 p-3.5 shadow-[0_28px_80px_rgba(0,0,0,0.72)] sm:p-5">
            {/* Top Smoked Aurora Wave */}
            {perfMode !== "eco" && (
              <div className="pointer-events-none absolute inset-x-0 top-0 h-32 overflow-hidden rounded-t-3xl opacity-45">
                <Suspense fallback={null}>
                  <Aurora
                    colorStops={["#252a38", "#434c63", "#1e222d"]}
                    amplitude={0.62}
                    blend={0.72}
                    height={1.0}
                    speed={perfMode === "studio" ? 0.42 : 0.24}
                    dpr={perfMode === "studio" ? 0.75 : 0.45}
                    layers={2}
                    targetFps={perfMode === "studio" ? 45 : 24}
                    paused={windowMinimized}
                    mouseInteraction={false}
                  />
                </Suspense>
              </div>
            )}

            {/* Header Bar */}
            <header className="relative z-10 mb-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-lg font-semibold tracking-tight text-zinc-100">PhaseMiX</h1>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-[#202228] px-2.5 py-0.5 text-[11px] font-medium text-zinc-300">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      running ? "bg-[#22c55e] shadow-[0_0_6px_#22c55e]" : "bg-zinc-500"
                    }`}
                  />
                  {running ? "Active" : "Paused"}
                </span>
                <div className="hidden opacity-95 lg:block">
                  <SplitFlapText
                    text={flapText}
                    padTo={13}
                    fontSize={13}
                    tileColor="#262933"
                    textColor="#f4f4f5"
                    tileRadius={5}
                    gap={2}
                    charset="ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+-:. "
                    flipsPerChar={2}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <WarmTooltip
                  content="Master cap & spike limiter protection"
                  surfaceColor="#242730"
                  inkColor="#f4f5f7"
                  size="sm"
                >
                  <div className="flex items-center gap-2 rounded-lg border border-white/[0.06] bg-[#202228] px-2.5 py-1">
                    <SquishSwitch
                      checked={mixer.protection_enabled}
                      width={36}
                      height={19}
                      trackColor="#2e3139"
                      trackOnColor="#22c55e"
                      onChange={(c) => patchMixer({ protection_enabled: c })}
                    />
                    <span className="text-[11px] font-medium text-zinc-300">Ear-Safe</span>
                  </div>
                </WarmTooltip>

                <WarmTooltip
                  content={compactMode ? "Expand full 3D soundstage view" : "Collapse into compact dock layout"}
                  surfaceColor="#242730"
                  inkColor="#f4f5f7"
                  size="sm"
                >
                  <button
                    type="button"
                    onClick={toggleCompactMode}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                      compactMode
                        ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                        : "border-white/[0.07] bg-[#202228] text-zinc-300 hover:bg-[#2a2d35] hover:text-white"
                    }`}
                  >
                    <Layout size={13} />
                    {compactMode ? "Full View" : "Compact"}
                  </button>
                </WarmTooltip>

                <WarmTooltip
                  content="GPU visuals: Balanced, Studio FX, or Eco"
                  surfaceColor="#242730"
                  inkColor="#f4f5f7"
                  size="sm"
                >
                  <button
                    type="button"
                    onClick={cyclePerfMode}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#202228] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:bg-[#2a2d35] hover:text-white"
                  >
                    <Gauge size={13} />
                    {perfMode === "eco" ? "Eco" : perfMode === "studio" ? "Studio FX" : "Balanced"}
                  </button>
                </WarmTooltip>

                <WarmTooltip
                  content="Rescan Windows audio devices & levels"
                  surfaceColor="#242730"
                  inkColor="#f4f5f7"
                  size="sm"
                >
                  <button
                    type="button"
                    onClick={() => void refreshDevices()}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100"
                  >
                    <ArrowsClockwise size={14} />
                    Refresh
                  </button>
                </WarmTooltip>

                <WarmTooltip
                  content="Open Windows Sound settings"
                  surfaceColor="#242730"
                  inkColor="#f4f5f7"
                  size="sm"
                >
                  <button
                    type="button"
                    onClick={() => void mixerApi.openSoundSettings()}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100"
                  >
                    Sound settings
                  </button>
                </WarmTooltip>

                <WarmTooltip
                  content={running ? "Pause multi-speaker routing" : "Start multi-speaker routing"}
                  surfaceColor="#242730"
                  inkColor="#f4f5f7"
                  size="sm"
                >
                  <button
                    type="button"
                    onClick={toggleEngine}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      running
                        ? "border-white/[0.08] bg-[#24262d] text-zinc-200 hover:bg-[#2d3039]"
                        : "border-emerald-500/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
                    }`}
                  >
                    {running ? <Stop size={13} weight="fill" /> : <Play size={13} weight="fill" />}
                    {running ? "Stop" : "Start"}
                  </button>
                </WarmTooltip>
              </div>
            </header>

            <AnimatePresence initial={false}>
              {offline && (
                <motion.div
                  key="offline-banner"
                  initial={{ opacity: 0, height: 0, marginBottom: 0 }}
                  animate={{ opacity: 1, height: "auto", marginBottom: 12 }}
                  exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                    <span className="flex items-center gap-2">
                      <ShieldWarning size={15} className="text-amber-400" />
                      Audio engine offline — click Retry or relaunch PhaseMiX to reconnect.
                    </span>
                    <button
                      type="button"
                      onClick={() => void refreshDevices()}
                      className="rounded-md bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/25"
                    >
                      Retry
                    </button>
                  </div>
                </motion.div>
              )}

              {showDefaultOutputGuard && (
                <motion.div
                  key="default-out-banner"
                  initial={{ opacity: 0, height: 0, marginBottom: 0 }}
                  animate={{ opacity: 1, height: "auto", marginBottom: 12 }}
                  exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
                    <span className="flex items-center gap-2">
                      <ShieldWarning size={15} className="shrink-0 text-amber-400" />
                      Windows playback switched to &ldquo;{devices?.default_output_name}&rdquo; — set {selectedVirtualInputLabel} as default output for audio capture.
                    </span>
                    <button
                      type="button"
                      onClick={() => void mixerApi.openSoundSettings()}
                      className="shrink-0 rounded-md bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/25"
                    >
                      Sound Settings
                    </button>
                  </div>
                </motion.div>
              )}

              {anyMuted && (
                <motion.div
                  key="muted-banner"
                  initial={{ opacity: 0, height: 0, marginBottom: 0 }}
                  animate={{ opacity: 1, height: "auto", marginBottom: 12 }}
                  exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-200">
                    <span className="flex items-center gap-2">
                      <Power size={14} className="text-red-400" />
                      {mixer.master_mute ? "Master audio is muted." : "One or more speaker channels are muted."}
                    </span>
                    <button
                      type="button"
                      onClick={unmuteAll}
                      className="rounded-md bg-white/15 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/25"
                    >
                      Unmute
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {compactMode && (
              <div className="mb-3.5 flex flex-wrap items-center gap-1.5">
                {POSITION_PRESETS.map((p) => {
                  const active = mixer.position_preset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? "border-white/30 bg-white/15 text-white"
                          : "border-white/[0.06] bg-[#141519] text-zinc-400 hover:bg-[#1e2026] hover:text-zinc-200"
                      }`}
                    >
                      {presetIcon(p.id)}
                      {p.name}
                    </button>
                  );
                })}
              </div>
            )}

            {/* FULL-WIDTH 12-COLUMN STUDIO GRID */}
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
              {/* LEFT 7 COLS (OR FULL IN COMPACT): SYSTEM + ACTIVE SPEAKERS */}
              <div className={`flex min-w-0 flex-col gap-4 ${compactMode ? "xl:col-span-12" : "xl:col-span-7"}`}>
                {/* SYSTEM SECTION */}
                <section>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                    <h2 className="text-xs font-medium text-zinc-400">System</h2>
                    <LiveProtectionSummary
                      enabled={mixer.protection_enabled}
                      maxMaster={mixer.protection_max_master}
                      ceilingDb={mixer.protection_ceiling_db}
                    />
                  </div>

                  <div className="flex flex-col gap-2">
                    {/* Output (Master Bus) */}
                    <div className="@container relative z-30 rounded-2xl border border-white/[0.06] bg-[#1c1e24]">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5 @[600px]:flex-nowrap sm:px-4">
                        <div className="flex min-w-0 flex-1 items-center gap-2.5 @[600px]:w-[162px] @[600px]:flex-none @[720px]:w-[180px]">
                          <WarmTooltip
                            content={mixer.master_mute ? "Unmute Master Output" : "Mute Master Output"}
                            side="right"
                            surfaceColor="#242730"
                            inkColor="#f4f5f7"
                            size="sm"
                          >
                            <div className="inline-flex shrink-0">
                              <LiveOrbBadge
                                gpuEnabled={perfMode !== "eco" && !windowMinimized}
                                muted={mixer.master_mute}
                                onToggleMute={() => patchMixer({ master_mute: !mixer.master_mute })}
                              />
                            </div>
                          </WarmTooltip>
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-medium text-zinc-100">Output</div>
                            <div className="truncate text-[11px] text-zinc-500">Master Bus</div>
                          </div>
                        </div>

                        <div className="order-3 flex w-full items-center gap-2.5 @[600px]:order-2 @[600px]:min-w-[115px] @[600px]:w-auto @[600px]:flex-1">
                          <div className="min-w-0 flex-1">
                            <PillVolumeSlider
                              value={effectiveMaster}
                              min={0}
                              max={masterMax}
                              muted={mixer.master_mute}
                              ariaLabel="Master Output Volume"
                              onChange={(v) => patchMixer({ master_vol: v })}
                              onToggleMute={() => patchMixer({ master_mute: !mixer.master_mute })}
                              onUnmute={() => patchMixer({ master_mute: false })}
                            />
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="w-9 text-right font-mono text-xs text-zinc-400 tabular-nums">
                              {effectiveMaster}%
                            </span>
                            <LiveLedMeter channel="master" muted={mixer.master_mute} />
                          </div>
                        </div>

                        <div className="order-2 flex shrink-0 items-center gap-2 @[600px]:order-3">
                          <div className="w-[155px] @[420px]:w-[185px] @[720px]:w-[210px]">
                            <WarmTooltip
                              content="Volume protection & sync calibration"
                              surfaceColor="#242730"
                              inkColor="#f4f5f7"
                              size="sm"
                            >
                              <button
                                type="button"
                                onClick={() => setSystemDrawerOpen((v) => !v)}
                                className="flex h-8 w-full items-center justify-between rounded-lg bg-[#272930] px-2.5 text-xs font-medium text-zinc-200 transition hover:bg-[#31343d]"
                              >
                                <span className="flex items-center gap-1.5 truncate">
                                  {mixer.protection_enabled ? (
                                    <ShieldCheck size={14} className="shrink-0 text-[#22c55e]" />
                                  ) : (
                                    <ShieldWarning size={14} className="shrink-0 text-amber-400" />
                                  )}
                                  <span className="truncate">
                                    {mixer.protection_enabled
                                      ? `Guard ${mixer.protection_max_master}% • ${mixer.protection_ceiling_db}dB`
                                      : "Guard Off (200% Max)"}
                                  </span>
                                </span>
                              </button>
                            </WarmTooltip>
                          </div>

                          <WarmTooltip
                            content="Volume protection & sync calibration"
                            surfaceColor="#242730"
                            inkColor="#f4f5f7"
                            size="sm"
                          >
                            <button
                              type="button"
                              onClick={() => setSystemDrawerOpen((v) => !v)}
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition ${
                                systemDrawerOpen
                                  ? "bg-white/10 text-white"
                                  : "text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
                              }`}
                            >
                              {systemDrawerOpen ? <X size={15} weight="bold" /> : <SlidersHorizontal size={16} />}
                            </button>
                          </WarmTooltip>
                        </div>
                      </div>

                      <SmoothCollapse open={systemDrawerOpen}>
                        <Suspense
                          fallback={
                            <div className="rounded-b-2xl border-t border-white/[0.06] bg-[#16181d] px-4 py-6 text-center text-xs text-zinc-500">
                              Loading Protection Controls...
                            </div>
                          }
                        >
                          <SystemProtectionDrawer
                            mixer={mixer}
                            autostart={autostart}
                            appVersion={appVersion}
                            autoUpdate={autoUpdate}
                            updateInfo={updateInfo}
                            checkingUpdate={checkingUpdate}
                            installingUpdate={installingUpdate}
                            updateProgress={updateProgress}
                            updateError={updateError}
                            calibrating={calibrating}
                            calStatus={calStatus}
                            calError={calError}
                            onPatch={patchMixer}
                            onToggleAutostart={(c) => void toggleAutostart(c)}
                            onToggleAutoUpdate={(c) => void toggleAutoUpdate(c)}
                            onCheckUpdate={() => void handleCheckUpdate()}
                            onInstallUpdate={() => void handleInstallUpdate()}
                            onOpenReleasePage={handleOpenReleasePage}
                            onAutoCalibrate={() => void handleAutoCalibrate()}
                            onExportProfile={() => void handleExportProfile()}
                            onImportProfile={() => void handleImportProfile()}
                            onResetFactory={() => void handleResetFactory()}
                          />
                        </Suspense>
                      </SmoothCollapse>
                    </div>

                    {/* Input (System Loopback) */}
                    <div className="@container relative z-20 rounded-2xl border border-white/[0.06] bg-[#1c1e24]">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5 @[600px]:flex-nowrap sm:px-4">
                        <div className="flex min-w-0 flex-1 items-center gap-2.5 @[600px]:w-[162px] @[600px]:flex-none @[720px]:w-[180px]">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/[0.07] text-zinc-300">
                            <Record size={17} />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-[13px] font-medium text-zinc-100">Input</div>
                            <div className="truncate text-[11px] text-zinc-500">System Loopback</div>
                          </div>
                        </div>

                        <div className="order-3 flex w-full items-center gap-2.5 @[600px]:order-2 @[600px]:min-w-[115px] @[600px]:w-auto @[600px]:flex-1">
                          <div className="min-w-0 flex-1">
                            <PillVolumeSlider
                              value={winVols.input ? Math.round(winVols.input.volume_pct) : 98}
                              min={0}
                              max={100}
                              muted={Boolean(winVols.input?.mute)}
                              disabled
                              ariaLabel="Capture Loopback Unity"
                              onChange={() => {}}
                            />
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="w-9 text-right font-mono text-xs text-zinc-400 tabular-nums">
                              {winVols.input ? `${Math.round(winVols.input.volume_pct)}%` : "98%"}
                            </span>
                            <LiveLedMeter channel="in" />
                          </div>
                        </div>

                        <div className="order-2 flex shrink-0 items-center gap-2 @[600px]:order-3">
                          <div className="w-[155px] @[420px]:w-[185px] @[720px]:w-[210px]">
                            <GlideSelect
                              options={inputOptions}
                              value={selected.input_id}
                              size="md"
                              menuWidth={240}
                              align="right"
                              accentColor="#ffffff"
                              surfaceColor="#272930"
                              highlightColor="#353842"
                              textColor="#eceef2"
                              className="w-full [&>button]:w-full [&>button]:justify-between"
                              onChange={(v) => void handleDeviceChange("input_id", v)}
                            />
                          </div>

                          <WarmTooltip
                            content="Loopback capture follows your Windows device level"
                            side="left"
                            surfaceColor="#242730"
                            inkColor="#f4f5f7"
                            size="sm"
                          >
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center text-zinc-700">
                              <SlidersHorizontal size={16} />
                            </div>
                          </WarmTooltip>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                {/* ACTIVE SPEAKERS SECTION (4.2 HYBRID: INTEX IT-3000 2.2 + LAPTOP 2.0) */}
                <section>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-2">
                      <h2 className="text-xs font-medium text-zinc-400">
                        Active speakers
                      </h2>
                      <span className="rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                        {showThirdSpeaker ? "3 Outputs" : "2 Outputs"}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* Quick Wired AUX vs Bluetooth 4.2 Mode Switcher */}
                      <div className="inline-flex items-center rounded-lg border border-white/[0.07] bg-[#141519] p-0.5">
                        <WarmTooltip
                          content="Mode 1: Wired AUX Primary + Built-in Speakers (0 ms zero-lag 4.2)"
                          surfaceColor="#242730"
                          inkColor="#f4f5f7"
                          size="sm"
                        >
                          <button
                            type="button"
                            onClick={() => void switchIntexMode("wired")}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition ${
                              !intexIsWireless && Boolean(selected.intex_id)
                                ? "bg-emerald-500/20 text-emerald-200 shadow-xs"
                                : "text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            <Plugs size={11} />
                            Wired AUX
                          </button>
                        </WarmTooltip>

                        <WarmTooltip
                          content="Mode 2: Bluetooth Primary + Built-in Speakers (phase-locked 4.2)"
                          surfaceColor="#242730"
                          inkColor="#f4f5f7"
                          size="sm"
                        >
                          <button
                            type="button"
                            onClick={() => void switchIntexMode("bt")}
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition ${
                              intexIsWireless
                                ? "bg-sky-500/20 text-sky-200 shadow-xs"
                                : "text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            <Bluetooth size={11} />
                            Bluetooth
                          </button>
                        </WarmTooltip>
                      </div>

                      {showThirdSpeaker && (
                        <WarmTooltip
                          content="Mirror Primary sync delay onto Laptop speakers automatically"
                          surfaceColor="#242730"
                          inkColor="#f4f5f7"
                          size="sm"
                        >
                          <button
                            type="button"
                            onClick={toggleDelayLink}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition ${
                              delayLinked
                                ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300"
                                : "border-white/[0.08] bg-[#202228] text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {delayLinked ? <LinkSimple size={12} /> : <LinkBreak size={12} />}
                            {delayLinked ? `Linked (${mixer.intex_delay_ms} ms)` : "Unlinked"}
                          </button>
                        </WarmTooltip>
                      )}

                      <WarmTooltip
                        content={showThirdSpeaker ? "Hide optional 3rd speaker (return to clean 4.2 view)" : "Optionally add a 3rd speaker channel"}
                        surfaceColor="#242730"
                        inkColor="#f4f5f7"
                        size="sm"
                      >
                        <button
                          type="button"
                          onClick={() => void toggleThirdSpeaker()}
                          className="inline-flex items-center gap-1 rounded-md border border-white/[0.07] bg-[#202228] px-2 py-0.5 text-[10.5px] font-medium text-zinc-400 transition hover:bg-[#2a2d35] hover:text-zinc-200"
                        >
                          {showThirdSpeaker ? <X size={10} /> : <Plus size={10} />}
                          {showThirdSpeaker ? "Hide 3rd" : "3rd"}
                        </button>
                      </WarmTooltip>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <SpeakerRow
                      role="intex"
                      name={roleLabels.intex}
                      sublabel={intexIsWireless ? "Bluetooth" : "Wired"}
                      icon={intexIsWireless ? <Bluetooth size={17} /> : <SpeakerHigh size={17} />}
                      expanded={expandedRole === "intex"}
                      onToggleExpand={toggleIntexExpand}
                      mixer={mixer}
                      selectedDeviceId={selected.intex_id}
                      outputOptions={outputOptions}
                      winVol={winVols.intex}
                      intexIsWireless={intexIsWireless}
                      showThirdSpeaker={showThirdSpeaker}
                      onDeviceChange={onIntexDev}
                      onPatch={patchMixer}
                      onSetWinVol={handleSetWinVol}
                      onPinWinVol={handlePinWinVol}
                      onRename={handleRenameRole}
                    />

                    <SpeakerRow
                      role="laptop"
                      name={roleLabels.laptop}
                      sublabel="Near-Field"
                      icon={<Laptop size={17} />}
                      expanded={expandedRole === "laptop"}
                      onToggleExpand={toggleLaptopExpand}
                      mixer={mixer}
                      selectedDeviceId={selected.laptop_id}
                      outputOptions={outputOptions}
                      winVol={winVols.laptop}
                      intexIsWireless={intexIsWireless}
                      showThirdSpeaker={showThirdSpeaker}
                      onDeviceChange={onLaptopDev}
                      onPatch={patchMixer}
                      onSetWinVol={handleSetWinVol}
                      onPinWinVol={handlePinWinVol}
                      onRename={handleRenameRole}
                    />

                    {showThirdSpeaker && (
                      <SpeakerRow
                        role="boat"
                        name={roleLabels.boat}
                        sublabel="Optional · Fill"
                        icon={<Bluetooth size={17} />}
                        expanded={expandedRole === "boat"}
                        onToggleExpand={toggleBoatExpand}
                        mixer={mixer}
                        selectedDeviceId={selected.boat_id}
                        outputOptions={outputOptions}
                        winVol={winVols.boat}
                        intexIsWireless={intexIsWireless}
                        showThirdSpeaker={showThirdSpeaker}
                        onDeviceChange={onBoatDev}
                        onPatch={patchMixer}
                        onSetWinVol={handleSetWinVol}
                        onPinWinVol={handlePinWinVol}
                        onRename={handleRenameRole}
                      />
                    )}

                    {/* First-run setup hint shown only when no virtual loopback cable is detected */}
                    {devices && !devices.has_virtual_cable && !vbTipDismissed && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/20 bg-sky-500/[0.06] px-3.5 py-2 text-[11px] text-sky-100/90">
                        <span className="min-w-0">
                          No virtual loopback cable detected. Install{" "}
                          <button
                            type="button"
                            onClick={() => handleOpenReleasePage("https://vb-audio.com/Cable/")}
                            className="font-semibold text-sky-300 underline underline-offset-2 hover:text-sky-200"
                          >
                            VB-Audio Virtual Cable
                          </button>{" "}
                          (or pick an existing loopback input) for system-wide routing.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setVbTipDismissed(true);
                            try {
                              localStorage.setItem("phasemix_vb_tip_dismissed", "1");
                            } catch {}
                          }}
                          aria-label="Dismiss virtual cable tip"
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-sky-200/70 transition hover:bg-sky-500/20 hover:text-white"
                        >
                          <X size={11} weight="bold" />
                        </button>
                      </div>
                    )}

                    {/* Compact 1-line Quick Sync & Check bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.06] bg-[#1a1c21] px-3.5 py-2 sm:px-4">
                      <span className="text-[11px] font-medium text-zinc-400">
                        Quick Sync
                        {mixer.calibrated_delay_ms != null && (
                          <span className="ml-2 rounded bg-emerald-500/12 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                            {mixer.calibrated_delay_ms} ms
                          </span>
                        )}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <ProfileSwitcher
                          profiles={profiles}
                          activeProfileId={activeProfileId}
                          onApply={(p) => void handleApplyProfile(p)}
                          onSave={handleSaveProfile}
                          onDelete={handleDeleteProfile}
                        />
                        <button
                          type="button"
                          onClick={() => setWizardOpen(true)}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/[0.06] bg-[#22242b] px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-[#2b2e37] hover:text-white"
                        >
                          <Compass size={12} />
                          Setup
                        </button>
                        <button
                          type="button"
                          disabled={calibrating}
                          onClick={() => void handleAutoCalibrate()}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                            calibrating
                              ? "cursor-wait border-emerald-500/40 bg-emerald-500/15 text-emerald-200 animate-pulse"
                              : "border-white/[0.09] bg-white/[0.07] text-zinc-100 hover:bg-white/[0.13]"
                          }`}
                        >
                          <Microphone size={12} weight={calibrating ? "fill" : "regular"} />
                          {calibrating ? "Measuring..." : "Auto-Align"}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            patchMixer({ test_mode: mixer.test_mode === "click" ? "off" : "click" })
                          }
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                            mixer.test_mode === "click"
                              ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                              : "border-white/[0.06] bg-[#22242b] text-zinc-300 hover:bg-[#2b2e37] hover:text-white"
                          }`}
                        >
                          <Metronome size={12} />
                          Click
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            patchMixer({ test_mode: mixer.test_mode === "lr" ? "off" : "lr" })
                          }
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                            mixer.test_mode === "lr"
                              ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                              : "border-white/[0.06] bg-[#22242b] text-zinc-300 hover:bg-[#2b2e37] hover:text-white"
                          }`}
                        >
                          <ArrowsLeftRight size={12} />
                          L/R
                        </button>
                        {mixer.test_mode !== "off" && (
                          <button
                            type="button"
                            onClick={() => patchMixer({ test_mode: "off" })}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/25"
                          >
                            <Stop size={11} />
                            Stop
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </section>
              </div>

              {/* RIGHT 5 COLS: 3D SOUNDSTAGE + POSITION PRESETS */}
              {!compactMode && (
                <div className="flex min-w-0 flex-col gap-4 xl:col-span-5">
                  <section className="flex h-full flex-col">
                    <div className="mb-2 flex items-center justify-between gap-2 px-1">
                      <h2 className="truncate text-xs font-medium text-zinc-400">
                        Soundstage &amp; Presets
                      </h2>
                      <WarmTooltip
                        content="Toggle live 3D room soundstage visualizer"
                        surfaceColor="#242730"
                        inkColor="#f4f5f7"
                        size="sm"
                      >
                        <button
                          type="button"
                          onClick={() => setStageOpen((v) => !v)}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#22242b] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-[#2b2e37] hover:text-white"
                        >
                          <Cube size={13} />
                          {stageOpen ? "Hide 3D Room" : "Show 3D Room"}
                        </button>
                      </WarmTooltip>
                    </div>

                    <div className="flex flex-1 flex-col gap-3.5 rounded-2xl border border-white/[0.06] bg-[#1a1c21] p-3.5 sm:p-4">
                      <SmoothCollapse open={stageOpen}>
                        <Suspense
                          fallback={
                            <div className="flex h-[240px] items-center justify-center rounded-xl border border-white/[0.06] bg-[#141519] text-xs text-zinc-500 sm:h-[280px] xl:h-[300px]">
                              Loading 3D Speaker Stage...
                            </div>
                          }
                        >
                          <SpeakerStage3D
                            mixer={mixer}
                            targetFps={perfMode === "eco" ? 24 : 60}
                            paused={!stageOpen || compactMode || windowMinimized}
                            intexIsWireless={intexIsWireless}
                            showThirdSpeaker={showThirdSpeaker}
                            roleLabels={roleLabels}
                            onSoloRole={handle3dSolo}
                          />
                        </Suspense>
                      </SmoothCollapse>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-2">
                        {POSITION_PRESETS.map((p) => {
                          const active = mixer.position_preset === p.id;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => applyPreset(p)}
                              className={`flex min-w-0 flex-col justify-between gap-1 rounded-xl border p-3 text-left transition ${
                                active
                                  ? "border-white/30 bg-white/[0.09] shadow-sm"
                                  : "border-white/[0.05] bg-[#141519] hover:border-white/[0.12] hover:bg-[#1d1f26]"
                              }`}
                            >
                              <div className="flex w-full items-center justify-between gap-2">
                                <span
                                  className={`flex min-w-0 items-center gap-1.5 truncate text-xs font-medium ${
                                    active ? "text-white" : "text-zinc-200"
                                  }`}
                                >
                                  <span className="shrink-0">{presetIcon(p.id)}</span>
                                  <span className="truncate">{p.name}</span>
                                </span>
                                <span className="shrink-0 rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[9px] text-zinc-400">
                                  {p.badge}
                                </span>
                              </div>
                              <p className="text-[11px] leading-snug text-zinc-500">{p.subtitle}</p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </section>
                </div>
              )}
            </div>

            <LiveTelemetryFooter showThirdSpeaker={showThirdSpeaker} />
          </div>
        </motion.div>

        <FirstRunWizardModal
          open={wizardOpen}
          hasVirtualCable={Boolean(devices?.has_virtual_cable)}
          selected={selected}
          inputOptions={inputOptions}
          outputOptions={outputOptions}
          calibratedDelayMs={mixer.calibrated_delay_ms}
          calibrating={calibrating}
          onClose={(dismissFuture) => {
            setWizardOpen(false);
            if (dismissFuture) setWizardDismissed(true);
          }}
          onSelectDevice={(k, v) => void handleDeviceChange(k, v)}
          onOpenExternal={handleOpenReleasePage}
          onAutoCalibrate={() => void handleAutoCalibrate()}
          onTestClick={() => patchMixer({ test_mode: mixer.test_mode === "click" ? "off" : "click" })}
        />

        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast.text}
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={{ duration: 0.18 }}
              className={`pointer-events-none fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium shadow-2xl backdrop-blur-md ${
                toast.tone === "success"
                  ? "border-emerald-500/40 bg-emerald-950/85 text-emerald-200"
                  : toast.tone === "warn"
                    ? "border-amber-500/40 bg-amber-950/85 text-amber-200"
                    : "border-white/15 bg-[#1b1d24]/95 text-zinc-100"
              }`}
            >
              {toast.tone === "success" ? (
                <CheckCircle size={15} className="text-emerald-400" weight="fill" />
              ) : toast.tone === "warn" ? (
                <ShieldWarning size={15} className="text-amber-400" weight="fill" />
              ) : (
                <Sliders size={14} className="text-zinc-300" />
              )}
              <span>{toast.text}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </WarmTooltipGroup>
  );
}

export default App;

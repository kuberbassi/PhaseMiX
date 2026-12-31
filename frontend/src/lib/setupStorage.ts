import type { MixerState, Role, StatusPayload } from "@/types/mixer";

export interface SavedSetupProfile {
  id: string;
  name: string;
  updatedAt: number;
  selected: StatusPayload["selected"];
  roleLabels: Record<Role, string>;
  showThirdSpeaker: boolean;
  mixer: Partial<MixerState>;
}

export interface PairDelayRecord {
  intex_delay_ms: number;
  laptop_delay_ms: number;
  boat_delay_ms: number;
  calibrated_delay_ms?: number | null;
  updatedAt: number;
}

const PROFILES_KEY = "phasemix_saved_profiles";
const PAIR_DELAYS_KEY = "phasemix_pair_delays";
const WIZARD_DISMISSED_KEY = "phasemix_wizard_dismissed";

const MAX_PROFILES = 24;
const MAX_PAIR_RECORDS = 48;

export function makePairKey(selected: StatusPayload["selected"]): string {
  const a = (selected.intex_id || "").trim();
  const b = (selected.laptop_id || "").trim();
  const c = (selected.boat_id || "").trim();
  if (!a && !b && !c) return "";
  return `${a}||${b}||${c}`;
}

export function loadProfiles(): SavedSetupProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is SavedSetupProfile =>
        p &&
        typeof p.id === "string" &&
        typeof p.name === "string" &&
        p.selected &&
        typeof p.mixer === "object"
    );
  } catch {
    return [];
  }
}

export function persistProfiles(profiles: SavedSetupProfile[]): SavedSetupProfile[] {
  const capped = profiles.slice(0, MAX_PROFILES);
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(capped));
  } catch {
    // Ignore storage quota errors
  }
  return capped;
}

export function loadPairDelay(selected: StatusPayload["selected"]): PairDelayRecord | null {
  const key = makePairKey(selected);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(PAIR_DELAYS_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, PairDelayRecord>;
    const rec = map?.[key];
    if (
      !rec ||
      typeof rec.intex_delay_ms !== "number" ||
      typeof rec.laptop_delay_ms !== "number"
    ) {
      return null;
    }
    return rec;
  } catch {
    return null;
  }
}

export function savePairDelay(
  selected: StatusPayload["selected"],
  record: Omit<PairDelayRecord, "updatedAt">
): void {
  const key = makePairKey(selected);
  if (!key) return;
  try {
    const raw = localStorage.getItem(PAIR_DELAYS_KEY);
    const map: Record<string, PairDelayRecord> = raw ? (JSON.parse(raw) as Record<string, PairDelayRecord>) : {};
    map[key] = { ...record, updatedAt: Date.now() };
    const entries = Object.entries(map);
    if (entries.length > MAX_PAIR_RECORDS) {
      entries.sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0));
      const trimmed: Record<string, PairDelayRecord> = {};
      for (const [k, v] of entries.slice(0, MAX_PAIR_RECORDS)) {
        trimmed[k] = v;
      }
      localStorage.setItem(PAIR_DELAYS_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(PAIR_DELAYS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function isWizardDismissed(): boolean {
  try {
    return localStorage.getItem(WIZARD_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setWizardDismissed(dismissed: boolean): void {
  try {
    localStorage.setItem(WIZARD_DISMISSED_KEY, dismissed ? "1" : "0");
  } catch {
    // Ignore storage quota errors
  }
}

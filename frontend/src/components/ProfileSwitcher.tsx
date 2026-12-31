import { memo, useEffect, useRef, useState } from "react";
import { BookmarkSimple, Check, FloppyDisk, Trash, X } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import type { SavedSetupProfile } from "@/lib/setupStorage";

interface ProfileSwitcherProps {
  profiles: SavedSetupProfile[];
  activeProfileId: string | null;
  onApply: (profile: SavedSetupProfile) => void;
  onSave: (name: string) => void;
  onDelete: (id: string) => void;
}

export const ProfileSwitcher = memo(function ProfileSwitcher({
  profiles,
  activeProfileId,
  onApply,
  onSave,
  onDelete,
}: ProfileSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setSaving(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setSaving(false);
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const active = profiles.find((p) => p.id === activeProfileId) ?? null;

  const commitSave = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    onSave(trimmed);
    setName("");
    setSaving(false);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
          open || active
            ? "border-white/20 bg-white/[0.1] text-zinc-100"
            : "border-white/[0.07] bg-[#22242b] text-zinc-300 hover:bg-[#2b2e37] hover:text-white"
        }`}
      >
        <BookmarkSimple size={12} weight={active ? "fill" : "regular"} />
        <span className="max-w-[96px] truncate">{active ? active.name : "Profiles"}</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.97 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="pm-scroll absolute right-0 bottom-[calc(100%+8px)] z-50 w-[264px] max-h-[300px] overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#1d2027]/95 p-2 shadow-[0_18px_48px_rgba(0,0,0,0.72)] backdrop-blur-xl"
          >
            <div className="mb-1.5 flex items-center justify-between px-2 py-0.5">
              <span className="text-[11px] font-semibold text-zinc-200">Saved Setups</span>
              <button
                type="button"
                onClick={() => {
                  setSaving((v) => !v);
                  setName("");
                }}
                className="inline-flex items-center gap-1 rounded-md bg-white/[0.08] px-2 py-0.5 text-[10.5px] font-medium text-zinc-100 transition hover:bg-white/[0.14]"
              >
                {saving ? <X size={10} /> : <FloppyDisk size={11} />}
                {saving ? "Cancel" : "Save current"}
              </button>
            </div>

            {saving && (
              <div className="mb-2 flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#14161b] p-1.5">
                <input
                  type="text"
                  autoFocus
                  maxLength={28}
                  placeholder="e.g. Desk Speakers, Late Night"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitSave();
                  }}
                  className="min-w-0 flex-1 bg-transparent px-1.5 text-[11.5px] text-zinc-100 placeholder:text-zinc-500 outline-none"
                />
                <button
                  type="button"
                  disabled={!name.trim()}
                  onClick={commitSave}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-emerald-500/20 text-emerald-300 transition hover:bg-emerald-500/30 disabled:opacity-40"
                  aria-label="Save setup profile"
                >
                  <Check size={12} weight="bold" />
                </button>
              </div>
            )}

            {profiles.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.08] px-3 py-4 text-center text-[11px] leading-relaxed text-zinc-500">
                Save your current speaker mapping, custom names, EQ &amp; delays for 1-click switching.
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                {profiles.map((p) => {
                  const isActive = p.id === activeProfileId;
                  return (
                    <div
                      key={p.id}
                      className={`group flex items-center gap-1.5 rounded-xl px-2 py-1.5 transition ${
                        isActive ? "bg-white/[0.1]" : "hover:bg-white/[0.06]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onApply(p);
                          setOpen(false);
                        }}
                        className="flex min-w-0 flex-1 flex-col text-left"
                      >
                        <span className="truncate text-[12px] font-medium text-zinc-100">
                          {p.name}
                        </span>
                        <span className="truncate text-[10px] text-zinc-500">
                          {p.showThirdSpeaker ? "3 outputs" : "2 outputs"} ·{" "}
                          {p.roleLabels.intex}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDelete(p.id)}
                        aria-label={`Delete profile ${p.name}`}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-500 opacity-70 transition hover:bg-rose-500/15 hover:text-rose-300 hover:opacity-100"
                      >
                        <Trash size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

import { useEffect, useRef, useState, type ReactNode } from "react";

interface SmoothCollapseProps {
  open: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * Silky grid-row + compositor opacity/transform drawer transition.
 * Defers first mount until opened once, then animates cleanly from frame 0
 * with no pop-in flash, and marks closed content `inert`.
 */
export function SmoothCollapse({ open, children, className = "" }: SmoothCollapseProps) {
  const [hasOpened, setHasOpened] = useState(open);
  const [visualOpen, setVisualOpen] = useState(open);
  const innerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      if (!hasOpened) {
        setHasOpened(true);
        const raf = requestAnimationFrame(() => setVisualOpen(true));
        return () => cancelAnimationFrame(raf);
      }
      setVisualOpen(true);
      return undefined;
    }
    setVisualOpen(false);
    return undefined;
  }, [open, hasOpened]);

  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    if (open) {
      el.removeAttribute("inert");
    } else {
      el.setAttribute("inert", "");
    }
  }, [open, hasOpened]);

  return (
    <div
      className={`grid transition-[grid-template-rows,opacity] ease-[cubic-bezier(0.16,1,0.3,1)] ${
        visualOpen
          ? "grid-rows-[1fr] opacity-100 duration-[320ms]"
          : "pointer-events-none grid-rows-[0fr] opacity-0 duration-[220ms]"
      } ${className}`}
      aria-hidden={!open}
    >
      <div
        ref={innerRef}
        className={`overflow-hidden transition-[transform,opacity] ease-[cubic-bezier(0.16,1,0.3,1)] ${
          visualOpen
            ? "visible translate-y-0 scale-100 opacity-100 duration-[320ms]"
            : "invisible -translate-y-1.5 scale-[0.99] opacity-0 duration-[220ms]"
        }`}
      >
        {hasOpened ? children : null}
      </div>
    </div>
  );
}

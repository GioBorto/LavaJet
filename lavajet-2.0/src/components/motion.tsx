import { useEffect, useRef, type PointerEvent, type ReactNode, type UIEvent } from "react";

const prefersCalm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The yellow button of each step. It leans slightly towards the mouse and, while the server
 * works, shrinks into an activity bar. Its place in the layout never changes size.
 */
export function PressButton({ busy = false, busyLabel = "", children, disabled = false, onClick, type = "button" }: {
  busy?: boolean;
  busyLabel?: string;
  children: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  type?: "button" | "submit";
}) {
  function lean(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse" || busy || disabled || prefersCalm()) return;
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    event.currentTarget.style.setProperty("--lean", `${(x * 14).toFixed(1)}px ${(y * 8).toFixed(1)}px`);
  }

  return (
    <div
      className={busy ? "press busy" : "press"}
      onPointerLeave={(event) => event.currentTarget.style.removeProperty("--lean")}
      onPointerMove={lean}
    >
      <button aria-busy={busy} className="button" disabled={busy || disabled} onClick={onClick} type={type}>
        <span>{children}</span>
      </button>
      <small role="status">{busy ? busyLabel : ""}</small>
    </div>
  );
}

/** The row of days. The cards lean with the speed of the swipe and settle when it stops. */
export function DayStrip({ children, label }: { children: ReactNode; label: string }) {
  const last = useRef({ left: 0, time: 0 });
  const settle = useRef(0);
  useEffect(() => () => window.clearTimeout(settle.current), []);

  function tilt(event: UIEvent<HTMLDivElement>) {
    if (prefersCalm()) return;
    const strip = event.currentTarget;
    const now = performance.now();
    const elapsed = now - last.current.time;
    const speed = elapsed < 100 ? (strip.scrollLeft - last.current.left) / Math.max(elapsed, 8) : 0;
    last.current = { left: strip.scrollLeft, time: now };
    strip.style.setProperty("--tilt", `${Math.max(-8, Math.min(8, speed * -5)).toFixed(1)}deg`);
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => strip.style.removeProperty("--tilt"), 90);
  }

  return <div className="days" role="group" aria-label={label} onScroll={tilt}>{children}</div>;
}

/** A drop that fills with water, then shows a check mark. */
export function WaterDrop() {
  return (
    <svg className="drop" viewBox="0 0 48 56" aria-hidden="true">
      <clipPath id="drop-shape"><path d="M24 3S6 23 6 35a18 18 0 0 0 36 0C42 23 24 3 24 3Z" /></clipPath>
      <g clipPath="url(#drop-shape)">
        <rect className="drop-empty" width="48" height="56" />
        <g className="drop-level"><path className="drop-wave" d="M-48 4q12-7 24 0t24 0 24 0 24 0 24 0 24 0V64H-48Z" /></g>
      </g>
      <path className="drop-check" pathLength={1} d="m16 36 6 6 11-12" />
    </svg>
  );
}

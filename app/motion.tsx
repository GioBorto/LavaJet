"use client";

import type { CSSProperties, PointerEvent, ReactNode } from "react";

const MAGNET_X = 8;
const MAGNET_Y = 4;

/** Pulls the button inside it slightly towards the mouse. Touch and reduced motion are left alone. */
export function Magnetic({ children }: { children: ReactNode }) {
  function pull(event: PointerEvent<HTMLDivElement>) {
    const zone = event.currentTarget;
    if (
      event.pointerType !== "mouse"
      || zone.querySelector("button:disabled")
      || window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      release(event);
      return;
    }
    const box = zone.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width - 0.5) * 2;
    const y = ((event.clientY - box.top) / box.height - 0.5) * 2;
    zone.style.setProperty("--magnet-x", `${(x * MAGNET_X).toFixed(1)}px`);
    zone.style.setProperty("--magnet-y", `${(y * MAGNET_Y).toFixed(1)}px`);
  }

  function release(event: PointerEvent<HTMLDivElement>) {
    event.currentTarget.style.removeProperty("--magnet-x");
    event.currentTarget.style.removeProperty("--magnet-y");
  }

  return (
    <div className="magnetic" onPointerMove={pull} onPointerLeave={release}>
      {children}
    </div>
  );
}

/** A button that collapses into an activity bar while the server works. */
export function ProgressButton({ busy, busyLabel, children, className, disabled, onClick }: {
  busy: boolean;
  busyLabel: string;
  children: ReactNode;
  className: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <div className={busy ? "progress-slot busy" : "progress-slot"}>
      <button
        aria-busy={busy}
        className={`button full-width ${className}`}
        disabled={busy || disabled}
        onClick={onClick}
        type="button"
      >
        <span className="progress-label">{children}</span>
      </button>
      <span className="progress-status" role="status">{busy ? busyLabel : ""}</span>
    </div>
  );
}

/** A water drop that fills up and then draws a check mark. */
export function LiquidDrop() {
  return (
    <svg className="liquid-drop" viewBox="0 0 48 56" aria-hidden="true">
      <clipPath id="liquid-drop-shape">
        <path d="M24 3C24 3 6 23 6 35a18 18 0 0 0 36 0C42 23 24 3 24 3Z" />
      </clipPath>
      <g clipPath="url(#liquid-drop-shape)">
        <rect className="liquid-empty" width="48" height="56" />
        <g className="liquid-level">
          <path className="liquid-wave" d="M-48 4q12-7 24 0t24 0 24 0 24 0 24 0 24 0V64H-48Z" />
        </g>
      </g>
      <path className="liquid-check" pathLength={1} d="m16 36 6 6 11-12" />
    </svg>
  );
}

/** Position of the gliding pill behind a row of equally wide buttons. */
export function pillStyle(index: number): CSSProperties {
  return { "--pill-index": index } as CSSProperties;
}

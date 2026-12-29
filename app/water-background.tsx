"use client";

import { useEffect, useRef } from "react";

const BUBBLES = [
  // layer, left %, top %, size px
  ["far", 8, 18, 22], ["far", 27, 62, 16], ["far", 46, 30, 26], ["far", 71, 74, 20], ["far", 88, 42, 24],
  ["mid", 4, 52, 46], ["mid", 34, 84, 38], ["mid", 63, 12, 42], ["mid", 92, 66, 54],
  ["near", 0, 82, 104], ["near", 86, 8, 92], ["near", 78, 90, 76],
] as const;

/**
 * Water behind the page. The content stays still while each layer shifts by a different
 * amount with scrolling, the pointer or the tilt of the phone, which gives the sense of depth.
 */
export default function WaterBackground() {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = root.current;
    if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const target = { x: 0, y: 0 };
    const current = { x: 0, y: 0, scroll: window.scrollY };
    let frame = 0;
    let restBeta: number | null = null;
    const clamp = (value: number) => Math.max(-1, Math.min(1, value));

    // Runs only until the layers catch up, so an idle page costs nothing.
    const move = () => {
      const gaps = [target.x - current.x, target.y - current.y, (window.scrollY - current.scroll) / 100];
      current.x += gaps[0] * 0.09;
      current.y += gaps[1] * 0.09;
      current.scroll += gaps[2] * 100 * 0.16;
      element.style.setProperty("--shift-x", current.x.toFixed(4));
      element.style.setProperty("--shift-y", current.y.toFixed(4));
      element.style.setProperty("--shift-scroll", `${(-current.scroll).toFixed(1)}px`);
      frame = gaps.some((gap) => Math.abs(gap) > 0.002) ? requestAnimationFrame(move) : 0;
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(move);
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      target.x = clamp((event.clientX / window.innerWidth) * 2 - 1);
      target.y = clamp((event.clientY / window.innerHeight) * 2 - 1);
      wake();
    };
    const onTilt = (event: DeviceOrientationEvent) => {
      if (event.gamma === null || event.beta === null) return;
      restBeta ??= event.beta;
      target.x = clamp(event.gamma / 28);
      target.y = clamp((event.beta - restBeta) / 28);
      wake();
    };

    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("deviceorientation", onTilt);
    wake();
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", wake);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("deviceorientation", onTilt);
    };
  }, []);

  return (
    <div className="water" ref={root} aria-hidden="true">
      <div className="water-light" />
      {(["far", "mid", "near"] as const).map((layer) => (
        <div className={`water-layer water-${layer}`} key={layer}>
          {BUBBLES.filter(([name]) => name === layer).map(([, left, top, size], index) => (
            <i
              key={left}
              style={{ left: `${left}%`, top: `${top}%`, width: size, height: size, animationDelay: `${index * -2.7}s` }}
            />
          ))}
        </div>
      ))}
      {["back", "front"].map((wave) => (
        <div className={`water-wave water-wave-${wave}`} key={wave}>
          <svg viewBox="0 0 2400 200" preserveAspectRatio="none">
            <path d="M0 60C200 0 400 0 600 60S1000 120 1200 60 1600 0 1800 60 2200 120 2400 60V200H0Z" />
          </svg>
        </div>
      ))}
    </div>
  );
}

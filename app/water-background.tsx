"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { daytimeAt } from "../lib/daytime";

const BUBBLES = [
  // layer, left %, top %, size px
  ["far", 8, 18, 22], ["far", 27, 62, 16], ["far", 46, 30, 26], ["far", 71, 74, 20], ["far", 88, 42, 24],
  ["mid", 4, 52, 46], ["mid", 34, 84, 38], ["mid", 63, 12, 42], ["mid", 92, 66, 54],
  ["near", 0, 82, 104], ["near", 86, 8, 92], ["near", 78, 90, 76],
] as const;

// Both repeat every 1200 units, half of the drawing, so the loop has no visible jump.
const CRESTS = [
  "M0 50C200 -10 400 -10 600 50S1000 110 1200 50 1600 -10 1800 50 2200 110 2400 50",
  "M0 60C100 20 200 10 300 45S500 95 620 60 820 5 940 40 1100 85 1200 60C1300 20 1400 10 1500 45S1700 95 1820 60 2020 5 2140 40 2300 85 2400 60",
];

// top %, crest height px, seconds per loop, depth px, tone, crest shape. Each one overlaps those above.
const WAVES = [
  [14, 64, 34, 5, "tint", 1],
  [27, 78, 27, 8, "deep", 0],
  [40, 70, 31, 12, "back", 1],
  [54, 88, 22, 17, "tint", 0],
  [67, 80, 25, 23, "back", 1],
  [80, 92, 16, 31, "front", 0],
] as const;

/**
 * Water behind the page. The content stays still while each layer shifts by a different
 * amount with scrolling, the pointer or the tilt of the phone, which gives the sense of depth.
 */
export default function WaterBackground() {
  const root = useRef<HTMLDivElement>(null);

  // Follows the clock while the page stays open; CSS fades from one tone to the next.
  useEffect(() => {
    const update = () => {
      document.documentElement.dataset.daytime = daytimeAt(new Date().getHours());
    };
    update();
    // Only later changes fade: the first paint already has the right tone.
    const ready = window.setTimeout(() => {
      document.documentElement.dataset.waterFade = "on";
    }, 1_000);
    const timer = window.setInterval(update, 60_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(ready);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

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
      {WAVES.map(([top, height, seconds, depth, tone, shape], index) => (
        <div
          className={`water-wave wave-${tone}`}
          key={top}
          style={{ top: `${top}%`, "--depth": depth } as CSSProperties}
        >
          <div style={{ animationDuration: `${seconds}s`, animationDirection: index % 2 ? "reverse" : "normal" }}>
            <svg viewBox="0 0 2400 100" preserveAspectRatio="none" style={{ height }}>
              <path d={`${CRESTS[shape]}V101H0Z`} />
              <path className="wave-crest" d={CRESTS[shape]} />
            </svg>
          </div>
        </div>
      ))}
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
    </div>
  );
}

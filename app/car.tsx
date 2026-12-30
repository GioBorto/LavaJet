import type { ReactNode } from "react";

/**
 * The LavaJet car. `dirt` goes from 0 (clean) to 4 (very dirty); each level shows one more
 * layer of mud, so the car gets cleaner as the booking moves forward.
 */
export default function Car({ dirt = 0, className = "", children }: {
  dirt?: number;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <svg className={`car ${className}`} viewBox="0 0 320 132" fill="none" aria-hidden="true" data-dirt={dirt}>
      {children}
      <path className="car-body" d="M20 98C13 79 17 62 28 50 44 28 78 15 124 15c44 0 71 13 94 40l50 8c25 4 37 15 37 35Z" />
      <path className="car-shade" d="M17 87c-1-1-3-1-4 1-2 5 0 11 5 11h283c7 0 9-5 8-12Z" />
      <path className="car-glass" d="M44 54c13-17 33-25 60-27v27H44Zm70-27c40-2 64 6 84 27h-84V27Z" />
      <path className="car-line" d="M109 24v64M204 58c4 10 5 20 3 30M119 66h17" />
      <path className="car-light" d="M277 66c12 3 20 9 23 17-13 1-24-5-23-17Z" />
      <path className="car-tail" d="M27 53c6 0 9 4 8 13-1 6-5 9-15 9 0-8 2-15 7-22Z" />
      <path className="car-shine" d="M128 72c26-2 50-2 72 0M56 46c8-7 17-10 28-12" />
      <g className="mud mud-1">
        <path d="M16 98c4-9 14-11 22-6 5-9 15-8 20 1l6 5H16Zm92 0c8-10 18-6 24-2 9-11 24-8 29 0 9-8 22-9 32-1l14 3h-99Zm163 0c5-9 15-12 22-5l12 5h-34Z" />
      </g>
      <g className="mud mud-2">
        <path d="M112 90c-6-9 2-17 11-13 2-9 16-9 18 0 9-2 13 9 5 13-10 6-26 6-34 0Zm64-5c-2-8 7-12 13-7 6-5 14 1 11 8-6 6-19 6-24-1Z" />
        <circle cx="166" cy="78" r="3" /><circle cx="105" cy="76" r="2.5" /><circle cx="209" cy="76" r="2.5" />
      </g>
      <g className="mud mud-3">
        <path d="M36 82c-3-8 5-14 13-9 5-8 17-4 16 5-7 9-22 11-29 4Zm206-3c-1-8 9-11 14-5 7-5 16 1 13 8-7 7-23 6-27-3Z" />
        <circle cx="75" cy="67" r="3.5" /><circle cx="236" cy="68" r="2.5" /><circle cx="150" cy="65" r="2.5" />
      </g>
      <g className="mud mud-4">
        <path d="M98 17c3 8 10 7 13 4 3 9 12 8 14 1 5 8 13 5 13-1 5 6 12 3 13-3-16-4-37-4-53-1Zm26 37c3-9 14-10 18-3 8-5 15 0 13 5-9 4-25 3-31-2Zm-76 0c2-8 11-9 15-4 6-4 12 0 11 4H48Z" />
        <circle cx="172" cy="43" r="3" /><circle cx="181" cy="49" r="2" /><circle cx="90" cy="38" r="2.5" />
      </g>
      {[68, 250].map((x) => (
        <g key={x}>
          <circle className="car-arch" cx={x} cy="99" r="26" />
          <g className="car-wheel">
            <circle className="car-tyre" cx={x} cy="103" r="22" />
            <circle className="car-rim" cx={x} cy="103" r="12.5" />
            <path className="car-spokes" d={`M${x} 91v24M${x - 10.4} 97l20.8 12M${x - 10.4} 109l20.8-12`} />
          </g>
        </g>
      ))}
    </svg>
  );
}

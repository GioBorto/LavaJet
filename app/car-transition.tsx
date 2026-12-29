/** Car that drives across the screen while one checkout page is swapped for the next. */
export default function CarTransition({ direction }: { direction: "forward" | "back" }) {
  return (
    <div className={`car-transition ${direction}`} aria-hidden="true">
      <div className="car-transition-sheet">
        <i className="bubble" /><i className="bubble" /><i className="bubble" />
        <i className="bubble" /><i className="bubble" /><i className="bubble" />
        <span className="car-transition-road" />
      </div>
      <svg className="car-transition-car" viewBox="0 0 200 92" fill="none">
        <path d="M2 40h22M-4 54h24M6 68h16" stroke="#fff" strokeOpacity=".6" strokeWidth="4" strokeLinecap="round" />
        <path d="M32 70V52c0-6 4-9 10-10l20-4 18-20c3-4 7-6 12-6h34c5 0 9 2 13 5l25 22 18 4c7 2 11 6 11 13v10c0 3-2 5-5 5H36c-2 0-4-1-4-1Z" fill="#fff" />
        <path d="m73 38 14-16c2-2 4-3 7-3h12v19H73Zm40-19h12c3 0 6 1 8 3l19 16h-39V19Z" fill="#8fc4ff" />
        <path d="M34 56h157" stroke="#cfe3fb" strokeWidth="3" />
        <path d="M184 48h8v7h-8z" fill="#ffd45e" />
        {[66, 160].map((x) => (
          <g className="car-transition-wheel" key={x}>
            <circle cx={x} cy="72" r="15" fill="#102138" />
            <circle cx={x} cy="72" r="7" fill="#dce8f6" />
            <path d={`M${x - 7} 72h14M${x} 65v14`} stroke="#102138" strokeWidth="2.5" />
          </g>
        ))}
      </svg>
    </div>
  );
}

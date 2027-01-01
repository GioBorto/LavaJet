import Car from "./car";

/** Car that drives across the screen while one checkout page is swapped for the next. */
export default function CarTransition({ direction, dirt }: { direction: "forward" | "back"; dirt: number }) {
  return (
    <div className={`car-transition ${direction}`} aria-hidden="true">
      <div className="car-transition-sheet">
        <i className="bubble" /><i className="bubble" /><i className="bubble" />
        <i className="bubble" /><i className="bubble" /><i className="bubble" />
        <span className="car-transition-road" />
      </div>
      <Car className="car-transition-car" dirt={dirt} />
    </div>
  );
}

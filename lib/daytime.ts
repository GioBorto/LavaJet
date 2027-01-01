/** Hour at which each water tone starts, on the visitor's own clock. Before the first one it is night. */
export const DAYTIMES = [
  [5, "dawn"],
  [8, "morning"],
  [12, "midday"],
  [16, "afternoon"],
  [19, "dusk"],
  [21, "night"],
] as const;

export type Daytime = typeof DAYTIMES[number][1];

export function daytimeAt(hour: number): Daytime {
  return DAYTIMES.filter(([start]) => hour >= start).at(-1)?.[1] ?? "night";
}

/** Runs before the first paint so the page never flashes the wrong blue. */
export const daytimeScript = `(function(){var h=new Date().getHours(),d="night";${
  JSON.stringify(DAYTIMES)
}.forEach(function(p){if(h>=p[0])d=p[1]});document.documentElement.dataset.daytime=d})()`;

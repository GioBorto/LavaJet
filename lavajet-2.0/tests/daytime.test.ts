import { afterEach, describe, expect, it, vi } from "vitest";
import { daytimeAt, daytimeScript } from "../src/lib/daytime";

describe("water tone by time of day", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("covers the whole day and agrees with the script that runs before the first paint", () => {
    expect([0, 4, 5, 8, 12, 16, 19, 21, 23].map(daytimeAt)).toEqual([
      "night", "night", "dawn", "morning", "midday", "afternoon", "dusk", "night", "night",
    ]);
    const dataset: Record<string, string> = {};
    vi.stubGlobal("document", { documentElement: { dataset } });
    vi.useFakeTimers();
    for (let hour = 0; hour < 24; hour += 1) {
      vi.setSystemTime(new Date(2027, 0, 4, hour, 30));
      new Function(daytimeScript)();
      expect(dataset.daytime).toBe(daytimeAt(hour));
    }
  });
});

import { describe, expect, it } from "vitest";
import { renderBookingCreatedEmail } from "../src/server/email";
import { busyInterval, getScheduleConfiguration, listAvailableDays, serviceMinutes } from "../src/server/schedule";

const configuration = getScheduleConfiguration({});
const at = (iso: string) => Date.parse(iso);

describe("schedule", () => {
  it("offers only starts that finish within working hours, skipping closed days", () => {
    // Friday 8 January 2027, 09:10 in Zurich: two hours of notice make 11:30 the first start.
    const days = listAvailableDays(90, [], configuration, at("2027-01-08T08:10:00Z"));
    expect(days.slice(0, 3).map((day) => day.date)).toEqual(["2027-01-08", "2027-01-09", "2027-01-11"]);
    expect(days[0].slots[0]).toBe("2027-01-08T10:30:00.000Z");
    expect(days[0].slots.at(-1)).toBe("2027-01-08T15:30:00.000Z");
    const holiday = getScheduleConfiguration({ BOOKING_CLOSED_DATES: "2027-01-09" });
    expect(listAvailableDays(90, [], holiday, at("2027-01-08T08:10:00Z"))[1].date).toBe("2027-01-11");
  });

  it("keeps the travel buffer on both sides of a booking", () => {
    const busy = [busyInterval(at("2027-01-11T10:00:00Z"), 60, configuration)]; // 11:00–12:00 + 30 min
    const monday = listAvailableDays(60, busy, configuration, at("2027-01-10T08:00:00Z"))[0];
    const times = monday.slots.map((slot) => slot.slice(11, 16));
    expect(times).toContain("08:30");
    for (const taken of ["09:00", "09:30", "10:00", "10:30", "11:00"]) expect(times).not.toContain(taken);
    expect(times).toContain("11:30");
  });

  it("opens at 08:00 local time before and after daylight saving changes", () => {
    const days = listAvailableDays(60, [], configuration, at("2027-03-26T20:00:00Z"));
    expect(days.find((day) => day.date === "2027-03-27")?.slots[0]).toBe("2027-03-27T07:00:00.000Z");
    expect(days.find((day) => day.date === "2027-03-29")?.slots[0]).toBe("2027-03-29T06:00:00.000Z");
  });

  it("reserves extra time for pickup and rejects invalid settings", () => {
    expect(serviceMinutes(90, "MOBILE_WASH", configuration)).toBe(90);
    expect(serviceMinutes(90, "PICKUP_WASH_RETURN", configuration)).toBe(150);
    expect(() => getScheduleConfiguration({ BOOKING_OPEN_DAYS: "7" })).toThrow();
    expect(() => getScheduleConfiguration({ BOOKING_CLOSE_TIME: "07:00" })).toThrow();
  });

  it("shows the local time in the email", () => {
    const html = renderBookingCreatedEmail({
      bookingId: "1", bookingCode: "LJ-1", customerName: "Ana", recipientEmail: "ana@example.ch",
      serviceName: "Completa", scheduledAt: new Date("2027-01-11T10:00:00Z"), addressLine: "Via 1",
      postalCode: null, city: null, totalCents: 9_900,
    });
    expect(html).toContain("11:00");
    expect(html).toContain("gennaio");
  });
});

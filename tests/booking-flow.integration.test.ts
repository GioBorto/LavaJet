import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { businessDate } from "../lib/schedule";

// Opt-in: needs a disposable, migrated and seeded database. It never falls back to DATABASE_URL.
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const OPERATOR_SECRET = "integration-operator-secret";

describe.skipIf(!testDatabaseUrl)("booking flow against PostgreSQL", () => {
  let availability: typeof import("../app/api/availability/route");
  let bookings: typeof import("../app/api/bookings/route");
  let payment: typeof import("../app/api/bookings/[id]/payment/route");
  let status: typeof import("../app/api/bookings/[id]/status/route");
  let schedule: typeof import("../app/api/schedule/route");
  let slots: typeof import("../app/api/schedule/slots/route");
  let blocks: typeof import("../app/api/schedule/blocks/route");
  let block: typeof import("../app/api/schedule/blocks/[id]/route");
  let move: typeof import("../app/api/bookings/[id]/schedule/route");
  let reverse: typeof import("../app/api/geocode/reverse/route");
  let signPlace: typeof import("../lib/place-signature")["signPlace"];
  let prisma: typeof import("../lib/prisma")["prisma"];
  let packageId: string;

  const operator = { Authorization: `Bearer ${OPERATOR_SECRET}`, "Content-Type": "application/json" };
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const json = (method: string, body: unknown, headers: Record<string, string>) =>
    new Request("http://localhost/api", { method, headers, body: JSON.stringify(body) });

  // `located` is what the server geocoded and signed; `tampered` is changed afterwards by the client.
  async function freeSlots(workflow = "MOBILE_WASH"): Promise<string[]> {
    const response = await availability.GET(
      new Request(`http://localhost/api/availability?packageId=${packageId}&workflow=${workflow}`),
    );
    const { days } = await response.json() as { days: Array<{ slots: string[] }> };
    return days.flatMap((day) => day.slots);
  }

  const confirmBooking = (id: string) => payment.POST(json("POST", { mode: "PAY_ON_SITE" }, {
    "Content-Type": "application/json",
    "Idempotency-Key": `test-${id}`,
  }), params(id));

  async function create(
    overrides: Record<string, unknown> = {},
    located: { lat?: number; lng?: number } = {},
    tampered: Record<string, unknown> = {},
  ) {
    const place = {
      street: "Via Lugano 1", postcode: "6815", city: "Melide", lat: 45.953, lng: 8.957, ...located,
    };
    return bookings.POST(json("POST", {
      customerName: "Cliente Test",
      customerEmail: null,
      vehicleDescription: "Fiat Panda TI 123",
      addressLine: "Via Lugano 1",
      selectedPlace: {
        label: "Via Lugano 1, 6815 Melide",
        ...place,
        signature: signPlace(place),
        ...tampered,
      },
      packageId,
      workflow: "MOBILE_WASH",
      scheduledAt: (await freeSlots())[0],
      ...overrides,
    }, { "Content-Type": "application/json", "x-real-ip": "192.0.2.10" }));
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      DATABASE_URL: testDatabaseUrl,
      DIRECT_URL: testDatabaseUrl,
      BOOKING_API_SECRET: OPERATOR_SECRET,
      BOOKING_RATE_LIMIT_HMAC_SECRET: "integration-rate-limit-secret-0123456789",
      BOOKING_RATE_LIMIT_MAX: "1000",
      BOOKING_MAX_DAYS_AHEAD: "60",
      MAX_SERVICE_RADIUS_KM: "25",
      TRAVEL_BANDS_KM: "5,10,15,20,25",
      TRAVEL_BANDS_FEES_CENTS: "0,500,1000,1500,2000",
    });
    delete process.env.RESEND_API_KEY;
    availability = await import("../app/api/availability/route");
    bookings = await import("../app/api/bookings/route");
    payment = await import("../app/api/bookings/[id]/payment/route");
    status = await import("../app/api/bookings/[id]/status/route");
    schedule = await import("../app/api/schedule/route");
    slots = await import("../app/api/schedule/slots/route");
    blocks = await import("../app/api/schedule/blocks/route");
    block = await import("../app/api/schedule/blocks/[id]/route");
    move = await import("../app/api/bookings/[id]/schedule/route");
    reverse = await import("../app/api/geocode/reverse/route");
    ({ signPlace } = await import("../lib/place-signature"));
    ({ prisma } = await import("../lib/prisma"));
    packageId = (await prisma.servicePackage.findUniqueOrThrow({ where: { slug: "completa" } })).id;
  });

  // Each test starts with an empty agenda in the disposable database.
  beforeEach(async () => {
    await prisma.booking.updateMany({ data: { status: "cancelled" } });
    await prisma.scheduleBlock.deleteMany();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("persists a booking and exposes to the operator every field the panel reads", async () => {
    const response = await create();
    expect(response.status).toBe(201);
    const { booking } = await response.json();

    const list = await bookings.GET(new Request("http://localhost/api/bookings?pageSize=100", { headers: operator }));
    const { items } = await list.json();
    expect(items.find((item: { id: string }) => item.id === booking.id)).toMatchObject({
      status: "pending",
      vehicleDescription: "Fiat Panda TI 123",
      addressLine: "Via Lugano 1",
      postalCode: "6815",
      city: "Melide",
      subtotalCents: 9_900,
      travelFeeCents: 0,
      totalCents: 9_900,
      customer: { name: "Cliente Test" },
      package: { name: "Completa" },
    });
  });

  it("charges the travel band on the server and rejects client prices and distant addresses", async () => {
    // About 8 km in a straight line, 10.8 km with the 1.35 road factor: third band.
    const farther = await create({}, { lat: 46.025 });
    expect(farther.status).toBe(201);
    expect((await farther.json()).quote).toMatchObject({ travelFeeCents: 1_000, totalCents: 10_900 });

    expect((await create({ totalCents: 1 })).status).toBe(400);
    const outside = await create({}, { lat: 47.3769, lng: 8.5417 });
    expect(outside.status).toBe(422);
    expect(await outside.json()).toEqual({ error: "out_of_service_area" });
  });

  it("rejects coordinates that the server did not issue for that address", async () => {
    const before = await prisma.booking.count();
    const zurichStreet = { street: "Bahnhofstrasse 1", postcode: "8001", city: "Zürich" };
    const swapped = await create({ addressLine: "Bahnhofstrasse 1" }, {}, zurichStreet);
    expect(swapped.status).toBe(422);
    expect(await swapped.json()).toEqual({ error: "address_location_mismatch" });
    expect((await create({}, { lat: 46.025 }, { lat: 45.953 })).status).toBe(422);
    expect((await create({}, {}, { signature: undefined })).status).toBe(400);
    expect((await create({ selectedPlace: null, lat: 45.953, lng: 8.957 })).status).toBe(400);
    expect(await prisma.booking.count()).toBe(before);
  });

  it("ignores an unsigned city or postal code sent next to a signed place", async () => {
    const response = await create({ postalCode: "8001", city: "Zürich" });
    expect((await response.json()).booking).toMatchObject({ postalCode: "6815", city: "Melide" });
  });

  it("accepts the address and signature returned for a GPS position", async () => {
    const gps = { lat: 45.9531234567, lng: 8.9571234567 };
    vi.stubGlobal("fetch", async () => Response.json({
      address: { road: "Via Cantonale", house_number: "2", town: "Melide" },
    }));
    let located: { address: { addressLine: string; postalCode?: string; city?: string }; signature: string };
    try {
      located = await (await reverse.POST(json("POST", gps, {}))).json();
    } finally {
      vi.unstubAllGlobals();
    }
    const street = located.address.addressLine;
    const response = await create({ addressLine: street }, {}, {
      ...gps, street, postcode: located.address.postalCode ?? "", city: located.address.city ?? "",
      signature: located.signature,
    });
    expect(response.status).toBe(201);
  });

  it("names the misconfiguration when the bands do not cover the radius", async () => {
    process.env.TRAVEL_BANDS_KM = "4,8,12,16,20";
    try {
      const response = await create();
      expect(response.status).toBe(503);
      expect((await response.json()).error).toBe("pricing_configuration_missing");
    } finally {
      process.env.TRAVEL_BANDS_KM = "5,10,15,20,25";
    }
  });

  it("confirms once and completes in order without an after photo", async () => {
    const { booking } = await (await create()).json();
    const confirm = () => confirmBooking(booking.id);
    expect(await (await confirm()).json()).toMatchObject({ idempotent: false, mode: "PAY_ON_SITE" });
    expect(await (await confirm()).json()).toMatchObject({ idempotent: true });

    const move = async (next: string, headers: Record<string, string> = operator) => {
      const response = await status.PATCH(json("PATCH", { status: next }, headers), params(booking.id));
      return { code: response.status, body: await response.json() };
    };
    expect((await move("on_the_way", { "Content-Type": "application/json" })).code).toBe(401);
    expect(await move("washing")).toMatchObject({ code: 409, body: { error: "invalid_transition" } });
    for (const next of ["on_the_way", "washing", "on_the_way", "washing", "inspection"]) {
      expect((await move(next)).code).toBe(200);
    }
    expect(await move("done")).toMatchObject({ code: 200, body: { notificationStatus: "SKIPPED" } });
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: booking.id } })).toBe(7);
    expect(await prisma.bookingStatusHistory.count({
      where: { bookingId: booking.id, fromStatus: "washing", toStatus: "on_the_way" },
    })).toBe(1);
    expect((await move("inspection")).code).toBe(409);
  });

  it("requires a time that the agenda offers", async () => {
    const [slot] = await freeSlots();
    expect((await create({ scheduledAt: undefined })).status).toBe(400);
    for (const scheduledAt of [
      new Date(Date.now() - 86_400_000).toISOString(),
      new Date(Date.parse(slot) + 60_000).toISOString(),
      new Date(Date.parse(slot) + 365 * 86_400_000).toISOString(),
    ]) {
      const response = await create({ scheduledAt });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: "slot_unavailable" });
    }
  });

  it("gives a slot to only one of several simultaneous customers and frees it on cancellation", async () => {
    const [scheduledAt] = await freeSlots();
    const responses = await Promise.all(Array.from({ length: 5 }, () => create({ scheduledAt })));
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await freeSlots()).not.toContain(scheduledAt);

    const winner = await responses.find((response) => response.status === 201)!.json();
    expect((await status.PATCH(json("PATCH", { status: "cancelled" }, operator), params(winner.booking.id))).status).toBe(200);
    expect(await freeSlots()).toContain(scheduledAt);
  });

  it("releases an unconfirmed booking after the hold and never confirms two for one slot", async () => {
    const [scheduledAt] = await freeSlots();
    const first = (await (await create({ scheduledAt })).json()).booking;
    await prisma.booking.update({
      where: { id: first.id },
      data: { createdAt: new Date(Date.now() - 16 * 60_000) },
    });
    const second = (await (await create({ scheduledAt })).json()).booking;
    expect((await confirmBooking(second.id)).status).toBe(200);
    const late = await confirmBooking(first.id);
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ error: "slot_unavailable" });
  });

  it("lets customers rebook their own unconfirmed slot but not replace a confirmed booking", async () => {
    const [scheduledAt] = await freeSlots();
    const first = (await (await create({ scheduledAt })).json()).booking;
    const again = await create({ scheduledAt, replacesBookingId: first.id });
    expect(again.status).toBe(201);
    const second = (await again.json()).booking;
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("cancelled");

    expect((await confirmBooking(second.id)).status).toBe(200);
    expect((await create({ scheduledAt, replacesBookingId: second.id })).status).toBe(409);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: second.id } })).status).toBe("pending");
  });

  const dateOf = (slot: string) => businessDate(Date.parse(slot));
  const minuteOf = (slot: string) => {
    const [hour, minute] = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Zurich", hour: "2-digit", minute: "2-digit",
    }).format(new Date(slot)).split(":").map(Number);
    return hour * 60 + minute;
  };
  const close = (body: unknown, headers: Record<string, string> = operator) => blocks.POST(json("POST", body, headers));

  it("closes a day or a time to customers and opens it again", async () => {
    const [slot] = (await freeSlots()).slice(-1);
    const date = dateOf(slot);
    expect((await close({ date, wholeDay: true }, { "Content-Type": "application/json" })).status).toBe(401);
    for (const body of [{ date: "2027-02-31", wholeDay: true }, { date, startMinute: 600, endMinute: 600 }, { date }]) {
      expect((await close(body)).status).toBe(400);
    }
    expect((await close({ date: "2020-01-02", wholeDay: true })).status).toBe(422);

    const day = await (await close({ date, wholeDay: true })).json();
    expect((await (await close({ date, wholeDay: true })).json()).block.id).toBe(day.block.id);
    expect((await freeSlots()).some((free) => dateOf(free) === date)).toBe(false);
    expect((await create({ scheduledAt: slot })).status).toBe(409);
    const listed = await (await schedule.GET(new Request("http://localhost/api/schedule", { headers: operator }))).json();
    expect(listed.blocks).toMatchObject([{ id: day.block.id, wholeDay: true }]);
    await block.DELETE(new Request("http://localhost/api", { method: "DELETE", headers: operator }), params(day.block.id));
    expect(await freeSlots()).toContain(slot);

    // Lunch from 12:00 to 13:00: a 90 minute wash ends, with its buffer, by noon or starts at 13:00.
    await close({ date, startMinute: 720, endMinute: 780 });
    const minutes = (await freeSlots()).filter((free) => dateOf(free) === date).map(minuteOf);
    expect(minutes).toContain(600);
    expect(minutes).toContain(780);
    expect(minutes.filter((minute) => minute > 600 && minute < 780)).toEqual([]);
  });

  it("does not confirm a held booking after the washer closes that time", async () => {
    const [scheduledAt] = await freeSlots();
    const { booking } = await (await create({ scheduledAt })).json();
    await close({ date: dateOf(scheduledAt), wholeDay: true });
    expect((await confirmBooking(booking.id)).status).toBe(409);
  });

  it("moves a wash only to a free time and only before it starts", async () => {
    const free = await freeSlots();
    const [first, other] = [free[0], free[free.length - 1]];
    const one = (await (await create({ scheduledAt: first })).json()).booking;
    const two = (await (await create({ scheduledAt: other })).json()).booking;
    await confirmBooking(one.id);
    await confirmBooking(two.id);
    const moveTo = (id: string, scheduledAt: string, headers: Record<string, string> = operator) =>
      move.PATCH(json("PATCH", { scheduledAt }, headers), params(id));

    expect((await moveTo(one.id, other, { "Content-Type": "application/json" })).status).toBe(401);
    expect((await moveTo(one.id, other)).status).toBe(409);
    const offered = await (await slots.GET(
      new Request(`http://localhost/api/schedule/slots?bookingId=${one.id}`, { headers: operator }),
    )).json() as { days: Array<{ slots: string[] }> };
    const choices = offered.days.flatMap((day) => day.slots);
    expect(choices).toContain(first);
    expect(choices).not.toContain(other);
    const target = choices.find((slot) => Date.parse(slot) > Date.parse(first) + 3 * 3_600_000)!;
    expect((await moveTo(one.id, target)).status).toBe(200);
    expect(await freeSlots()).toContain(first);
    expect(await freeSlots()).not.toContain(target);

    await status.PATCH(json("PATCH", { status: "on_the_way" }, operator), params(one.id));
    expect((await moveTo(one.id, first)).status).toBe(409);
  });

  it("books by phone for the washer, without the notice asked of customers", async () => {
    const response = await create({ customerPhone: "+41 79 000 00 00" });
    expect((await prisma.customer.findUniqueOrThrow({
      where: { id: (await response.json()).booking.customerId },
    })).phone).toBeNull();
    const place = { street: "Via Lugano 1", postcode: "6815", city: "Melide", lat: 45.953, lng: 8.957 };
    process.env.BOOKING_MIN_NOTICE_HOURS = "72";
    try {
      const { days } = await (await slots.GET(
        new Request(`http://localhost/api/schedule/slots?packageId=${packageId}`, { headers: operator }),
      )).json() as { days: Array<{ slots: string[] }> };
      const soon = days.flatMap((day) => day.slots)[0];
      expect(await freeSlots()).not.toContain(soon);
      const body = {
        customerName: "Ana", customerPhone: "+41 79 000 00 00", packageId, scheduledAt: soon,
        addressLine: place.street, selectedPlace: { label: "Via Lugano 1, Melide", ...place, signature: signPlace(place) },
      };
      const post = (headers: Record<string, string>) =>
        bookings.POST(json("POST", body, { "x-real-ip": "192.0.2.11", ...headers }));
      expect((await post({})).status).toBe(409);
      expect((await post({ Authorization: "Bearer wrong" })).status).toBe(401);
      const made = await post(operator);
      expect(made.status).toBe(201);
      expect((await made.json()).booking.customer.phone).toBe("+41 79 000 00 00");
    } finally {
      delete process.env.BOOKING_MIN_NOTICE_HOURS;
    }
  });

  it("keeps row level security enabled on every application table", async () => {
    const open = await prisma.$queryRaw<Array<{ relname: string }>>`
      SELECT relname::text FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
        AND NOT relrowsecurity AND relname <> '_prisma_migrations'`;
    expect(open).toEqual([]);
  });
});

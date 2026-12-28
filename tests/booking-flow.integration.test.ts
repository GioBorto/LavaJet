import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Opt-in: needs a disposable, migrated and seeded database. It never falls back to DATABASE_URL.
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const OPERATOR_SECRET = "integration-operator-secret";

describe.skipIf(!testDatabaseUrl)("booking flow against PostgreSQL", () => {
  let bookings: typeof import("../app/api/bookings/route");
  let payment: typeof import("../app/api/bookings/[id]/payment/route");
  let photos: typeof import("../app/api/bookings/[id]/photos/route");
  let status: typeof import("../app/api/bookings/[id]/status/route");
  let reverse: typeof import("../app/api/geocode/reverse/route");
  let signPlace: typeof import("../lib/place-signature")["signPlace"];
  let prisma: typeof import("../lib/prisma")["prisma"];
  let packageId: string;

  const operator = { Authorization: `Bearer ${OPERATOR_SECRET}`, "Content-Type": "application/json" };
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const json = (method: string, body: unknown, headers: Record<string, string>) =>
    new Request("http://localhost/api", { method, headers, body: JSON.stringify(body) });

  // `located` is what the server geocoded and signed; `tampered` is changed afterwards by the client.
  function create(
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
      MAX_SERVICE_RADIUS_KM: "25",
      TRAVEL_BANDS_KM: "5,10,15,20,25",
      TRAVEL_BANDS_FEES_CENTS: "0,500,1000,1500,2000",
    });
    delete process.env.RESEND_API_KEY;
    bookings = await import("../app/api/bookings/route");
    payment = await import("../app/api/bookings/[id]/payment/route");
    photos = await import("../app/api/bookings/[id]/photos/route");
    status = await import("../app/api/bookings/[id]/status/route");
    reverse = await import("../app/api/geocode/reverse/route");
    ({ signPlace } = await import("../lib/place-signature"));
    ({ prisma } = await import("../lib/prisma"));
    packageId = (await prisma.servicePackage.findUniqueOrThrow({ where: { slug: "completa" } })).id;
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

  it("confirms once and enforces status order and the after photo", async () => {
    const { booking } = await (await create()).json();
    const confirm = () => payment.POST(json("POST", { mode: "PAY_ON_SITE" }, {
      "Content-Type": "application/json",
      "Idempotency-Key": `test-${booking.id}`,
    }), params(booking.id));
    expect(await (await confirm()).json()).toMatchObject({ idempotent: false, mode: "PAY_ON_SITE" });
    expect(await (await confirm()).json()).toMatchObject({ idempotent: true });

    const move = async (next: string, headers: Record<string, string> = operator) => {
      const response = await status.PATCH(json("PATCH", { status: next }, headers), params(booking.id));
      return { code: response.status, body: await response.json() };
    };
    expect((await move("on_the_way", { "Content-Type": "application/json" })).code).toBe(401);
    expect(await move("washing")).toMatchObject({ code: 409, body: { error: "invalid_transition" } });
    for (const next of ["on_the_way", "washing", "inspection"]) {
      expect((await move(next)).code).toBe(200);
    }
    expect(await move("done")).toMatchObject({ code: 409, body: { error: "AFTER_PHOTO_REQUIRED" } });
    expect((await photos.PATCH(json("PATCH", {
      kind: "after",
      url: "https://photo.example.invalid/after.jpg",
    }, operator), params(booking.id))).status).toBe(200);
    expect(await move("done")).toMatchObject({ code: 200, body: { notificationStatus: "SKIPPED" } });
    expect(await prisma.bookingStatusHistory.count({ where: { bookingId: booking.id } })).toBe(5);
  });

  it("keeps row level security enabled on every application table", async () => {
    const open = await prisma.$queryRaw<Array<{ relname: string }>>`
      SELECT relname::text FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
        AND NOT relrowsecurity AND relname <> '_prisma_migrations'`;
    expect(open).toEqual([]);
  });
});

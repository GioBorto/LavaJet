import { BookingEventType, NotificationStatus } from "../src/generated/prisma/client";
import { describe, expect, it, vi } from "vitest";
import { handleAddressSearch } from "../src/server/address-search";
import { isOutsideServiceRegion } from "../src/server/service-region";
import { isPlaceSignatureValid, signPlace } from "../src/server/place-signature";
import {
  NominatimGeocoderProvider,
  resolveAddressCoordinates,
  reverseGeocodeCoordinates,
  searchAddressSuggestions,
} from "../src/server/geocoding";
import {
  calculateEligibleRoadDistance,
  calculateWorkflowRoadDistance,
  getGeoConfiguration,
  haversineDistanceKm,
} from "../src/server/geo";
import {
  calculateServerPrice,
  parseTravelBands,
  PricingConfigurationError,
} from "../src/server/pricing";
import {
  canTransitionBookingStatus,
  validateBookingTransition,
} from "../src/server/booking-state";
import {
  renderBookingCreatedEmail,
  renderBookingDoneEmail,
  type BookingEmailDetails,
} from "../src/server/email";
import { deliverBookingNotification } from "../src/server/notification-delivery";
import { secureWebhookSecretEqual } from "../src/server/webhook-auth";
import {
  assertPersistedQuoteMatches,
  bookingConfirmationSchema,
  BookingConfirmationError,
  getConfirmationDisposition,
} from "../src/server/booking-confirmation";
import { resolveLocale, translate } from "../src/lib/i18n";
import {
  getRateLimitConfiguration,
  getRequestClientAddress,
} from "../src/server/rate-limit";

process.env.BOOKING_RATE_LIMIT_HMAC_SECRET ??= "unit-test-hmac-secret-0123456789-abcdef";

const emailDetails: BookingEmailDetails = {
  bookingId: "booking-1",
  bookingCode: "LJ-TEST",
  customerName: `<img src=x onerror="alert(1)">`,
  recipientEmail: "test@example.invalid",
  serviceName: `<script>alert(1)</script>`,
  scheduledAt: new Date("2026-12-28T10:00:00.000Z"),
  addressLine: `<svg onload="alert(1)">`,
  postalCode: "6815",
  city: "Melide",
  totalCents: 5_000,
  afterPhotoUrl: "javascript:alert(1)",
};

describe("Melide server-side domain", () => {
  it("returns no autocomplete results for queries shorter than three trimmed characters", async () => {
    let fetchCount = 0;
    const response = await handleAddressSearch(
      new Request("https://lavajet.example.invalid/api/geocode/search?q=%20ab%20"),
      {
        geocoderUrl: "https://nominatim.example.invalid",
        fetchImpl: async () => {
          fetchCount += 1;
          return Response.json([]);
        },
      },
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ results: [] });
    expect(fetchCount).toBe(0);
  });

  it("queries the server geocoder and returns sanitized Swiss address suggestions", async () => {
    let requestUrl: URL | undefined;
    let requestHeaders: Headers | undefined;
    const response = await handleAddressSearch(
      new Request("https://lavajet.example.invalid/api/geocode/search?q=6815%20Melide"),
      {
        geocoderUrl: "https://nominatim.example.invalid",
        fetchImpl: async (input, init) => {
          requestUrl = new URL(input.toString());
          requestHeaders = new Headers(init?.headers);
          return Response.json([
            {
              place_id: 123,
              display_name: "Via Lugano 1, 6815 Melide, Switzerland",
              lat: "45.953",
              lon: "8.957",
              address: {
                road: "Via Lugano",
                house_number: "1",
                postcode: "6815",
                town: "Melide",
              },
            },
            {
              place_id: 124, display_name: "Via Lugano 1, 6815 Melide, Switzerland", lat: "45.9531", lon: "8.957",
              address: { road: "Via Lugano", house_number: "1", postcode: "6815", town: "Melide" },
            },
            {
              place_id: 125, name: "Melide", display_name: "Melide, Circolo di Carona, Ticino, 6815, Schweiz", lat: "45.955", lon: "8.947",
              address: { postcode: "6815", town: "Melide" },
            },
            { place_id: 456, display_name: "<invalid>", lat: "NaN", lon: "8.9" },
            {
              place_id: 789, display_name: "Bahnhofstrasse 1, 8001 Zürich", lat: "47.37", lon: "8.54",
              address: { road: "Bahnhofstrasse", "ISO3166-2-lvl4": "CH-ZH", country_code: "ch" },
            },
          ]);
        },
      },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      results: [{
        id: 123,
        label: "Via Lugano 1, 6815 Melide",
        street: "Via Lugano 1",
        postcode: "6815",
        city: "Melide",
        lat: 45.953,
        lng: 8.957,
        signature: expect.stringMatching(/^[0-9a-f]{64}$/),
      }, expect.objectContaining({ id: 125, label: "6815 Melide", street: "Melide" })],
    });
    expect(requestUrl?.pathname).toBe("/search");
    expect(requestUrl?.searchParams.get("format")).toBe("jsonv2");
    expect(requestUrl?.searchParams.get("addressdetails")).toBe("1");
    expect(requestUrl?.searchParams.get("countrycodes")).toBe("ch");
    expect(requestUrl?.searchParams.get("limit")).toBe("10");
    expect(requestUrl?.searchParams.get("q")).toBe("6815 Melide");
    expect(requestHeaders?.get("user-agent"))
      .toBe("LavaJetDev/1.0 (contato@lavajet.ch)");
  });

  it("identifies the application in every request to the map service", async () => {
    const agents: Array<string | null> = [];
    const provider = new NominatimGeocoderProvider("https://nominatim.example.invalid", async (_input, init) => {
      agents.push(new Headers(init?.headers).get("user-agent"));
      return Response.json([]);
    });
    const { signal } = new AbortController();
    await provider.geocode({ addressLine: "Via Lugano 1" }, signal);
    await provider.search("Melide", signal);
    await provider.reverse({ lat: 45.953, lng: 8.957 }, signal);
    expect(agents).toEqual(Array(3).fill("LavaJetDev/1.0 (contato@lavajet.ch)"));
  });

  it("serves the whole canton of Ticino and nothing beyond it", () => {
    expect(isOutsideServiceRegion({ "ISO3166-2-lvl4": "CH-TI", town: "Airolo", country_code: "ch" })).toBe(false);
    expect(isOutsideServiceRegion({ state: "Ticino", country_code: "ch" })).toBe(false);
    expect(isOutsideServiceRegion({ town: "Melide" })).toBe(false);
    expect(isOutsideServiceRegion({ "ISO3166-2-lvl4": "CH-GR", village: "Roveredo" })).toBe(true);
    expect(isOutsideServiceRegion({ state: "Zürich", country_code: "ch" })).toBe(true);
    expect(isOutsideServiceRegion({ city: "Como", country_code: "it" })).toBe(true);
  });

  it("invalidates a place signature when any address or coordinate field changes", () => {
    const place = { street: "Via Lugano 1", postcode: "6815", city: "Melide", lat: 45.953, lng: 8.957 };
    const signature = signPlace(place);
    expect(isPlaceSignatureValid(place, signature)).toBe(true);
    for (const change of [
      { street: "Bahnhofstrasse 1" }, { postcode: "8001" }, { city: "Zürich" }, { lat: 46 }, { lng: 9 },
    ]) {
      expect(isPlaceSignatureValid({ ...place, ...change }, signature)).toBe(false);
    }
  });

  it("uses configurable radius and rejects road routes beyond the configured radius", async () => {
    const config = getGeoConfiguration(() => undefined);
    expect(config.base).toEqual({ lat: 45.953, lng: 8.957 });
    expect(config.maxServiceRadiusKm).toBe(25);
    await expect(calculateEligibleRoadDistance(
      { lat: 46, lng: 9 },
      {
        configuration: { ...config, maxServiceRadiusKm: 25 },
        provider: { getRoadDistanceKm: async () => 24.99 },
      },
    )).resolves.toBe(24.99);
    await expect(calculateEligibleRoadDistance(
      { lat: 46, lng: 9 },
      {
        configuration: { ...config, maxServiceRadiusKm: 25 },
        provider: { getRoadDistanceKm: async () => 25.01 },
      },
    )).rejects.toMatchObject({ code: "OUT_OF_SERVICE_AREA" });
    expect(haversineDistanceKm(config.base, config.base)).toBe(0);
  });

  it("computes both mobile and partner pickup/return routes", async () => {
    const config = { ...getGeoConfiguration(() => undefined), maxServiceRadiusKm: 25 };
    const provider = {
      getRoadDistanceKm: async () => 2,
    };
    const mobile = await calculateWorkflowRoadDistance({
      workflow: "MOBILE_WASH",
      serviceLocation: { lat: 46, lng: 9 },
    }, { configuration: config, provider });
    const pickup = await calculateWorkflowRoadDistance({
      workflow: "PICKUP_WASH_RETURN",
      serviceLocation: { lat: 46, lng: 9 },
      externalWashLocation: { lat: 46.01, lng: 9.01 },
    }, { configuration: config, provider });
    expect(mobile.totalRoadDistanceKm).toBe(2);
    expect(pickup.totalRoadDistanceKm).toBe(6);
  });

  it("falls back deterministically when a route provider times out", async () => {
    const config = {
      ...getGeoConfiguration(() => undefined),
      providerTimeoutMs: 5,
      roadFactor: 1.25,
    };
    const distance = await calculateEligibleRoadDistance(config.base, {
      configuration: config,
      provider: {
        getRoadDistanceKm: () => new Promise<number>(() => {}),
      },
    });
    expect(distance).toBe(0);
  });

  it("geocodes the submitted Melide address with a local provider stub", async () => {
    let requestedUrl: URL | undefined;
    const provider = new NominatimGeocoderProvider(
      "https://geocoder.example.invalid/search",
      async (input) => {
        requestedUrl = new URL(input.toString());
        return Response.json([{ lat: "45.953", lon: "8.957" }]);
      },
    );
    await expect(resolveAddressCoordinates({
      addressLine: "Via Lugano 1",
      postalCode: "6815",
      city: "Melide",
      countryCode: "CH",
    }, provider)).resolves.toEqual({ lat: 45.953, lng: 8.957 });
    expect(requestedUrl?.searchParams.get("postalcode")).toBe("6815");
    expect(requestedUrl?.searchParams.get("city")).toBe("Melide");
  });

  it("supports free-form addresses and reverse-geocodes browser coordinates", async () => {
    const requestedUrls: URL[] = [];
    const provider = new NominatimGeocoderProvider(
      "https://geocoder.example.invalid/search",
      async (input) => {
        const url = new URL(input.toString());
        requestedUrls.push(url);
        if (url.pathname.endsWith("/reverse")) {
          return Response.json({
            display_name: "Via Lugano 1, 6815 Melide, Switzerland",
            address: { postcode: "6815", town: "Melide" },
          });
        }
        return Response.json([{ lat: "45.953", lon: "8.957" }]);
      },
    );

    await expect(resolveAddressCoordinates({
      addressLine: "Via Lugano 1, Melide",
    }, provider)).resolves.toEqual({ lat: 45.953, lng: 8.957 });
    await expect(reverseGeocodeCoordinates({ lat: 45.953, lng: 8.957 }, provider))
      .resolves.toEqual({
        addressLine: "Via Lugano 1, 6815 Melide, Switzerland",
        postalCode: "6815",
        city: "Melide",
      });
    expect(requestedUrls[0].searchParams.get("q")).toBe("Via Lugano 1, Melide");
    expect(requestedUrls[0].searchParams.get("countrycodes")).toBe("ch");
    expect(requestedUrls[1].pathname).toBe("/reverse");
  });

  it("searches Swiss postal codes and addresses with a Ticino-focused viewbox", async () => {
    let requestedUrl: URL | undefined;
    const provider = new NominatimGeocoderProvider(
      "https://geocoder.example.invalid/search",
      async (input) => {
        requestedUrl = new URL(input.toString());
        return Response.json([
          {
            lat: "45.953",
            lon: "8.957",
            display_name: "Via Lugano 1, Melide",
            address: {
              road: "Via Lugano",
              house_number: "1",
              postcode: "6815",
              town: "Melide",
              country_code: "ch",
            },
          },
          {
            lat: "45.4642",
            lon: "9.19",
            display_name: "Milano, Italy",
            address: { city: "Milano", country_code: "it" },
          },
        ]);
      },
    );

    await expect(searchAddressSuggestions("6815 Melide", provider)).resolves.toEqual([
      {
        addressLine: "Via Lugano 1",
        postalCode: "6815",
        city: "Melide",
        label: "Via Lugano 1",
        lat: 45.953,
        lng: 8.957,
      },
    ]);
    expect(requestedUrl?.searchParams.get("q")).toBe("6815 Melide");
    expect(requestedUrl?.searchParams.get("countrycodes")).toBe("ch");
    expect(requestedUrl?.searchParams.get("viewbox")).toBe("8.38,46.64,9.17,45.81");
    expect(requestedUrl?.searchParams.get("limit")).toBe("5");
  });

  it("rejects unresolved addresses and invalid geocoder configuration", async () => {
    await expect(resolveAddressCoordinates({
      addressLine: "Missing Road",
      postalCode: "6815",
      city: "Melide",
    }, { geocode: async () => null })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(() => new NominatimGeocoderProvider("http://insecure.example.invalid")).toThrow();
  });

  it("calculates price from server-provided package amount and configured bands", () => {
    expect(parseTravelBands("5,10,25", "500,900,1800", 25)).toEqual([
      { upToKm: 5, feeCents: 500 },
      { upToKm: 10, feeCents: 900 },
      { upToKm: 25, feeCents: 1_800 },
    ]);
    expect(parseTravelBands("5,10,15,20,25", "500,900,1300,1800,2200", 25))
      .toHaveLength(5);
    expect(parseTravelBands("5,10,15,20,25", "0,500,1000,1500,2000", 25))
      .toEqual([
        { upToKm: 5, feeCents: 0 },
        { upToKm: 10, feeCents: 500 },
        { upToKm: 15, feeCents: 1_000 },
        { upToKm: 20, feeCents: 1_500 },
        { upToKm: 25, feeCents: 2_000 },
      ]);
    expect(parseTravelBands("5,10,15,20,30", "500,900,1300,1800,2200", 25))
      .toHaveLength(5);
    expect(() => parseTravelBands("5,10,25", "", 25))
      .toThrowError(PricingConfigurationError);
    expect(() => parseTravelBands("5,10,15,20,25", "500,900,1300,1800", 25))
      .toThrow("exactly one fee per TRAVEL_BANDS_KM threshold");
    expect(() => parseTravelBands("5,10,20", "500,900,1800", 25))
      .toThrow("must cover MAX_SERVICE_RADIUS_KM");
    expect(calculateServerPrice({
      basePriceCents: 7_500,
      distanceKm: 7.25,
    }, {
      travelBands: [
        { upToKm: 5, feeCents: 500 },
        { upToKm: 10, feeCents: 900 },
        { upToKm: 25, feeCents: 1_800 },
      ],
    })).toEqual({
      basePriceCents: 7_500,
      travelFeeCents: 900,
      totalCents: 8_400,
    });
    expect(() => calculateServerPrice({
      basePriceCents: 100,
      distanceKm: 30,
    }, { travelBands: [{ upToKm: 25, feeCents: 1 }] })).toThrow();
  });

  it("makes booking confirmation idempotent and rejects a tampered persisted total", () => {
    expect(bookingConfirmationSchema.safeParse({
      mode: "PAY_ON_SITE",
      totalCents: 1,
    }).success).toBe(false);
    expect(bookingConfirmationSchema.safeParse({ mode: "PAY_ON_SITE" }).success).toBe(true);
    expect(bookingConfirmationSchema.safeParse({ mode: "MOCK_CHECKOUT" }).success).toBe(false);
    expect(getConfirmationDisposition(
      "checkout-confirmation-key",
      "MOCK_CHECKOUT",
      "checkout-confirmation-key",
      "MOCK_CHECKOUT",
    )).toBe("duplicate");
    expect(() => getConfirmationDisposition(
      null,
      null,
      "checkout-confirmation-key",
      "PAY_ON_SITE",
    )).not.toThrow();
    expect(() => getConfirmationDisposition(
      "previous-confirmation-key",
      "MOCK_CHECKOUT",
      "new-confirmation-key",
      "PAY_ON_SITE",
    )).toThrowError(BookingConfirmationError);

    const validQuote = { basePriceCents: 7_500, travelFeeCents: 500, totalCents: 8_000 };
    expect(() => assertPersistedQuoteMatches(validQuote, validQuote)).not.toThrow();
    expect(() => assertPersistedQuoteMatches(
      { ...validQuote, totalCents: 1 },
      validQuote,
    )).toThrowError(expect.objectContaining({ code: "QUOTE_CHANGED" }));
  });

  it("defaults the interface to Italian and supports switching to German, French, and English", () => {
    expect(resolveLocale(undefined)).toBe("it");
    expect(resolveLocale("pt")).toBe("it");
    expect(resolveLocale("de")).toBe("de");
    expect(resolveLocale("fr")).toBe("fr");
    expect(resolveLocale("en")).toBe("en");
    expect(translate("it", "continue")).toBe("Continua");
    expect(translate("de", "continue")).toBe("Weiter");
    expect(translate("fr", "continue")).toBe("Continuer");
    expect(translate("en", "continue")).toBe("Continue");
  });

  it("enforces booking transitions and allows completion without an after photo", () => {
    expect(canTransitionBookingStatus("pending", "on_the_way")).toBe(true);
    expect(canTransitionBookingStatus("inspection", "cancelled")).toBe(true);
    expect(canTransitionBookingStatus("done", "cancelled")).toBe(false);
    expect(canTransitionBookingStatus("on_the_way", "pending")).toBe(true);
    expect(canTransitionBookingStatus("inspection", "washing")).toBe(true);
    expect(canTransitionBookingStatus("inspection", "on_the_way")).toBe(false);
    expect(canTransitionBookingStatus("done", "inspection")).toBe(false);
    expect(canTransitionBookingStatus("cancelled", "pending")).toBe(false);
    expect(() => validateBookingTransition(
      { status: "pending" },
      "done",
    )).toThrow("INVALID_TRANSITION");
    expect(() => validateBookingTransition(
      { status: "inspection" },
      "done",
    )).not.toThrow();
  });

  it("escapes all email fields and excludes unsafe photo schemes", () => {
    const html = `${renderBookingCreatedEmail(emailDetails)}${renderBookingDoneEmail(emailDetails)}`;
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;svg");
  });

  it("uses constant-time webhook secret comparison", () => {
    expect(secureWebhookSecretEqual("same-secret", "same-secret")).toBe(true);
    expect(secureWebhookSecretEqual("same-secret", "other-secret")).toBe(false);
    expect(secureWebhookSecretEqual("", "same-secret")).toBe(false);
  });

  it("reads bounded configurable rate limits and trusted proxy address headers", () => {
    expect(getRateLimitConfiguration((name) => ({
      BOOKING_RATE_LIMIT_MAX: "3",
      BOOKING_RATE_LIMIT_WINDOW_SECONDS: "60",
      BOOKING_RATE_LIMIT_HMAC_SECRET: "test-secret-long-enough-for-hmac-0123456789",
    }[name]))).toEqual({
      limit: 3,
      windowSeconds: 60,
      hmacSecret: "test-secret-long-enough-for-hmac-0123456789",
    });
    expect(getRequestClientAddress(new Request("http://localhost", {
      headers: { "x-real-ip": "192.0.2.1", "x-forwarded-for": "198.51.100.2" },
    }))).toBe("192.0.2.1");
    expect(getRequestClientAddress(new Request("http://localhost", {
      headers: { "x-nf-client-connection-ip": "192.0.2.7", "x-real-ip": "192.0.2.1" },
    }))).toBe("192.0.2.1");
    expect(getRequestClientAddress(new Request("http://localhost"))).toBe("127.0.0.1");
    vi.stubEnv("VERCEL", "1");
    expect(getRequestClientAddress(new Request("http://localhost"))).toBeNull();
    vi.unstubAllEnvs();
    expect(() => getRateLimitConfiguration((name) => ({
      BOOKING_RATE_LIMIT_MAX: "0",
      BOOKING_RATE_LIMIT_WINDOW_SECONDS: "60",
      BOOKING_RATE_LIMIT_HMAC_SECRET: "test-secret-long-enough-for-hmac-0123456789",
    }[name]))).toThrow();
  });

  it("deduplicates notification logs by booking and event", async () => {
    const logs = new Map<string, { id: string; status: string }>();
    let sendCount = 0;
    const fakeDatabase = {
      booking: {
        findUnique: async () => ({
          id: emailDetails.bookingId,
          code: emailDetails.bookingCode,
          scheduledAt: emailDetails.scheduledAt,
          addressLine: emailDetails.addressLine,
          postalCode: emailDetails.postalCode,
          city: emailDetails.city,
          totalCents: emailDetails.totalCents,
          afterPhotoUrl: emailDetails.afterPhotoUrl,
          customer: { name: emailDetails.customerName, email: emailDetails.recipientEmail },
          package: { name: emailDetails.serviceName },
        }),
      },
      notificationLog: {
        create: async ({ data }: { data: { idempotencyKey: string } }) => {
          if (logs.has(data.idempotencyKey)) {
            const error = new Error("duplicate");
            Object.assign(error, { code: "P2002" });
            throw error;
          }
          const log = { id: `log-${logs.size}`, status: NotificationStatus.PENDING };
          logs.set(data.idempotencyKey, log);
          return log;
        },
        findUnique: async ({ where }: { where: { idempotencyKey: string } }) =>
          logs.get(where.idempotencyKey) ?? null,
        updateMany: async () => ({ count: 0 }),
        update: async ({ where, data }: {
          where: { id: string };
          data: { status: string };
        }) => {
          const log = [...logs.values()].find((entry) => entry.id === where.id);
          if (log) log.status = data.status;
          return log;
        },
      },
    } as unknown as Parameters<typeof deliverBookingNotification>[0];
    const sender = async () => {
      sendCount += 1;
      return { ok: true, providerMessageId: "provider-test-id" };
    };

    const first = await deliverBookingNotification(
      fakeDatabase,
      emailDetails.bookingId,
      BookingEventType.BOOKING_CREATED,
      undefined,
      sender,
    );
    const second = await deliverBookingNotification(
      fakeDatabase,
      emailDetails.bookingId,
      BookingEventType.BOOKING_CREATED,
      undefined,
      sender,
    );
    expect(first.status).toBe(NotificationStatus.SENT);
    expect(second.duplicate).toBe(true);
    expect(second.status).toBe(NotificationStatus.SENT);
    expect(sendCount).toBe(1);
  });
});

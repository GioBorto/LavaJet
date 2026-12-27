import { BookingEventType, NotificationStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  NominatimGeocoderProvider,
  resolveAddressCoordinates,
  reverseGeocodeCoordinates,
} from "../lib/geocoding";
import {
  calculateEligibleRoadDistance,
  calculateWorkflowRoadDistance,
  getGeoConfiguration,
  haversineDistanceKm,
} from "../lib/geo";
import { calculateServerPrice } from "../lib/pricing";
import {
  canTransitionBookingStatus,
  validateBookingTransition,
} from "../lib/booking-state";
import {
  renderBookingCreatedEmail,
  renderBookingDoneEmail,
  type BookingEmailDetails,
} from "../lib/email";
import { deliverBookingNotification } from "../lib/notification-delivery";
import { secureWebhookSecretEqual } from "../lib/webhook-auth";
import {
  getRateLimitConfiguration,
  getRequestClientAddress,
} from "../lib/rate-limit";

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

  it("rejects unresolved addresses and invalid geocoder configuration", async () => {
    await expect(resolveAddressCoordinates({
      addressLine: "Missing Road",
      postalCode: "6815",
      city: "Melide",
    }, { geocode: async () => null })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(() => new NominatimGeocoderProvider("http://insecure.example.invalid")).toThrow();
  });

  it("calculates price from server-provided package amount and configured bands", () => {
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

  it("enforces booking transitions and requires an after photo before completion", () => {
    expect(canTransitionBookingStatus("pending", "on_the_way")).toBe(true);
    expect(canTransitionBookingStatus("inspection", "cancelled")).toBe(true);
    expect(canTransitionBookingStatus("done", "cancelled")).toBe(false);
    expect(() => validateBookingTransition(
      { status: "inspection", afterPhotoUrl: null },
      "done",
    )).toThrow("AFTER_PHOTO_REQUIRED");
    expect(() => validateBookingTransition(
      { status: "pending", afterPhotoUrl: null },
      "done",
    )).toThrow("INVALID_TRANSITION");
    expect(() => validateBookingTransition(
      { status: "inspection", afterPhotoUrl: "https://photo.example.invalid/a.jpg" },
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
    expect(getRequestClientAddress(new Request("http://localhost"))).toBeNull();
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

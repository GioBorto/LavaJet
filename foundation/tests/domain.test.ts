import { calculatePrice } from "../src/domain/pricing.ts";
import {
  DEFAULT_LOGISTICS_CONFIGURATION,
  hasSingleOperatorScheduleConflict,
  isRoadDistanceEligible,
  isSingleOperatorBookingEligible,
  isWithinConfiguredRoadRadius,
} from "../src/domain/logistics.ts";
import {
  canTransitionCustodyState,
  type CustodyTransitionRecord,
  escapeHtml,
  transitionCustodyState,
  validateCustodyPayload,
} from "../src/domain/custody.ts";

Deno.test("calculates cleaning, vehicle, add-on, travel, and discounts from supplied prices", () => {
  const quote = calculatePrice({
    cleaningPriceCents: 5_000,
    vehicleSize: "LARGE",
    addOns: [{ unitPriceCents: 800, quantity: 2 }],
    outboundDistanceKm: 3.5,
    returnDistanceKm: 2,
    discounts: [
      { type: "PERCENTAGE", basisPoints: 1_000 },
      { type: "FIXED_AMOUNT", amountCents: 100 },
    ],
  }, {
    vehicleSurchargesCents: {
      SMALL: 0,
      MEDIUM: 500,
      LARGE: 1_000,
      EXTRA_LARGE: 1_500,
    },
    outboundRatePerKmCents: 100,
    returnRatePerKmCents: 150,
  });

  if (
    quote.cleaningCents !== 5_000
    || quote.vehicleSurchargeCents !== 1_000
    || quote.addOnsCents !== 1_600
    || quote.outboundLogisticsCents !== 350
    || quote.returnLogisticsCents !== 300
    || quote.discountableSubtotalCents !== 7_600
    || quote.discountCents !== 860
    || quote.subtotalCents !== 8_250
    || quote.totalCents !== 7_390
    || quote.currency !== "CHF"
  ) {
    throw new Error(`Unexpected quote: ${JSON.stringify(quote)}`);
  }
});

Deno.test("uses the configured road-distance radius inclusively", () => {
  if (
    DEFAULT_LOGISTICS_CONFIGURATION.maxRadiusKm !== 25
    || !isWithinConfiguredRoadRadius(17, 17)
    || isWithinConfiguredRoadRadius(17.01, 17)
    || !isWithinConfiguredRoadRadius(25)
  ) {
    throw new Error("Road-distance eligibility did not honor the configured radius");
  }
});

Deno.test("checks road distance for both supported wash workflows", () => {
  if (
    !isRoadDistanceEligible({
      workflow: "MOBILE_WASH",
      outboundRoadDistanceKm: 18,
    }, { maxRadiusKm: 20 })
    || isRoadDistanceEligible({
      workflow: "MOBILE_WASH",
      outboundRoadDistanceKm: 21,
    }, { maxRadiusKm: 20 })
    || !isRoadDistanceEligible({
      workflow: "PICKUP_WASH_RETURN",
      outboundRoadDistanceKm: 15,
      returnRoadDistanceKm: 19,
    }, { maxRadiusKm: 20 })
    || isRoadDistanceEligible({
      workflow: "PICKUP_WASH_RETURN",
      outboundRoadDistanceKm: 15,
      returnRoadDistanceKm: 21,
    }, { maxRadiusKm: 20 })
  ) {
    throw new Error("Workflow road-distance eligibility failed");
  }
});

Deno.test("blocks overlapping single-operator bookings but allows adjacent slots", () => {
  const startsAt = new Date("2026-12-27T10:00:00.000Z");
  const endsAt = new Date("2026-12-27T11:00:00.000Z");
  const existing = [{ startsAt, endsAt, status: "CONFIRMED" as const }];

  if (!hasSingleOperatorScheduleConflict({
    startsAt: new Date("2026-12-27T10:30:00.000Z"),
    endsAt: new Date("2026-12-27T11:30:00.000Z"),
  }, existing)) {
    throw new Error("Overlapping booking was not blocked");
  }
  if (hasSingleOperatorScheduleConflict({
    startsAt: endsAt,
    endsAt: new Date("2026-12-27T12:00:00.000Z"),
  }, existing)) {
    throw new Error("Adjacent booking slot was incorrectly blocked");
  }
  if (isSingleOperatorBookingEligible({
    workflow: "MOBILE_WASH",
    outboundRoadDistanceKm: 10,
  }, {
    startsAt: new Date("2026-12-27T10:30:00.000Z"),
    endsAt: new Date("2026-12-27T11:30:00.000Z"),
  }, existing)) {
    throw new Error("Single-operator overlap was not included in eligibility");
  }
});

Deno.test("allows only defined custody transitions and validates safe payloads", () => {
  const validPayload = {
    bookingId: "booking-1",
    workflow: "PICKUP_WASH_RETURN",
    from: "VEHICLE_COLLECTED",
    to: "EXTERNAL_WASH_IN_PROGRESS",
    audit: {
      actorId: "operator-1",
      reason: "Started external wash",
      occurredAt: "2026-12-27T10:00:00.000Z",
    },
  };
  if (
    !canTransitionCustodyState("MOBILE_WASH", "PENDING", "OPERATOR_EN_ROUTE")
    || !canTransitionCustodyState("MOBILE_WASH", "WASHING", "ISSUE_REPORTED")
    || !canTransitionCustodyState("PICKUP_WASH_RETURN", "ISSUE_REPORTED", "RETURNING")
    || !canTransitionCustodyState("PICKUP_WASH_RETURN", "ISSUE_REPORTED", "CANCELLED")
    || canTransitionCustodyState("MOBILE_WASH", "PENDING", "COMPLETED")
    || !validateCustodyPayload(validPayload)
    || validateCustodyPayload({ ...validPayload, to: "RETURNING" })
    || validateCustodyPayload({ ...validPayload, audit: undefined })
  ) {
    throw new Error("Custody transition or payload validation failed");
  }
  if (escapeHtml(`<script a="b">'&`) !== "&lt;script a=&quot;b&quot;&gt;&#39;&amp;") {
    throw new Error("HTML escaping did not encode markup characters");
  }
});

Deno.test("persists an audit record before returning a custody state change", async () => {
  const records: CustodyTransitionRecord[] = [];
  const state = await transitionCustodyState(
    "PICKUP_WASH_RETURN",
    "ISSUE_REPORTED",
    "RETURNING",
    {
      bookingId: "booking-1",
      actorId: "operator-1",
      reason: "Issue resolved and return resumed",
      occurredAt: "2026-12-27T10:00:00.000Z",
    },
    async (record) => {
      records.push(record);
    },
  );
  const record = records[0];

  if (
    state !== "RETURNING"
    || records.length !== 1
    || !record
    || record.from !== "ISSUE_REPORTED"
    || record.to !== "RETURNING"
    || record.bookingId !== "booking-1"
  ) {
    throw new Error("Custody change did not require and persist its audit record");
  }
});

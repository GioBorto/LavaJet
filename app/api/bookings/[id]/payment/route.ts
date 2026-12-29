import { BookingStatus, PaymentMode, WashWorkflow } from "@prisma/client";
import { z } from "zod";
import {
  assertPersistedQuoteMatches,
  bookingConfirmationSchema,
  BookingConfirmationError,
  getConfirmationDisposition,
  type ConfirmationMode,
} from "../../../../../lib/booking-confirmation";
import { getGeoConfiguration, calculateWorkflowRoadDistance } from "../../../../../lib/geo";
import { calculateServerPrice, parseTravelBands } from "../../../../../lib/pricing";
import { prisma } from "../../../../../lib/prisma";
import {
  busyInterval,
  findBusyIntervals,
  getScheduleConfiguration,
  lockSchedule,
  overlaps,
  serviceMinutes,
} from "../../../../../lib/schedule";

const bookingResponseSelect = {
  id: true,
  code: true,
  status: true,
  workflow: true,
  createdAt: true,
  scheduledAt: true,
  addressLine: true,
  postalCode: true,
  city: true,
  lat: true,
  lng: true,
  distanceKm: true,
  travelFeeCents: true,
  subtotalCents: true,
  totalCents: true,
  paymentMode: true,
  beforePhotoUrl: true,
  afterPhotoUrl: true,
  customer: { select: { name: true, email: true } },
  package: { select: { name: true, basePriceCents: true } },
  vehicle: { select: { make: true, model: true, plate: true } },
} as const;

function serverEnv(name: string): string | undefined {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  return runtime.process?.env?.[name];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "invalid_booking_id" }, { status: 400 });
  }
  const idempotencyKey = request.headers.get("Idempotency-Key")?.trim() ?? "";
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
    return Response.json({ error: "invalid_idempotency_key" }, { status: 400 });
  }

  let input: z.infer<typeof bookingConfirmationSchema>;
  try {
    input = bookingConfirmationSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "invalid_payment_mode" }, { status: 400 });
  }

  const mode = input.mode as ConfirmationMode;
  const geoConfiguration = getGeoConfiguration();
  try {
    const result = await prisma.$transaction(async (transaction) => {
      await lockSchedule(transaction);
      const current = await transaction.booking.findUnique({
        where: { id },
        include: { customer: true, package: true },
      });
      if (!current) return { error: "booking_not_found" as const };

      const disposition = getConfirmationDisposition(
        current.confirmationKey,
        current.paymentMode as ConfirmationMode | null,
        idempotencyKey,
        mode,
      );
      if (disposition === "duplicate") {
        return {
          booking: await transaction.booking.findUnique({
            where: { id },
            select: bookingResponseSelect,
          }),
          idempotent: true,
        };
      }

      if (current.status !== BookingStatus.pending) {
        return { error: "booking_not_confirmable" as const };
      }
      if (!current.package.active) {
        return { error: "package_unavailable" as const };
      }
      if (current.scheduledAt) {
        // The slot is only held for a few minutes, so someone else may have taken it.
        const schedule = getScheduleConfiguration();
        const now = Date.now();
        const own = busyInterval(
          current.scheduledAt.getTime(),
          serviceMinutes(current.package.durationMin, current.workflow, schedule),
          schedule,
        );
        const busy = await findBusyIntervals(transaction, schedule, now, current.id);
        if (own.start <= now || busy.some((interval) => overlaps(interval, own))) {
          return { error: "slot_unavailable" as const };
        }
      }
      if (current.lat === null || current.lng === null) {
        return { error: "booking_coordinates_missing" as const };
      }

      const externalWashLocation = current.workflow === WashWorkflow.PICKUP_WASH_RETURN
        ? {
            lat: current.externalWashLat ?? geoConfiguration.base.lat,
            lng: current.externalWashLng ?? geoConfiguration.base.lng,
          }
        : undefined;
      const route = await calculateWorkflowRoadDistance({
        workflow: current.workflow,
        serviceLocation: { lat: current.lat, lng: current.lng },
        ...(externalWashLocation ? { externalWashLocation } : {}),
      }, { configuration: geoConfiguration });
      const quote = calculateServerPrice({
        basePriceCents: current.package.basePriceCents,
        distanceKm: route.serviceDistanceKm,
      }, {
        travelBands: parseTravelBands(
          serverEnv("TRAVEL_BANDS_KM"),
          serverEnv("TRAVEL_BANDS_FEES_CENTS"),
          geoConfiguration.maxServiceRadiusKm,
        ),
      });
      assertPersistedQuoteMatches({
        basePriceCents: current.subtotalCents,
        travelFeeCents: current.travelFeeCents,
        totalCents: current.totalCents,
      }, quote);

      const updated = await transaction.booking.updateMany({
        where: { id, status: BookingStatus.pending, confirmationKey: null },
        data: { confirmationKey: idempotencyKey, paymentMode: input.mode as PaymentMode },
      });
      if (updated.count !== 1) {
        const latest = await transaction.booking.findUnique({
          where: { id },
          select: { confirmationKey: true, paymentMode: true },
        });
        const latestDisposition = getConfirmationDisposition(
          latest?.confirmationKey ?? null,
          (latest?.paymentMode as ConfirmationMode | null) ?? null,
          idempotencyKey,
          mode,
        );
        if (latestDisposition !== "duplicate") {
          return { error: "booking_confirmation_conflict" as const };
        }
      }

      return {
        booking: await transaction.booking.findUnique({
          where: { id },
          select: bookingResponseSelect,
        }),
        idempotent: updated.count !== 1,
      };
    });

    if ("error" in result) {
      const status = result.error === "booking_not_found"
        ? 404
        : result.error === "package_unavailable"
          ? 422
          : 409;
      return Response.json({ error: result.error }, { status });
    }
    if (!result.booking) {
      return Response.json({ error: "booking_not_found" }, { status: 404 });
    }
    return Response.json({
      booking: result.booking,
      mode,
      providerConnected: false,
      idempotent: result.idempotent,
    });
  } catch (error) {
    if (error instanceof BookingConfirmationError) {
      return Response.json({
        error: error.code === "QUOTE_CHANGED" ? "quote_changed" : "booking_confirmation_conflict",
      }, { status: 409 });
    }
    if (isRecord(error) && error.code === "P2002") {
      try {
        const keyOwner = await prisma.booking.findUnique({
          where: { confirmationKey: idempotencyKey },
          select: { id: true },
        });
        if (keyOwner && keyOwner.id !== id) {
          return Response.json({ error: "idempotency_key_conflict" }, { status: 409 });
        }
      } catch {
        // The generic failure response below does not expose database details.
      }
    }
    if (isRecord(error) && error.code === "OUT_OF_SERVICE_AREA") {
      return Response.json({ error: "out_of_service_area" }, { status: 422 });
    }
    if (error instanceof Error && error.name === "PricingConfigurationError") {
      console.error("Booking confirmation pricing configuration is invalid:", error.message);
      return Response.json({ error: "pricing_configuration_missing" }, { status: 503 });
    }
    console.error("Booking confirmation failed");
    return Response.json({ error: "booking_confirmation_unavailable" }, { status: 500 });
  }
}

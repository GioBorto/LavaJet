import { BookingEventType, BookingStatus, NotificationStatus, WashWorkflow } from "@prisma/client";
import { z } from "zod";
import { authorizeBookingOperator } from "../../../lib/api-security";
import {
  calculateWorkflowRoadDistance,
  getGeoConfiguration,
} from "../../../lib/geo";
import { createServerGeocoder, resolveAddressCoordinates } from "../../../lib/geocoding";
import {
  calculateServerPrice,
  parseTravelBands,
  PricingConfigurationError,
} from "../../../lib/pricing";
import { isPlaceSignatureValid } from "../../../lib/place-signature";
import {
  findBusyIntervals,
  getScheduleConfiguration,
  listAvailableDays,
  lockSchedule,
  operatorConfiguration,
  serviceMinutes,
  type ScheduleConfiguration,
} from "../../../lib/schedule";
import { prisma } from "../../../lib/prisma";
import { deliverBookingNotification } from "../../../lib/notification-delivery";
import {
  consumeBookingRateLimit,
  getRateLimitConfiguration,
  getRequestClientAddress,
} from "../../../lib/rate-limit";

const createBookingSchema = z.object({
  customerName: z.string().trim().min(1).max(160),
  customerEmail: z.union([z.string().trim().email().max(254), z.null()]).optional(),
  // Kept only when the washer writes down a booking taken by phone.
  customerPhone: z.string().trim().regex(/^\+?[0-9 ()./-]{6,30}$/).optional(),
  packageId: z.string().uuid(),
  vehicleDescription: z.string().trim().max(160).optional().nullable(),
  workflow: z.enum(["MOBILE_WASH", "PICKUP_WASH_RETURN"]).default("MOBILE_WASH"),
  scheduledAt: z.string().datetime({ offset: true }),
  // The customer's own unconfirmed booking, given up when they go back and choose again.
  replacesBookingId: z.string().uuid().optional(),
  addressLine: z.string().trim().min(4).max(240),
  selectedPlace: z.object({
    label: z.string().trim().min(4).max(240),
    street: z.string().trim().min(4).max(240),
    postcode: z.string().trim().max(16),
    city: z.string().trim().max(120),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    signature: z.string().regex(/^[0-9a-f]{64}$/),
  }).strict().optional().nullable(),
  postalCode: z.string().trim().min(3).max(16).optional(),
  city: z.string().trim().min(2).max(120).optional(),
}).strict().superRefine((value, context) => {
  if (value.selectedPlace && value.selectedPlace.street !== value.addressLine) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Selected place street must match the service address",
      path: ["selectedPlace", "street"],
    });
  }
});

class SlotUnavailableError extends Error {}

function serverEnv(name: string): string | undefined {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  return runtime.process?.env?.[name];
}

export async function GET(request: Request): Promise<Response> {
  const unauthorized = authorizeBookingOperator(request);
  if (unauthorized) return unauthorized;

  const url = new URL(request.url);
  const page = Number(url.searchParams.get("page") ?? "1");
  const pageSize = Number(url.searchParams.get("pageSize") ?? "20");
  if (
    !Number.isInteger(page)
    || page < 1
    || !Number.isInteger(pageSize)
    || pageSize < 1
    || pageSize > 100
  ) {
    return Response.json({ error: "invalid_pagination" }, { status: 400 });
  }

  const statusParam = url.searchParams.get("status");
  if (statusParam && !Object.values(BookingStatus).includes(statusParam as BookingStatus)) {
    return Response.json({ error: "invalid_status" }, { status: 400 });
  }
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const fromDate = from ? new Date(from) : undefined;
  const toDate = to ? new Date(to) : undefined;
  if (
    (fromDate && !Number.isFinite(fromDate.getTime()))
    || (toDate && !Number.isFinite(toDate.getTime()))
    || (fromDate && toDate && fromDate > toDate)
  ) {
    return Response.json({ error: "invalid_date_range" }, { status: 400 });
  }

  try {
    const where = {
      ...(statusParam ? { status: statusParam as BookingStatus } : {}),
      ...(fromDate || toDate
        ? { scheduledAt: { ...(fromDate ? { gte: fromDate } : {}), ...(toDate ? { lte: toDate } : {}) } }
        : {}),
    };
    const [items, total] = await prisma.$transaction([
      prisma.booking.findMany({
        where,
        orderBy: { scheduledAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { customer: true, vehicle: true, package: true },
      }),
      prisma.booking.count({ where }),
    ]);
    return Response.json({ items, page, pageSize, total });
  } catch {
    console.error("Booking list request failed");
    return Response.json({ error: "booking_list_failed" }, { status: 500 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const byOperator = request.headers.has("authorization");
  if (byOperator) {
    const unauthorized = authorizeBookingOperator(request);
    if (unauthorized) return unauthorized;
  }
  const clientAddress = getRequestClientAddress(request);
  if (!clientAddress) {
    return Response.json({ error: "client_address_unavailable" }, { status: 400 });
  }
  let rateLimit: Awaited<ReturnType<typeof consumeBookingRateLimit>>;
  try {
    rateLimit = await consumeBookingRateLimit(
      prisma,
      clientAddress,
      getRateLimitConfiguration(),
    );
  } catch {
    console.error("Booking rate limit check failed");
    return Response.json({ error: "booking_rate_limit_unavailable" }, { status: 503 });
  }
  if (!rateLimit.allowed) {
    return Response.json(
      { error: "rate_limit_exceeded" },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.max(
            1,
            Math.ceil((rateLimit.resetAt.getTime() - Date.now()) / 1_000),
          )),
        },
      },
    );
  }

  let input: z.infer<typeof createBookingSchema>;
  try {
    input = createBookingSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "invalid_booking_payload" }, { status: 400 });
  }

  const scheduledAt = new Date(input.scheduledAt);
  let schedule: ScheduleConfiguration;
  try {
    schedule = getScheduleConfiguration();
    if (byOperator) schedule = operatorConfiguration(schedule);
  } catch (error) {
    console.error("Schedule configuration is invalid:", error instanceof Error ? error.message : "");
    return Response.json({ error: "availability_unavailable" }, { status: 503 });
  }

  const geoConfiguration = getGeoConfiguration();
  let serviceCoordinates: { lat: number; lng: number };
  if (input.selectedPlace) {
    if (!isPlaceSignatureValid(input.selectedPlace, input.selectedPlace.signature)) {
      return Response.json({ error: "address_location_mismatch" }, { status: 422 });
    }
    serviceCoordinates = {
      lat: input.selectedPlace.lat,
      lng: input.selectedPlace.lng,
    };
  } else {
    try {
      serviceCoordinates = await resolveAddressCoordinates({
        addressLine: input.addressLine,
        postalCode: input.postalCode,
        city: input.city,
        countryCode: "CH",
      }, createServerGeocoder(), geoConfiguration.providerTimeoutMs);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "NOT_FOUND") {
        return Response.json({ error: "address_not_found" }, { status: 422 });
      }
      if (error instanceof Error && "code" in error && error.code === "OUT_OF_REGION") {
        return Response.json({ error: "out_of_service_area" }, { status: 422 });
      }
      console.error("Server-side address geocoding failed");
      return Response.json({ error: "address_validation_unavailable" }, { status: 503 });
    }
  }
  const serviceAddressLine = input.selectedPlace?.street ?? input.addressLine;
  // Only signed fields may accompany signed coordinates.
  const servicePostalCode = input.selectedPlace ? input.selectedPlace.postcode : input.postalCode;
  const serviceCity = input.selectedPlace ? input.selectedPlace.city : input.city;

  const externalWashLocation = input.workflow === "PICKUP_WASH_RETURN"
    ? geoConfiguration.base
    : undefined;

  let route: Awaited<ReturnType<typeof calculateWorkflowRoadDistance>>;
  try {
    route = await calculateWorkflowRoadDistance({
      workflow: input.workflow,
      serviceLocation: serviceCoordinates,
      ...(externalWashLocation ? { externalWashLocation } : {}),
    }, { configuration: geoConfiguration });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "OUT_OF_SERVICE_AREA") {
      return Response.json({ error: "out_of_service_area" }, { status: 422 });
    }
    return Response.json({ error: "distance_calculation_failed" }, { status: 400 });
  }

  let quote: ReturnType<typeof calculateServerPrice>;
  let packageRecord: {
    id: string; name: string; basePriceCents: number; durationMin: number; active: boolean;
  } | null;
  try {
    packageRecord = await prisma.servicePackage.findUnique({
      where: { id: input.packageId },
      select: { id: true, name: true, basePriceCents: true, durationMin: true, active: true },
    });
    if (!packageRecord || !packageRecord.active) {
      return Response.json({ error: "package_unavailable" }, { status: 422 });
    }
    quote = calculateServerPrice({
      basePriceCents: packageRecord.basePriceCents,
      distanceKm: route.serviceDistanceKm,
    }, {
      travelBands: parseTravelBands(
        serverEnv("TRAVEL_BANDS_KM"),
        serverEnv("TRAVEL_BANDS_FEES_CENTS"),
        geoConfiguration.maxServiceRadiusKm,
      ),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown pricing error";
    console.error("Booking pricing or package lookup failed:", reason);
    const missingPricing = error instanceof PricingConfigurationError;
    return Response.json({
      error: missingPricing ? "pricing_configuration_missing" : "pricing_unavailable",
      ...(serverEnv("NODE_ENV") === "development" ? { detail: reason } : {}),
    }, { status: missingPricing ? 503 : 500 });
  }

  try {
    const created = await prisma.$transaction(async (transaction) => {
      await lockSchedule(transaction);
      if (input.replacesBookingId) {
        const replaced = await transaction.booking.updateMany({
          where: { id: input.replacesBookingId, status: BookingStatus.pending, paymentMode: null },
          data: { status: BookingStatus.cancelled },
        });
        if (replaced.count === 1) {
          await transaction.bookingStatusHistory.create({
            data: {
              bookingId: input.replacesBookingId,
              fromStatus: BookingStatus.pending,
              toStatus: BookingStatus.cancelled,
              changedBy: "booking_api",
              notes: "Replaced by the customer before confirming",
            },
          });
        }
      }
      const now = Date.now();
      const freeDays = listAvailableDays(
        serviceMinutes(packageRecord.durationMin, input.workflow, schedule),
        await findBusyIntervals(transaction, schedule, now),
        schedule,
        now,
      );
      if (!freeDays.some((day) => day.slots.includes(scheduledAt.toISOString()))) {
        throw new SlotUnavailableError();
      }
      const customer = input.customerEmail
        ? await transaction.customer.upsert({
            where: { email: input.customerEmail.toLowerCase() },
            create: {
              name: input.customerName,
              email: input.customerEmail.toLowerCase(),
            },
            update: { name: input.customerName },
          })
        : await transaction.customer.create({
            data: {
              name: input.customerName,
              ...(byOperator && input.customerPhone ? { phone: input.customerPhone } : {}),
            },
          });
      const booking = await transaction.booking.create({
        data: {
          code: `LJ-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
          customerId: customer.id,
          packageId: packageRecord.id,
          workflow: input.workflow as WashWorkflow,
          status: BookingStatus.pending,
          scheduledAt,
          addressLine: serviceAddressLine,
          vehicleDescription: input.vehicleDescription?.trim() || null,
          postalCode: servicePostalCode || null,
          city: serviceCity || null,
          lat: serviceCoordinates.lat,
          lng: serviceCoordinates.lng,
          distanceKm: route.serviceDistanceKm,
          externalWashLat: externalWashLocation?.lat,
          externalWashLng: externalWashLocation?.lng,
          travelFeeCents: quote.travelFeeCents,
          subtotalCents: quote.basePriceCents,
          totalCents: quote.totalCents,
        },
        include: { customer: true, package: true },
      });
      const notification = await transaction.notificationLog.create({
        data: {
          bookingId: booking.id,
          eventType: BookingEventType.BOOKING_CREATED,
          recipientEmail: booking.customer.email,
          idempotencyKey: `${booking.id}:${BookingEventType.BOOKING_CREATED}`,
          status: booking.customer.email ? NotificationStatus.PENDING : NotificationStatus.SKIPPED,
        },
      });
      await transaction.bookingStatusHistory.create({
        data: {
          bookingId: booking.id,
          fromStatus: null,
          toStatus: BookingStatus.pending,
          changedBy: byOperator ? "booking_operator" : "booking_api",
          notes: "Booking created",
        },
      });
      return { booking, notification };
    });

    const notification = created.booking.customer.email
      ? await deliverBookingNotification(
          prisma,
          created.booking.id,
          BookingEventType.BOOKING_CREATED,
          created.notification.id,
        )
      : { status: NotificationStatus.SKIPPED };
    return Response.json({
      booking: created.booking,
      notificationStatus: notification.status,
      quote: {
        basePriceCents: quote.basePriceCents,
        travelFeeCents: quote.travelFeeCents,
        totalCents: quote.totalCents,
        distanceKm: route.serviceDistanceKm,
      },
    }, { status: 201 });
  } catch (error) {
    if (error instanceof SlotUnavailableError) {
      return Response.json({ error: "slot_unavailable" }, { status: 409 });
    }
    console.error("Booking creation failed");
    return Response.json({ error: "booking_creation_failed" }, { status: 500 });
  }
}

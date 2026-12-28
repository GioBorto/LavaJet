import { BookingEventType, BookingStatus, NotificationStatus } from "@prisma/client";
import { z } from "zod";
import { authorizeBookingOperator } from "../../../../../lib/api-security";
import { deliverBookingNotification } from "../../../../../lib/notification-delivery";
import {
  BookingStateError,
  isBookingStatus,
  validateBookingTransition,
} from "../../../../../lib/booking-state";
import { prisma } from "../../../../../lib/prisma";

const statusSchema = z.object({
  status: z.string(),
  afterPhotoUrl: z.string().url().max(2048)
    .refine((value) => new URL(value).protocol === "https:").optional(),
  notes: z.string().trim().max(1000).optional(),
}).strict();

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  const unauthorized = authorizeBookingOperator(request);
  if (unauthorized) return unauthorized;

  const { id } = await context.params;
  let body: z.infer<typeof statusSchema>;
  try {
    body = statusSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "invalid_status_payload" }, { status: 400 });
  }
  const nextStatus = body.status;
  if (!isBookingStatus(nextStatus)) {
    return Response.json({ error: "invalid_status" }, { status: 400 });
  }

  try {
    const updated = await prisma.$transaction(async (transaction) => {
      const current = await transaction.booking.findUnique({ where: { id } });
      if (!current) return null;

      const nextAfterPhotoUrl = body.afterPhotoUrl ?? current.afterPhotoUrl;
      try {
        validateBookingTransition({
          status: current.status,
          afterPhotoUrl: nextAfterPhotoUrl,
        }, nextStatus);
      } catch (error) {
        if (error instanceof BookingStateError && error.code === "AFTER_PHOTO_REQUIRED") {
          return { afterPhotoRequired: true as const };
        }
        return { invalidTransition: true as const };
      }

      const write = await transaction.booking.updateMany({
        where: { id, status: current.status },
        data: {
          status: nextStatus,
          ...(body.afterPhotoUrl ? { afterPhotoUrl: body.afterPhotoUrl } : {}),
        },
      });
      if (write.count !== 1) return { conflict: true as const };

      const booking = await transaction.booking.findUnique({
        where: { id },
        include: { customer: true, vehicle: true, package: true },
      });
      if (!booking) return null;
      await transaction.bookingStatusHistory.create({
        data: {
          bookingId: booking.id,
          fromStatus: current.status,
          toStatus: nextStatus,
          changedBy: "booking_operator",
          notes: body.notes,
        },
      });
      const notification = nextStatus === BookingStatus.done
        ? await transaction.notificationLog.create({
            data: {
              bookingId: booking.id,
              eventType: BookingEventType.BOOKING_DONE,
              recipientEmail: booking.customer.email,
              idempotencyKey: `${booking.id}:${BookingEventType.BOOKING_DONE}`,
              status: NotificationStatus.PENDING,
            },
          })
        : null;
      return { booking, notification };
    });

    if (!updated) {
      return Response.json({ error: "booking_not_found" }, { status: 404 });
    }
    if ("afterPhotoRequired" in updated) {
      return Response.json({ error: "AFTER_PHOTO_REQUIRED" }, { status: 409 });
    }
    if ("invalidTransition" in updated) {
      return Response.json({ error: "invalid_transition" }, { status: 409 });
    }
    if ("conflict" in updated) {
      return Response.json({ error: "booking_status_conflict" }, { status: 409 });
    }
    const notificationStatus = updated.notification
      ? (await deliverBookingNotification(
          prisma,
          updated.booking.id,
          BookingEventType.BOOKING_DONE,
          updated.notification.id,
        )).status
      : undefined;
    return Response.json({
      booking: updated.booking,
      ...(notificationStatus ? { notificationStatus } : {}),
    });
  } catch {
    console.error("Booking status update failed");
    return Response.json({ error: "booking_status_update_failed" }, { status: 500 });
  }
}

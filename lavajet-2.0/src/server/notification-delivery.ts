import {
  BookingEventType,
  NotificationStatus,
  PrismaClient,
} from "../generated/prisma/client";
import {
  sendBookingCreatedEmail,
  sendBookingDoneEmail,
  type BookingEmailDetails,
} from "./email";

type Database = Pick<PrismaClient, "booking" | "notificationLog">;

export type NotificationSender = (
  details: BookingEmailDetails,
  eventType: BookingEventType,
) => Promise<{
  ok: boolean;
  providerMessageId?: string;
  errorCode?: string;
}>;

export interface NotificationDeliveryResult {
  status: NotificationStatus;
  duplicate: boolean;
}

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === "object"
    && error !== null
    && "code" in error
    && error.code === "P2002";
}

export async function deliverBookingNotification(
  database: Database,
  bookingId: string,
  eventType: BookingEventType,
  reservedLogId?: string,
  sender?: NotificationSender,
): Promise<NotificationDeliveryResult> {
  const booking = await database.booking.findUnique({
    where: { id: bookingId },
    include: { customer: true, vehicle: true, package: true },
  });
  if (!booking) {
    throw new Error("Booking not found");
  }

  const idempotencyKey = `${booking.id}:${eventType}`;
  if (!booking.customer.email) {
    try {
      if (reservedLogId) {
        await database.notificationLog.updateMany({
          where: { id: reservedLogId, status: NotificationStatus.PENDING },
          data: { recipientEmail: null, status: NotificationStatus.SKIPPED },
        });
      } else {
        await database.notificationLog.create({
          data: {
            bookingId: booking.id,
            eventType,
            recipientEmail: null,
            idempotencyKey,
            status: NotificationStatus.SKIPPED,
          },
        });
      }
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      const existing = await database.notificationLog.findUnique({
        where: { idempotencyKey },
      });
      if (existing?.status === NotificationStatus.PENDING) {
        await database.notificationLog.updateMany({
          where: { id: existing.id, status: NotificationStatus.PENDING },
          data: { status: NotificationStatus.SKIPPED },
        });
      }
    }
    return { status: NotificationStatus.SKIPPED, duplicate: true };
  }
  let logId = reservedLogId;
  let shouldSend = Boolean(reservedLogId);

  if (!logId) {
    try {
      const log = await database.notificationLog.create({
        data: {
          bookingId: booking.id,
          eventType,
          recipientEmail: booking.customer.email,
          idempotencyKey,
          status: NotificationStatus.PENDING,
        },
      });
      logId = log.id;
      shouldSend = true;
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      const existing = await database.notificationLog.findUnique({
        where: { idempotencyKey },
      });
      if (!existing) throw error;
      logId = existing.id;

      if (existing.status === NotificationStatus.FAILED) {
        const claimed = await database.notificationLog.updateMany({
          where: { id: existing.id, status: NotificationStatus.FAILED },
          data: { status: NotificationStatus.PENDING, errorMessage: null },
        });
        shouldSend = claimed.count === 1;
      } else {
        return { status: existing.status, duplicate: true };
      }
    }
  }

  if (!shouldSend || !logId) {
    return { status: NotificationStatus.PENDING, duplicate: true };
  }

  const details: BookingEmailDetails = {
    bookingId: booking.id,
    bookingCode: booking.code,
    customerName: booking.customer.name,
    recipientEmail: booking.customer.email,
    serviceName: booking.package.name,
    scheduledAt: booking.scheduledAt,
    addressLine: booking.addressLine,
    postalCode: booking.postalCode,
    city: booking.city,
    totalCents: booking.totalCents,
    afterPhotoUrl: booking.afterPhotoUrl,
  };
  const result = sender
    ? await sender(details, eventType)
    : eventType === BookingEventType.BOOKING_DONE
      ? await sendBookingDoneEmail(details)
      : await sendBookingCreatedEmail(details);

  await database.notificationLog.update({
    where: { id: logId },
    data: result.ok
      ? {
          status: NotificationStatus.SENT,
          providerMessageId: result.providerMessageId,
          sentAt: new Date(),
          errorMessage: null,
        }
      : {
          status: NotificationStatus.FAILED,
          errorMessage: result.errorCode ?? "PROVIDER_ERROR",
        },
  });
  return {
    status: result.ok ? NotificationStatus.SENT : NotificationStatus.FAILED,
    duplicate: false,
  };
}

import { BookingEventType, BookingStatus } from "@prisma/client";
import { z } from "zod";
import { deliverBookingNotification } from "../../../../lib/notification-delivery";
import { prisma } from "../../../../lib/prisma";
import { secureWebhookSecretEqual } from "../../../../lib/webhook-auth";

const webhookSchema = z.object({
  type: z.enum(["INSERT", "UPDATE"]),
  table: z.literal("bookings").optional(),
  record: z.object({
    id: z.string().uuid().optional(),
    booking_id: z.string().uuid().optional(),
    status: z.string().optional(),
  }).passthrough(),
  old_record: z.object({ status: z.string().optional() }).nullable().optional(),
}).passthrough();

function serverEnv(name: string): string | undefined {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  return runtime.process?.env?.[name];
}

export async function POST(request: Request): Promise<Response> {
  const secret = serverEnv("DATABASE_WEBHOOK_SECRET");
  if (!secret) {
    return Response.json({ error: "webhook_not_configured" }, { status: 500 });
  }
  const supplied = request.headers.get("x-webhook-secret") ?? "";
  if (!secureWebhookSecretEqual(supplied, secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  let payload: z.infer<typeof webhookSchema>;
  try {
    payload = webhookSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "invalid_webhook_payload" }, { status: 400 });
  }

  const bookingId = payload.record.id ?? payload.record.booking_id;
  if (!bookingId) {
    return Response.json({ error: "booking_id_required" }, { status: 400 });
  }

  let eventType: BookingEventType | undefined;
  if (payload.type === "INSERT") {
    eventType = BookingEventType.BOOKING_CREATED;
  } else if (
    payload.type === "UPDATE"
    && payload.record.status === BookingStatus.done
    && payload.old_record?.status !== BookingStatus.done
  ) {
    eventType = BookingEventType.BOOKING_DONE;
  }
  if (!eventType) {
    return Response.json({ skipped: true }, { status: 200 });
  }

  try {
    const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking) {
      return Response.json({ error: "booking_not_found" }, { status: 404 });
    }
    if (eventType === BookingEventType.BOOKING_DONE && booking.status !== BookingStatus.done) {
      return Response.json({ error: "booking_status_mismatch" }, { status: 409 });
    }

    const result = await deliverBookingNotification(prisma, bookingId, eventType);
    return Response.json({
      accepted: true,
      duplicate: result.duplicate,
      notificationStatus: result.status,
    });
  } catch {
    console.error("Supabase booking webhook failed");
    return Response.json({ error: "webhook_processing_failed" }, { status: 500 });
  }
}

export async function GET(): Promise<Response> {
  return Response.json({ error: "method_not_allowed" }, { status: 405 });
}

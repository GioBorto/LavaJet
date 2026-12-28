import { NotificationStatus } from "@prisma/client";
import { z } from "zod";
import { authorizeBookingOperator } from "../../../../lib/api-security";
import { deliverBookingNotification } from "../../../../lib/notification-delivery";
import { prisma } from "../../../../lib/prisma";

const requestSchema = z.object({
  action: z.enum(["mark_failed", "reprocess"]),
  olderThanMinutes: z.number().int().min(1).max(10_080).optional(),
  limit: z.number().int().min(1).max(100).optional(),
}).strict();

function defaultOlderThanMinutes(): number {
  const runtime = globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  };
  const value = Number(runtime.process?.env?.NOTIFICATION_PENDING_TIMEOUT_MINUTES ?? "15");
  return Number.isSafeInteger(value) && value >= 1 && value <= 10_080 ? value : 15;
}

export async function POST(request: Request): Promise<Response> {
  const unauthorized = authorizeBookingOperator(request);
  if (unauthorized) return unauthorized;

  let input: z.infer<typeof requestSchema>;
  try {
    input = requestSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "invalid_reconciliation_request" }, { status: 400 });
  }

  const cutoff = new Date(
    Date.now() - (input.olderThanMinutes ?? defaultOlderThanMinutes()) * 60_000,
  );

  try {
    const staleLogs = await prisma.notificationLog.findMany({
      where: {
        status: NotificationStatus.PENDING,
        createdAt: { lt: cutoff },
      },
      orderBy: { createdAt: "asc" },
      take: input.limit ?? 50,
      select: { id: true, bookingId: true, eventType: true },
    });

    let claimed = 0;
    let reprocessed = 0;
    let duplicatesOrRaces = 0;
    let failed = 0;

    for (const log of staleLogs) {
      const claim = await prisma.notificationLog.updateMany({
        where: { id: log.id, status: NotificationStatus.PENDING, createdAt: { lt: cutoff } },
        data: {
          status: NotificationStatus.FAILED,
          errorMessage: "STALE_PENDING_RECONCILIATION",
        },
      });
      if (claim.count !== 1) {
        duplicatesOrRaces += 1;
        continue;
      }
      claimed += 1;

      if (input.action === "mark_failed") continue;

      try {
        const result = await deliverBookingNotification(
          prisma,
          log.bookingId,
          log.eventType,
        );
        reprocessed += 1;
        if (result.status === NotificationStatus.FAILED) failed += 1;
      } catch {
        failed += 1;
        console.error("Stale notification reprocessing failed");
      }
    }

    return Response.json({
      inspected: staleLogs.length,
      claimed,
      reprocessed,
      failed,
      duplicatesOrRaces,
    });
  } catch {
    console.error("Notification reconciliation failed");
    return Response.json({ error: "notification_reconciliation_failed" }, { status: 500 });
  }
}

export async function GET(): Promise<Response> {
  return Response.json({ error: "method_not_allowed" }, { status: 405 });
}

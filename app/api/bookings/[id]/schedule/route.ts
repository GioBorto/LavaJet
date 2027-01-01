import { BookingStatus } from "@prisma/client";
import { z } from "zod";
import { authorizeBookingOperator } from "../../../../../lib/api-security";
import { databaseErrorReason } from "../../../../../lib/database-error";
import { prisma } from "../../../../../lib/prisma";
import {
  findBusyIntervals,
  getScheduleConfiguration,
  listAvailableDays,
  lockSchedule,
  operatorConfiguration,
  serviceMinutes,
} from "../../../../../lib/schedule";

const moveSchema = z.object({ scheduledAt: z.string().datetime({ offset: true }) }).strict();

/** Moves a wash that has not started to another free time. */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const unauthorized = authorizeBookingOperator(request);
  if (unauthorized) return unauthorized;
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "invalid_booking_id" }, { status: 400 });
  }
  let scheduledAt: Date;
  try {
    scheduledAt = new Date(moveSchema.parse(await request.json()).scheduledAt);
  } catch {
    return Response.json({ error: "invalid_schedule_payload" }, { status: 400 });
  }

  try {
    const configuration = operatorConfiguration(getScheduleConfiguration());
    const result = await prisma.$transaction(async (transaction) => {
      await lockSchedule(transaction);
      const current = await transaction.booking.findUnique({
        where: { id },
        select: { status: true, workflow: true, scheduledAt: true, package: { select: { durationMin: true } } },
      });
      if (!current) return { error: "booking_not_found" as const, status: 404 };
      if (current.status !== BookingStatus.pending) return { error: "booking_not_movable" as const, status: 409 };
      const now = Date.now();
      const days = listAvailableDays(
        serviceMinutes(current.package.durationMin, current.workflow, configuration),
        await findBusyIntervals(transaction, configuration, now, id),
        configuration,
        now,
      );
      if (!days.some((day) => day.slots.includes(scheduledAt.toISOString()))) {
        return { error: "slot_unavailable" as const, status: 409 };
      }
      const write = await transaction.booking.updateMany({
        where: { id, status: BookingStatus.pending },
        data: { scheduledAt },
      });
      if (write.count !== 1) return { error: "booking_not_movable" as const, status: 409 };
      await transaction.bookingStatusHistory.create({
        data: {
          bookingId: id,
          fromStatus: BookingStatus.pending,
          toStatus: BookingStatus.pending,
          changedBy: "booking_operator",
          notes: `Moved from ${current.scheduledAt?.toISOString() ?? "no time"} to ${scheduledAt.toISOString()}`,
        },
      });
      return { scheduledAt };
    });
    return "error" in result
      ? Response.json({ error: result.error }, { status: result.status })
      : Response.json(result);
  } catch (error) {
    console.error("Booking move failed:", databaseErrorReason(error));
    return Response.json({ error: "booking_move_failed" }, { status: 500 });
  }
}

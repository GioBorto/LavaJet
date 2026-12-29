import { authorizeBookingOperator } from "../../../lib/api-security";
import { databaseErrorReason } from "../../../lib/database-error";
import { prisma } from "../../../lib/prisma";
import { BUSINESS_TIME_ZONE, getScheduleConfiguration, listCalendarDays } from "../../../lib/schedule";

export const dynamic = "force-dynamic";

/** What the washer's agenda needs besides the bookings: opening hours, packages and closed times. */
export async function GET(request: Request): Promise<Response> {
  const unauthorized = authorizeBookingOperator(request);
  if (unauthorized) return unauthorized;
  try {
    const configuration = getScheduleConfiguration();
    const now = Date.now();
    const [packages, blocks] = await Promise.all([
      prisma.servicePackage.findMany({
        where: { active: true },
        orderBy: { basePriceCents: "asc" },
        select: { id: true, name: true, durationMin: true, basePriceCents: true },
      }),
      prisma.scheduleBlock.findMany({
        where: { endsAt: { gt: new Date(now - 86_400_000) } },
        orderBy: { startsAt: "asc" },
        select: { id: true, startsAt: true, endsAt: true, wholeDay: true },
      }),
    ]);
    return Response.json({
      timeZone: BUSINESS_TIME_ZONE,
      openMinute: configuration.openMinute,
      closeMinute: configuration.closeMinute,
      stepMinutes: configuration.stepMinutes,
      bufferMinutes: configuration.bufferMinutes,
      pickupExtraMinutes: configuration.pickupExtraMinutes,
      holdMinutes: configuration.holdMinutes,
      days: listCalendarDays(configuration, now),
      packages,
      blocks,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Schedule lookup failed:", databaseErrorReason(error));
    return Response.json({ error: "schedule_unavailable" }, { status: 503 });
  }
}

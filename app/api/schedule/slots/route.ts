import { z } from "zod";
import { authorizeBookingOperator } from "../../../../lib/api-security";
import { databaseErrorReason } from "../../../../lib/database-error";
import { prisma } from "../../../../lib/prisma";
import {
  findBusyIntervals,
  getScheduleConfiguration,
  listAvailableDays,
  operatorConfiguration,
  serviceMinutes,
} from "../../../../lib/schedule";

export const dynamic = "force-dynamic";

const querySchema = z.union([
  z.object({ packageId: z.string().uuid() }).strict(),
  z.object({ bookingId: z.string().uuid() }).strict(),
]);

/** Start times the washer can choose for a new wash, or for moving an existing one. */
export async function GET(request: Request): Promise<Response> {
  const unauthorized = authorizeBookingOperator(request);
  if (unauthorized) return unauthorized;
  const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return Response.json({ error: "invalid_slots_query" }, { status: 400 });

  try {
    const configuration = operatorConfiguration(getScheduleConfiguration());
    let durationMin: number;
    let workflow: "MOBILE_WASH" | "PICKUP_WASH_RETURN" = "MOBILE_WASH";
    let ignoredBookingId: string | undefined;
    if ("bookingId" in query.data) {
      const booking = await prisma.booking.findUnique({
        where: { id: query.data.bookingId },
        select: { id: true, workflow: true, package: { select: { durationMin: true } } },
      });
      if (!booking) return Response.json({ error: "booking_not_found" }, { status: 404 });
      ({ workflow, id: ignoredBookingId } = booking);
      durationMin = booking.package.durationMin;
    } else {
      const servicePackage = await prisma.servicePackage.findUnique({
        where: { id: query.data.packageId },
        select: { active: true, durationMin: true },
      });
      if (!servicePackage?.active) return Response.json({ error: "package_unavailable" }, { status: 422 });
      durationMin = servicePackage.durationMin;
    }
    const now = Date.now();
    const days = listAvailableDays(
      serviceMinutes(durationMin, workflow, configuration),
      await findBusyIntervals(prisma, configuration, now, ignoredBookingId),
      configuration,
      now,
    );
    return Response.json({ days }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Operator slot lookup failed:", databaseErrorReason(error));
    return Response.json({ error: "schedule_unavailable" }, { status: 503 });
  }
}

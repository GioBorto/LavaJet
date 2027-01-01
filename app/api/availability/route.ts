import { z } from "zod";
import { databaseErrorReason } from "../../../lib/database-error";
import { prisma } from "../../../lib/prisma";
import {
  BUSINESS_TIME_ZONE,
  findBusyIntervals,
  getScheduleConfiguration,
  listAvailableDays,
  ScheduleConfigurationError,
  serviceMinutes,
} from "../../../lib/schedule";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  packageId: z.string().uuid(),
  workflow: z.enum(["MOBILE_WASH", "PICKUP_WASH_RETURN"]),
});

/** Public: returns only free start times, never anything about existing bookings. */
export async function GET(request: Request): Promise<Response> {
  const query = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return Response.json({ error: "invalid_availability_query" }, { status: 400 });

  try {
    const configuration = getScheduleConfiguration();
    const servicePackage = await prisma.servicePackage.findUnique({
      where: { id: query.data.packageId },
      select: { active: true, durationMin: true },
    });
    if (!servicePackage?.active) return Response.json({ error: "package_unavailable" }, { status: 422 });
    const now = Date.now();
    const days = listAvailableDays(
      serviceMinutes(servicePackage.durationMin, query.data.workflow, configuration),
      await findBusyIntervals(prisma, configuration, now),
      configuration,
      now,
    );
    return Response.json({ timeZone: BUSINESS_TIME_ZONE, days }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error(
      "Availability lookup failed:",
      error instanceof ScheduleConfigurationError ? error.message : databaseErrorReason(error),
    );
    return Response.json({ error: "availability_unavailable" }, { status: 503 });
  }
}

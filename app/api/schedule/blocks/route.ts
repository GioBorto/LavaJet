import { z } from "zod";
import { authorizeBookingOperator } from "../../../../lib/api-security";
import { databaseErrorReason } from "../../../../lib/database-error";
import { prisma } from "../../../../lib/prisma";
import { businessTime, lockSchedule } from "../../../../lib/schedule";

const DAY_MINUTES = 1_440;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const day = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(day.getTime()) && day.toISOString().startsWith(value);
  });
const blockSchema = z.union([
  z.object({ date, wholeDay: z.literal(true) }).strict(),
  z.object({
    date,
    startMinute: z.number().int().min(0).max(DAY_MINUTES),
    endMinute: z.number().int().min(0).max(DAY_MINUTES),
  }).strict().refine((value) => value.endMinute > value.startMinute),
]);

/** Closes a time or a whole day to new bookings. Existing bookings are never touched. */
export async function POST(request: Request): Promise<Response> {
  const unauthorized = authorizeBookingOperator(request);
  if (unauthorized) return unauthorized;
  let input: z.infer<typeof blockSchema>;
  try {
    input = blockSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "invalid_block" }, { status: 400 });
  }
  const wholeDay = "wholeDay" in input;
  const startsAt = new Date(businessTime(input.date, "wholeDay" in input ? 0 : input.startMinute));
  const endsAt = new Date(businessTime(input.date, "wholeDay" in input ? DAY_MINUTES : input.endMinute));
  if (endsAt.getTime() <= Date.now()) return Response.json({ error: "block_in_the_past" }, { status: 422 });

  try {
    const block = await prisma.$transaction(async (transaction) => {
      await lockSchedule(transaction);
      const existing = await transaction.scheduleBlock.findFirst({ where: { startsAt, endsAt, wholeDay } });
      return existing ?? transaction.scheduleBlock.create({ data: { startsAt, endsAt, wholeDay } });
    });
    return Response.json({ block }, { status: 201 });
  } catch (error) {
    console.error("Schedule block creation failed:", databaseErrorReason(error));
    return Response.json({ error: "block_creation_failed" }, { status: 500 });
  }
}

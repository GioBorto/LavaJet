import { z } from "zod";
import { authorizeBookingOperator } from "../../../../../lib/api-security";
import { prisma } from "../../../../../lib/prisma";

const photoSchema = z.object({
  kind: z.enum(["before", "after"]),
  url: z.string().url().max(2048).refine((value) => new URL(value).protocol === "https:"),
}).strict();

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

  let input: z.infer<typeof photoSchema>;
  try {
    input = photoSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "invalid_photo_payload" }, { status: 400 });
  }

  try {
    const updated = await prisma.booking.updateMany({
      where: { id },
      data: input.kind === "before"
        ? { beforePhotoUrl: input.url }
        : { afterPhotoUrl: input.url },
    });
    if (updated.count !== 1) {
      return Response.json({ error: "booking_not_found" }, { status: 404 });
    }
    return Response.json({ ok: true });
  } catch {
    console.error("Booking photo URL update failed");
    return Response.json({ error: "booking_photo_update_failed" }, { status: 500 });
  }
}

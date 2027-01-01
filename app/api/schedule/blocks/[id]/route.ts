import { z } from "zod";
import { authorizeBookingOperator } from "../../../../../lib/api-security";
import { databaseErrorReason } from "../../../../../lib/database-error";
import { prisma } from "../../../../../lib/prisma";

/** Opens a closed time again. */
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const unauthorized = authorizeBookingOperator(request);
  if (unauthorized) return unauthorized;
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "invalid_block_id" }, { status: 400 });
  }
  try {
    await prisma.scheduleBlock.deleteMany({ where: { id } });
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Schedule block removal failed:", databaseErrorReason(error));
    return Response.json({ error: "block_removal_failed" }, { status: 500 });
  }
}

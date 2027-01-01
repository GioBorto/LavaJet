import { z } from "zod";
import { authorizeBookingOperator } from "../api-security";
import { databaseErrorReason } from "../database-error";
import { prisma } from "../../db";

/** Opens a closed time again. */
export async function DELETE(
  request: Request,
  params: { id: string },
): Promise<Response> {
  const unauthorized = await authorizeBookingOperator(request);
  if (unauthorized) return unauthorized;
  const { id } = params;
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

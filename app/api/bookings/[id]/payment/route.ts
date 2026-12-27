import { z } from "zod";
import { prisma } from "../../../../../lib/prisma";

const paymentModeSchema = z.object({
  mode: z.enum(["MOCK_CHECKOUT", "PAY_ON_SITE"]),
}).strict();

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return Response.json({ error: "invalid_booking_id" }, { status: 400 });
  }
  let input: z.infer<typeof paymentModeSchema>;
  try {
    input = paymentModeSchema.parse(await request.json());
  } catch {
    return Response.json({ error: "invalid_payment_mode" }, { status: 400 });
  }

  try {
    const booking = await prisma.booking.findUnique({
      where: { id },
      select: { id: true, status: true, paymentMode: true },
    });
    if (!booking) return Response.json({ error: "booking_not_found" }, { status: 404 });
    if (booking.status !== "pending") {
      return Response.json({ error: "booking_not_payable" }, { status: 409 });
    }
    if (booking.paymentMode && booking.paymentMode !== input.mode) {
      return Response.json({ error: "payment_mode_already_selected" }, { status: 409 });
    }
    if (!booking.paymentMode) {
      const updated = await prisma.booking.updateMany({
        where: { id, status: "pending", paymentMode: null },
        data: { paymentMode: input.mode },
      });
      if (updated.count === 0) {
        const latest = await prisma.booking.findUnique({
          where: { id },
          select: { status: true, paymentMode: true },
        });
        if (
          latest?.status !== "pending"
          || latest.paymentMode !== input.mode
        ) {
          return Response.json({ error: "payment_mode_already_selected" }, { status: 409 });
        }
      }
    }
    return Response.json({
      bookingId: booking.id,
      mode: input.mode,
      providerConnected: false,
      message: input.mode === "MOCK_CHECKOUT"
        ? "Pedido registrado em modo demonstrativo; nenhum pagamento foi cobrado."
        : "Pedido confirmado para pagamento no local.",
    });
  } catch {
    console.error("Booking payment mode update failed");
    return Response.json({ error: "payment_mode_unavailable" }, { status: 500 });
  }
}

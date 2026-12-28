import type { ServerPriceQuote } from "./pricing";
import { z } from "zod";

// MOCK_CHECKOUT only survives in the type to read bookings created before it was removed.
export type ConfirmationMode = "MOCK_CHECKOUT" | "PAY_ON_SITE";

export const bookingConfirmationSchema = z.object({
  mode: z.literal("PAY_ON_SITE"),
}).strict();

export class BookingConfirmationError extends Error {
  constructor(
    readonly code: "IDEMPOTENCY_CONFLICT" | "QUOTE_CHANGED",
    message: string,
  ) {
    super(message);
    this.name = "BookingConfirmationError";
  }
}

export function getConfirmationDisposition(
  existingKey: string | null,
  existingMode: ConfirmationMode | null,
  requestKey: string,
  requestMode: ConfirmationMode,
): "new" | "duplicate" {
  if (existingKey === requestKey && existingMode === requestMode) return "duplicate";
  if (existingKey === null && existingMode === null) return "new";
  throw new BookingConfirmationError(
    "IDEMPOTENCY_CONFLICT",
    "Booking was already confirmed with a different idempotency key or mode",
  );
}

export function assertPersistedQuoteMatches(
  persisted: ServerPriceQuote,
  current: ServerPriceQuote,
): void {
  if (
    persisted.basePriceCents !== current.basePriceCents
    || persisted.travelFeeCents !== current.travelFeeCents
    || persisted.totalCents !== current.totalCents
  ) {
    throw new BookingConfirmationError(
      "QUOTE_CHANGED",
      "The server-calculated quote no longer matches the persisted booking",
    );
  }
}

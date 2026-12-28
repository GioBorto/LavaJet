export const BOOKING_STATUSES = [
  "pending",
  "on_the_way",
  "washing",
  "inspection",
  "done",
  "cancelled",
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export interface BookingStateSnapshot {
  status: BookingStatus;
}

export class BookingStateError extends Error {
  constructor(readonly code: "INVALID_STATUS" | "INVALID_TRANSITION") {
    super(code);
    this.name = "BookingStateError";
  }
}

const NEXT_STATUSES: Record<BookingStatus, readonly BookingStatus[]> = {
  pending: ["on_the_way", "cancelled"],
  on_the_way: ["washing", "cancelled"],
  washing: ["inspection", "cancelled"],
  inspection: ["done", "cancelled"],
  done: [],
  cancelled: [],
};

// Undoes a mistaken tap, one step at a time. "done" is final: the customer was already notified.
const PREVIOUS_STATUS: Partial<Record<BookingStatus, BookingStatus>> = {
  on_the_way: "pending",
  washing: "on_the_way",
  inspection: "washing",
};

export function isBookingStatus(value: unknown): value is BookingStatus {
  return typeof value === "string" && BOOKING_STATUSES.includes(value as BookingStatus);
}

export function canTransitionBookingStatus(
  from: BookingStatus,
  to: BookingStatus,
): boolean {
  return NEXT_STATUSES[from].includes(to) || PREVIOUS_STATUS[from] === to;
}

export function validateBookingTransition(
  booking: BookingStateSnapshot,
  nextStatus: BookingStatus,
): void {
  if (!isBookingStatus(nextStatus)) {
    throw new BookingStateError("INVALID_STATUS");
  }
  if (!canTransitionBookingStatus(booking.status, nextStatus)) {
    throw new BookingStateError("INVALID_TRANSITION");
  }
}

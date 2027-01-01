import { createFileRoute } from "@tanstack/react-router";
import { POST } from "#/server/api/booking-payment";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/bookings/$id/payment")({
  server: {
    handlers: {
      POST: ({ request, params }) => POST(request, params),
      ANY: methodNotAllowed,
    },
  },
});

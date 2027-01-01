import { createFileRoute } from "@tanstack/react-router";
import { PATCH } from "#/server/api/booking-photos";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/bookings/$id/photos")({
  server: {
    handlers: {
      PATCH: ({ request, params }) => PATCH(request, params),
      ANY: methodNotAllowed,
    },
  },
});

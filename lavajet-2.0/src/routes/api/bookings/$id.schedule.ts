import { createFileRoute } from "@tanstack/react-router";
import { PATCH } from "#/server/api/booking-schedule";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/bookings/$id/schedule")({
  server: {
    handlers: {
      PATCH: ({ request, params }) => PATCH(request, params),
      ANY: methodNotAllowed,
    },
  },
});

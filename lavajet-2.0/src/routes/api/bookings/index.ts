import { createFileRoute } from "@tanstack/react-router";
import { GET, POST } from "#/server/api/bookings";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/bookings/")({
  server: {
    handlers: {
      GET: ({ request }) => GET(request),
      POST: ({ request }) => POST(request),
      ANY: methodNotAllowed,
    },
  },
});

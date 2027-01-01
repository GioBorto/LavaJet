import { createFileRoute } from "@tanstack/react-router";
import { GET, POST } from "#/server/api/supabase-bookings-webhook";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/webhooks/supabase-bookings")({
  server: {
    handlers: {
      GET: () => GET(),
      POST: ({ request }) => POST(request),
      ANY: methodNotAllowed,
    },
  },
});

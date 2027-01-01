import { createFileRoute } from "@tanstack/react-router";
import { GET, POST } from "#/server/api/notifications-reconcile";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/notifications/reconcile")({
  server: {
    handlers: {
      GET: () => GET(),
      POST: ({ request }) => POST(request),
      ANY: methodNotAllowed,
    },
  },
});

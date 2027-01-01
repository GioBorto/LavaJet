import { createFileRoute } from "@tanstack/react-router";
import { GET } from "#/server/api/schedule-slots";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/schedule/slots")({
  server: {
    handlers: {
      GET: ({ request }) => GET(request),
      ANY: methodNotAllowed,
    },
  },
});

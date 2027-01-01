import { createFileRoute } from "@tanstack/react-router";
import { GET } from "#/server/api/availability";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/availability")({
  server: {
    handlers: {
      GET: ({ request }) => GET(request),
      ANY: methodNotAllowed,
    },
  },
});

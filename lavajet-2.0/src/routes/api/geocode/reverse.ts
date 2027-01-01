import { createFileRoute } from "@tanstack/react-router";
import { POST } from "#/server/api/geocode-reverse";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/geocode/reverse")({
  server: {
    handlers: {
      POST: ({ request }) => POST(request),
      ANY: methodNotAllowed,
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { GET } from "#/server/api/geocode-search";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/geocode/search")({
  server: {
    handlers: {
      GET: ({ request }) => GET(request),
      ANY: methodNotAllowed,
    },
  },
});

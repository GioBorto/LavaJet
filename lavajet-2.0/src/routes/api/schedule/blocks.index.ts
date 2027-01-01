import { createFileRoute } from "@tanstack/react-router";
import { POST } from "#/server/api/schedule-blocks";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/schedule/blocks/")({
  server: {
    handlers: {
      POST: ({ request }) => POST(request),
      ANY: methodNotAllowed,
    },
  },
});

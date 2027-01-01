import { createFileRoute } from "@tanstack/react-router";
import { DELETE } from "#/server/api/schedule-block";
import { methodNotAllowed } from "#/server/http";

export const Route = createFileRoute("/api/schedule/blocks/$id")({
  server: {
    handlers: {
      DELETE: ({ request, params }) => DELETE(request, params),
      ANY: methodNotAllowed,
    },
  },
});

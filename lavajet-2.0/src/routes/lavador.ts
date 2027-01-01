import { createFileRoute } from "@tanstack/react-router";
import { renderPanel } from "#/server/panel";

export const Route = createFileRoute("/lavador")({
  server: { handlers: { GET: ({ request }) => renderPanel(request) } },
});

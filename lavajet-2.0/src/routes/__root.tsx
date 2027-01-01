import type { ReactNode } from "react";
import { createRootRoute, HeadContent, Link, ScriptOnce, Scripts } from "@tanstack/react-router";
import { TanStackDevtools } from "@tanstack/react-devtools";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import WaterBackground from "#/components/water-background";
import { daytimeScript } from "#/lib/daytime";
import stylesheet from "../styles/app.css?url";

const font = (weight: number) => ({
  rel: "preload", href: `/fonts/barlow-${weight}.woff2`, as: "font", type: "font/woff2", crossOrigin: "anonymous" as const,
});

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "LavaJet, lavaggio auto in tutto il Ticino" },
      { name: "description", content: "Prenota un lavaggio mobile per la tua auto in tutto il Ticino." },
    ],
    links: [font(700), font(500), { rel: "stylesheet", href: stylesheet }],
  }),
  notFoundComponent: NotFound,
  shellComponent: RootDocument,
});

function NotFound() {
  return (
    <main className="page">
      <section className="intro">
        <h1>Questa pagina non esiste.</h1>
        <p><Link className="text-inherit underline underline-offset-4" to="/">Prenota un lavaggio</Link></p>
      </section>
    </main>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="it" suppressHydrationWarning>
      <head>
        <ScriptOnce>{daytimeScript}</ScriptOnce>
        <HeadContent />
      </head>
      <body>
        <WaterBackground />
        {children}
        {import.meta.env.DEV && (
          <TanStackDevtools
            config={{ position: "bottom-right" }}
            plugins={[{ name: "TanStack Router", render: <TanStackRouterDevtoolsPanel /> }]}
          />
        )}
        <Scripts />
      </body>
    </html>
  );
}

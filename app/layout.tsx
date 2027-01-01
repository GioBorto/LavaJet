import type { Metadata } from "next";
import type { ReactNode } from "react";
import { daytimeScript } from "../lib/daytime";
import WaterBackground from "./water-background";
import "./globals.css";
import "./motion.css";

export const metadata: Metadata = {
  title: "LavaJet, lavaggio auto in tutto il Ticino",
  description: "Prenota un lavaggio mobile per la tua auto in tutto il Ticino.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="it" suppressHydrationWarning>
      <head>
        <link rel="preload" href="/fonts/barlow-700.woff2" as="font" type="font/woff2" crossOrigin="" />
        <link rel="preload" href="/fonts/barlow-500.woff2" as="font" type="font/woff2" crossOrigin="" />
      </head>
      <body>
        <script dangerouslySetInnerHTML={{ __html: daytimeScript }} />
        <WaterBackground />
        {children}
      </body>
    </html>
  );
}

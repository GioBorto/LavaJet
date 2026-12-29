import type { Metadata } from "next";
import type { ReactNode } from "react";
import { daytimeScript } from "../lib/daytime";
import WaterBackground from "./water-background";
import "./globals.css";

export const metadata: Metadata = {
  title: "LavaJet | Lavaggio auto in tutto il Ticino",
  description: "Prenota un lavaggio mobile per la tua auto in tutto il Ticino.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="it" suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: daytimeScript }} />
        <WaterBackground />
        {children}
      </body>
    </html>
  );
}

import type { Metadata } from "next";
import type { ReactNode } from "react";
import WaterBackground from "./water-background";
import "./globals.css";

export const metadata: Metadata = {
  title: "LavaJet | Lavaggio auto a Melide",
  description: "Prenota un lavaggio mobile per la tua auto a Melide e dintorni.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="it">
      <body>
        <WaterBackground />
        {children}
      </body>
    </html>
  );
}

import type { Metadata } from "next";
import Image from "next/image";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Workspace status · AdAura",
  description: "Connection status for the AdAura advertising workspace.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <header className="brand-bar">
          <div className="content-width">
            <Image src="/brand/adaura.svg" alt="AdAura" width={112} height={34} />
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}

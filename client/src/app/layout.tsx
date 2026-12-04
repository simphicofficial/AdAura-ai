import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { clerkConfigured } from "@/features/identity/clerk-config";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "AdAura", template: "%s · AdAura" },
  description: "Campaign workspace for fashion businesses.",
};

// Clerk's components take the shared theme from design.md through CSS variables.
const appearance = {
  variables: {
    colorPrimary: "var(--plum)",
    colorPrimaryForeground: "#ffffff",
    colorForeground: "var(--ink)",
    colorMutedForeground: "var(--muted)",
    colorBackground: "#ffffff",
    colorInput: "#ffffff",
    colorInputForeground: "var(--ink)",
    colorBorder: "var(--line)",
    colorRing: "var(--focus)",
    colorDanger: "#a3361f",
    fontFamily: '"Instrument Sans", Inter, system-ui, sans-serif',
    fontSize: "0.875rem",
    borderRadius: "8px",
  },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {clerkConfigured() ? (
          <ClerkProvider
            appearance={appearance}
            taskUrls={{ "choose-organization": "/select-business" }}
          >
            {children}
          </ClerkProvider>
        ) : (
          children
        )}
      </body>
    </html>
  );
}

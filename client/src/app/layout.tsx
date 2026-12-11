import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { Plus_Jakarta_Sans } from "next/font/google";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: { default: "AdAura", template: "%s · AdAura" },
  description: "Campaign workspace for fashion businesses.",
};

// Clerk's components take the shadcn theme (globals.css) through CSS variables.
const appearance = {
  variables: {
    colorPrimary: "var(--primary)",
    colorPrimaryForeground: "#ffffff",
    colorForeground: "var(--foreground)",
    colorMutedForeground: "var(--muted-foreground)",
    colorBackground: "#ffffff",
    colorInput: "#ffffff",
    colorInputForeground: "var(--foreground)",
    colorBorder: "var(--input)",
    colorRing: "var(--ring)",
    colorDanger: "var(--destructive)",
    fontFamily: "var(--font-sans), system-ui, sans-serif",
    fontSize: "0.875rem",
    borderRadius: "0.75rem",
  },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className={cn("font-sans", jakarta.variable)}>
      <body>
        {clerkConfigured() ? (
          <ClerkProvider
            appearance={appearance}
            taskUrls={{ "choose-organization": "/select-business" }}
          >
            <TooltipProvider>{children}</TooltipProvider>
          </ClerkProvider>
        ) : (
          <TooltipProvider>{children}</TooltipProvider>
        )}
      </body>
    </html>
  );
}

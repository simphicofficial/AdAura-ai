import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { Geist, Instrument_Serif, Noto_Nastaliq_Urdu } from "next/font/google";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import "./globals.css";

// No automatic Arial fallback for Geist: Arial has Arabic glyphs and would take Urdu before Nastaliq.
const geist = Geist({ subsets: ["latin"], variable: "--font-geist", adjustFontFallback: false });
const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: "italic", variable: "--font-serif" });
const urdu = Noto_Nastaliq_Urdu({ subsets: ["arabic"], weight: ["400", "600"], variable: "--font-urdu", preload: false });

// AdAura's customers have businesses, not "organizations" (Clerk's word).
const clerkWording = {
  dividerText: "or continue with email",
  taskChooseOrganization: {
    chooseOrganization: { action__createOrganization: "Create a new business" },
    createOrganization: {
      formButtonSubmit: "Create business",
      formFieldLabel__name: "Business name",
      formFieldInputPlaceholder__name: "e.g. Noor Threads",
    },
  },
};

export const metadata: Metadata = {
  title: { default: "AdAura", template: "%s · AdAura" },
  description: "Campaign workspace for fashion businesses.",
};

// Clerk's components take the shadcn theme (globals.css) through CSS variables.
const appearance = {
  variables: {
    colorPrimary: "var(--primary)",
    colorPrimaryForeground: "var(--primary-foreground)",
    colorForeground: "var(--foreground)",
    colorMutedForeground: "var(--muted-foreground)",
    colorBackground: "var(--card)",
    colorInput: "var(--card)",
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
    <html lang="en" className={cn("font-sans", geist.variable, serif.variable, urdu.variable)}>
      <body>
        {clerkConfigured() ? (
          <ClerkProvider
            appearance={appearance}
            // Clerk opens this page before and after a business is chosen or created; the setup must stay open then (D75).
            taskUrls={{ "choose-organization": "/onboarding" }}
            localization={clerkWording}
            // Without it Clerk goes to `/`, which is the landing page.
            afterSignOutUrl="/sign-in"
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

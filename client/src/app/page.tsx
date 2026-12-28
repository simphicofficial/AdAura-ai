import { clerkConfigured } from "@/features/identity/clerk-config";
import { LandingSession } from "@/features/landing/session-links";
import type { Metadata } from "next";
import { LandingPage } from "@/features/landing/landing-page";

export const metadata: Metadata = {
  title: { absolute: "AdAura — AI fashion photography and advertising" },
  description: "Create ads for clothing, footwear, jewelry, bags and accessories. Plan, review and track your campaigns with AdAura.",
};

/** Everyone sees the landing page, signed in or not (owner, 28 December). Signing in leads to the desk. */
export default function HomePage() {
  const landing = <LandingPage />;
  return clerkConfigured() ? <LandingSession>{landing}</LandingSession> : landing;
}

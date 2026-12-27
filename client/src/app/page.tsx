import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { LandingPage } from "@/features/landing/landing-page";

export const metadata: Metadata = {
  title: { absolute: "AdAura — AI fashion photography and advertising" },
  description: "Create ads for clothing, footwear, jewelry, bags and accessories. Plan, review and track your campaigns with AdAura.",
};

export default async function HomePage() {
  // Signed-in people go straight to work, as before; everyone else sees the landing page.
  if (clerkConfigured() && (await auth()).userId) redirect("/desk");
  return <LandingPage />;
}

// Development-only preview of the landing page for someone who is signed in. It answers 404 in a
// production build; delete this folder to remove it.
import { notFound } from "next/navigation";
import { LandingPage } from "@/features/landing/landing-page";

export default function LandingPreview() {
  if (process.env.NODE_ENV === "production") notFound();
  return <LandingPage />;
}

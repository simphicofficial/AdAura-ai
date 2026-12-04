import { SignUp } from "@clerk/nextjs";
import type { Metadata } from "next";
import { AuthShell } from "@/features/identity/auth-shell";
import { clerkFormAppearance } from "@/features/identity/clerk-appearance";

export const metadata: Metadata = { title: "Create an account" };

export default function SignUpPage() {
  return (
    <AuthShell
      eyebrow="Start your workspace"
      title="Create your account."
      lead="Use your work email. You will set up your business next."
      aside={{ prompt: "Already have an account?", label: "Sign in", href: "/sign-in" }}
    >
      <SignUp appearance={clerkFormAppearance} signInUrl="/sign-in" fallbackRedirectUrl="/desk" />
    </AuthShell>
  );
}

import { SignIn } from "@clerk/nextjs";
import type { Metadata } from "next";
import { AuthShell } from "@/features/identity/auth-shell";
import { clerkFormAppearance } from "@/features/identity/clerk-appearance";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <AuthShell
      eyebrow="Welcome to your workspace"
      title="Welcome back."
      lead="Sign in to manage your campaigns."
      aside={{ prompt: "New to AdAura?", label: "Create an account", href: "/sign-up" }}
    >
      <SignIn appearance={clerkFormAppearance} signUpUrl="/sign-up" fallbackRedirectUrl="/desk" />
    </AuthShell>
  );
}

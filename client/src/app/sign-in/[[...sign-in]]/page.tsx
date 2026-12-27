import { SignIn } from "@clerk/nextjs";
import type { Metadata } from "next";
import Link from "next/link";
import { AccountShell } from "@/features/identity/account-shell";
import { clerkFormAppearance } from "@/features/identity/clerk-appearance";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <AccountShell
      title="Welcome back"
      lead="Sign in to your AdAura workspace."
      after={
        <p className="account-after">
          New to AdAura? <Link href="/sign-up">Create an account</Link>
        </p>
      }
    >
      <SignIn appearance={clerkFormAppearance} signUpUrl="/sign-up" fallbackRedirectUrl="/desk" />
    </AccountShell>
  );
}

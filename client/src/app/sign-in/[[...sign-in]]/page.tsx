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
      romanUrdu={{
        title: "Khush aamdeed",
        lead: "Apne AdAura workspace mein sign in karein.",
        after: (
          <p className="account-after">
            AdAura par naye hain? <Link href="/sign-up">Account banayein</Link>
          </p>
        ),
      }}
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

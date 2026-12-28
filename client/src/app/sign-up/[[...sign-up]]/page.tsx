import { SignUp } from "@clerk/nextjs";
import type { Metadata } from "next";
import Link from "next/link";
import { AccountShell } from "@/features/identity/account-shell";
import { clerkFormAppearance } from "@/features/identity/clerk-appearance";

export const metadata: Metadata = { title: "Create an account" };

export default function SignUpPage() {
  return (
    <AccountShell
      title="Create your account"
      lead="Use your work email. Next you will name your business, then add your brand profile."
      step="account"
      romanUrdu={{
        title: "Apna account banayein",
        lead: "Apna kaam ka email dein. Phir business ka naam aur brand profile shamil karein.",
        after: (
          <p className="account-after">
            Pehle se account hai? <Link href="/sign-in">Sign in karein</Link>
          </p>
        ),
      }}
      after={
        <p className="account-after">
          Already have an account? <Link href="/sign-in">Sign in</Link>
        </p>
      }
    >
      <SignUp appearance={clerkFormAppearance} signInUrl="/sign-in" fallbackRedirectUrl="/desk" />
    </AccountShell>
  );
}

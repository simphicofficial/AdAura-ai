import type { ReactNode } from "react";
import { TwinLogo } from "@/components/brand/twin-logo";
import { OnboardingProgress, type OnboardingStep } from "./auth-shell";
import { CampaignShowcase } from "./campaign-showcase";
import { clerkConfigured } from "./clerk-config";
import { SignInUnavailable } from "./membership-pending";
import "./account.css";

/** Full-page account screen: the campaign showcase beside one Clerk form. */
export function AccountShell({ title, lead, step, after, children }: { title: string; lead: string; step?: OnboardingStep; after?: ReactNode; children: ReactNode }) {
  return (
    <main className="account">
      <CampaignShowcase />
      <section>
        <header>
          <TwinLogo href="/" />
        </header>
        <div className="account-content">
          {step && <OnboardingProgress current={step} />}
          <h1>{title}</h1>
          <p>{lead}</p>
          <div className="auth-form">{clerkConfigured() ? children : <SignInUnavailable />}</div>
          {after}
        </div>
        <footer>Each business workspace is private to its own team.</footer>
      </section>
    </main>
  );
}

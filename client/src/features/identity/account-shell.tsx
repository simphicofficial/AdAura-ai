import type { ReactNode } from "react";
import { TwinLogo } from "@/components/brand/twin-logo";
import { CampaignShowcase } from "./campaign-showcase";
import { clerkConfigured } from "./clerk-config";
import { SignInUnavailable } from "./membership-pending";
import { OnboardingProgress, type OnboardingStep } from "./onboarding-progress";
import "./account.css";

/** Full-page account screen: the campaign showcase beside one Clerk form. */
export function AccountShell({ title, lead, step, after, aside, children }: { title: string; lead: string; step?: OnboardingStep; after?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <main className="account">
      {aside ?? <CampaignShowcase />}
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

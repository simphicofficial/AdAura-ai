"use client";

import { useState, type ReactNode } from "react";
import { TwinLogo } from "@/components/brand/twin-logo";
import { CampaignShowcase } from "./campaign-showcase";
import { OnboardingProgress, type OnboardingStep } from "./onboarding-progress";
import "./account.css";

/** Full-page account screen: the campaign showcase beside one Clerk form. */
type Copy = { title: string; lead: string; after?: ReactNode };

export type AccountFrameProps = Copy & {
  romanUrdu?: Copy;
  step?: OnboardingStep;
  aside?: ReactNode;
  children: ReactNode;
};

export function AccountFrame({ step, aside, children, romanUrdu, ...english }: AccountFrameProps) {
  const [urdu, setUrdu] = useState(false);
  const { title, lead, after } = urdu && romanUrdu ? romanUrdu : english;
  return (
    <main className="account" lang={urdu ? "ur-Latn" : "en"} data-step={step}>
      {aside ?? <CampaignShowcase urdu={urdu} />}
      <section>
        <header>
          <TwinLogo href="/" />
          {romanUrdu && (
            <select aria-label="Language" value={urdu ? "ur-Latn" : "en"} onChange={(e) => setUrdu(e.target.value === "ur-Latn")}>
              <option value="en">English</option>
              <option value="ur-Latn">Roman Urdu</option>
            </select>
          )}
        </header>
        <div className="account-content">
          {step && <OnboardingProgress current={step} urdu={urdu} />}
          <h1>{title}</h1>
          <p>{lead}</p>
          <div className="auth-form" lang="en">{children}</div>
          {after}
        </div>
        <footer>{urdu ? "Har business ka workspace sirf us ki team ke liye hai." : "Each business workspace is private to its own team."}</footer>
      </section>
    </main>
  );
}

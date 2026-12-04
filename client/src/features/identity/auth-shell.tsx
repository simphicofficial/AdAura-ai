import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { clerkConfigured } from "./clerk-config";
import { SignInUnavailable } from "./membership-pending";

export type OnboardingStep = "account" | "business" | "brand";

type AuthShellProps = {
  eyebrow: string;
  title: string;
  lead: string;
  aside?: { prompt: string; label: string; href: string };
  /** Shown on sign-up and business setup so a new merchant sees where they are in onboarding. */
  step?: OnboardingStep;
  /** The panel beside the form: the sign-in story, or what a business workspace contains. */
  visual?: "campaign" | "business";
  children: ReactNode;
};

const steps: { id: OnboardingStep; label: string; detail: string }[] = [
  { id: "account", label: "Your account", detail: "Email and password" },
  { id: "business", label: "Your business", detail: "Team workspace" },
  { id: "brand", label: "Brand profile", detail: "Inside the workspace" },
];

/** Split authentication layout: an editorial panel on the left, the form on the right. */
export function AuthShell({
  eyebrow,
  title,
  lead,
  aside,
  step,
  visual = "campaign",
  children,
}: AuthShellProps) {
  return (
    <div className="auth-page">
      <section className="auth-visual" aria-label="About AdAura">
        <Image
          src="/brand/auth-editorial.png"
          alt=""
          fill
          priority
          sizes="(max-width: 960px) 0px, 50vw"
          className="auth-photo"
        />
        <Image
          src="/brand/adaura.svg"
          alt="AdAura"
          width={132}
          height={40}
          className="auth-wordmark"
        />
        {visual === "business" ? <BusinessStory /> : <CampaignStory />}
      </section>

      <main className="auth-main">
        <header className="auth-header">
          <Image
            src="/brand/adaura-dark.svg"
            alt="AdAura"
            width={108}
            height={33}
            className="auth-wordmark-compact"
          />
          {aside && (
            <p className="auth-aside">
              {aside.prompt} <Link href={aside.href}>{aside.label} →</Link>
            </p>
          )}
        </header>

        <div className="auth-column">
          {step && <OnboardingProgress current={step} />}
          <p className="eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p className="auth-lead">{lead}</p>
          <div className="auth-form">{clerkConfigured() ? children : <SignInUnavailable />}</div>
        </div>

        <footer className="auth-footer">
          <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14">
            <path
              d="M8 1.5 3 3.5v4c0 3.1 2.1 5.9 5 6.9 2.9-1 5-3.8 5-6.9v-4L8 1.5Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
          </svg>
          Each business workspace is private to its own team.
        </footer>
      </main>
    </div>
  );
}

function OnboardingProgress({ current }: { current: OnboardingStep }) {
  const currentIndex = steps.findIndex((item) => item.id === current);
  return (
    <nav className="onboarding-steps" aria-label="Setup progress">
      <ol>
        {steps.map((item, index) => {
          const state = index < currentIndex ? "done" : index === currentIndex ? "current" : "next";
          return (
            <li
              key={item.id}
              className={`onboarding-step ${state}`}
              aria-current={state === "current" ? "step" : undefined}
            >
              <span className="onboarding-marker" aria-hidden="true">
                {state === "done" ? "✓" : index + 1}
              </span>
              <span className="onboarding-text">
                <span className="onboarding-label">{item.label}</span>
                <span className="onboarding-detail">
                  {state === "done" ? "Done" : item.detail}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Sign-in and sign-up: what the workspace does, stated within the Phase 1 scope (Facebook Feed). */
function CampaignStory() {
  return (
    <div className="auth-story">
      <div className="auth-preview" aria-hidden="true">
        <div className="auth-preview-head">
          <span className="auth-preview-dot" />
          <span>Eid edit · Facebook Feed</span>
        </div>
        <p className="auth-preview-status">Awaiting your approval</p>
        <div className="auth-preview-row">
          <span>Plan</span>
          <span className="auth-preview-tick">Approved</span>
        </div>
        <div className="auth-preview-row">
          <span>Content</span>
          <span className="auth-preview-tick">Approved</span>
        </div>
        <div className="auth-preview-row">
          <span>Publish</span>
          <span className="auth-preview-wait">Your call</span>
        </div>
      </div>
      <p className="auth-headline">Campaigns that look like your collection.</p>
      <ul className="auth-points">
        <li>Plan around the occasions your customers shop for</li>
        <li>Generate on-brand visuals and copy from your own products</li>
        <li>Nothing goes live or spends without a person approving it</li>
      </ul>
    </div>
  );
}

/** Business setup: one Clerk organization is one business with its own team and data (D4). */
function BusinessStory() {
  return (
    <div className="auth-story">
      <p className="auth-headline">One workspace per business.</p>
      <p className="auth-story-lead">
        Brand, campaigns, ad account and billing stay inside the business they belong to. Invite
        your team and give each person a role.
      </p>
      <dl className="auth-roles">
        <div>
          <dt>Owner</dt>
          <dd>Manages the team, ad account, billing and approves spend</dd>
        </div>
        <div>
          <dt>Editor</dt>
          <dd>Prepares campaigns and approves plans and content</dd>
        </div>
        <div>
          <dt>Viewer</dt>
          <dd>Follows campaigns and results</dd>
        </div>
      </dl>
    </div>
  );
}

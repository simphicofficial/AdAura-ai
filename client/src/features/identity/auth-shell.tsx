import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { Eyebrow } from "@/components/app/page";
import { cn } from "@/lib/utils";
import { clerkConfigured } from "./clerk-config";
import { SignInUnavailable } from "./membership-pending";
import { CheckIcon, ShieldIcon } from "@/components/icons";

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
export function AuthShell({ eyebrow, title, lead, aside, step, visual = "campaign", children }: AuthShellProps) {
  return (
    <div className="grid min-h-svh bg-background lg:grid-cols-2">
      <section
        aria-label="About AdAura"
        className="relative hidden h-svh flex-col justify-between overflow-hidden bg-panel p-10 text-white lg:sticky lg:top-0 lg:flex xl:p-14"
      >
        <Image src="/brand/auth-editorial.png" alt="" fill priority sizes="(max-width: 1024px) 0px, 50vw" className="object-cover object-[center_18%]" />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[linear-gradient(180deg,rgb(22_22_26/0.6)_0%,transparent_25%),linear-gradient(180deg,transparent_35%,rgb(22_22_26/0.88)_72%,rgb(22_22_26)_100%)]"
        />
        <Image src="/brand/adaura.svg" alt="AdAura" width={124} height={38} className="relative z-10" />
        <div className="relative z-10 max-w-md">{visual === "business" ? <BusinessStory /> : <CampaignStory />}</div>
      </section>

      <main className="flex min-h-svh flex-col px-5 py-6 sm:px-10 lg:px-16">
        <header className="flex min-h-9 items-center justify-between gap-4 lg:justify-end">
          <Image src="/brand/adaura-dark.svg" alt="AdAura" width={104} height={32} className="lg:hidden" />
          {aside && (
            <p className="text-sm text-muted-foreground">
              {aside.prompt}{" "}
              <Link href={aside.href} className="inline-flex items-center gap-1 font-bold text-foreground hover:underline">
                {aside.label} →
              </Link>
            </p>
          )}
        </header>

        <div className="mx-auto my-auto w-full max-w-[25rem] py-10">
          {step && <OnboardingProgress current={step} />}
          <Eyebrow className="mb-2">{eyebrow}</Eyebrow>
          <h1 className="text-3xl font-extrabold tracking-tight md:text-4xl">{title}</h1>
          <p className="mt-2 mb-8 text-muted-foreground">{lead}</p>
          <div className="auth-form">{clerkConfigured() ? children : <SignInUnavailable />}</div>
        </div>

        <footer className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <ShieldIcon className="size-3.5" aria-hidden="true" />
          Each business workspace is private to its own team.
        </footer>
      </main>
    </div>
  );
}

export function OnboardingProgress({ current }: { current: OnboardingStep }) {
  const currentIndex = steps.findIndex((item) => item.id === current);
  return (
    <nav className="mb-8" aria-label="Setup progress">
      <ol className="grid grid-cols-3 gap-2">
        {steps.map((item, index) => {
          const state = index < currentIndex ? "done" : index === currentIndex ? "current" : "next";
          return (
            <li
              key={item.id}
              aria-current={state === "current" ? "step" : undefined}
              className={cn(
                "flex flex-col gap-2 border-t-[3px] pt-3",
                state === "done" && "border-foreground",
                state === "current" && "border-violet",
                state === "next" && "border-border",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-6 place-items-center rounded-full text-xs font-semibold",
                  state === "done" && "bg-violet text-white",
                  state === "current" && "bg-sun text-foreground ring-4 ring-violet/15",
                  state === "next" && "bg-card text-muted-foreground ring-1 ring-border",
                )}
              >
                {state === "done" ? <CheckIcon className="size-3.5" /> : index + 1}
              </span>
              <span className="grid gap-0.5">
                <span className={cn("text-sm font-bold", state === "next" && "text-muted-foreground")}>{item.label}</span>
                <span className="hidden text-xs text-muted-foreground sm:block">{state === "done" ? "Done" : item.detail}</span>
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
    <div>
      <div className="mb-8 w-full max-w-72 rounded-2xl bg-white/95 p-4 text-foreground shadow-2xl ring-1 ring-black/5 backdrop-blur" aria-hidden="true">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="size-2 rounded-full bg-sun" />
          Eid edit · Facebook Feed
        </div>
        <p className="mt-1.5 mb-2.5 font-extrabold">Awaiting your approval</p>
        {[
          ["Plan", "Approved", "text-success"],
          ["Content", "Approved", "text-success"],
          ["Publish", "Your call", "text-stage-creative-ink"],
        ].map(([label, value, tone]) => (
          <div key={label} className="flex items-center justify-between border-t py-2 text-sm">
            <span>{label}</span>
            <span className={cn("font-medium", tone)}>{value}</span>
          </div>
        ))}
      </div>
      <p className="font-heading text-4xl leading-[1.05] font-extrabold tracking-tight xl:text-5xl">Campaigns that look like your collection.</p>
      <ul className="mt-6 grid gap-2.5">
        {[
          "Plan around the occasions your customers shop for",
          "Generate on-brand visuals and copy from your own products",
          "Nothing goes live or spends without a person approving it",
        ].map((point) => (
          <li key={point} className="flex items-start gap-2.5 text-[0.9375rem] text-white/85">
            <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-sun text-foreground" aria-hidden="true">
              <CheckIcon className="size-3" strokeWidth={3} />
            </span>
            {point}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Business setup: one Clerk organization is one business with its own team and data (D4). */
function BusinessStory() {
  return (
    <div>
      <p className="font-heading text-4xl leading-[1.05] font-extrabold tracking-tight xl:text-5xl">One workspace per business.</p>
      <p className="mt-4 mb-6 text-[0.9375rem] text-white/80">
        Brand, campaigns, ad account and billing stay inside the business they belong to. Invite your team and give each person a
        role.
      </p>
      <dl className="grid gap-2.5">
        {[
          ["Owner", "Manages the team, ad account, billing and approves spend"],
          ["Editor", "Prepares campaigns and approves plans and content"],
          ["Viewer", "Follows campaigns and results"],
        ].map(([role, detail]) => (
          <div key={role} className="grid grid-cols-[5.5rem_1fr] items-baseline gap-3 rounded-2xl bg-white/10 px-4 py-3 ring-1 ring-white/15 backdrop-blur-md">
            <dt className="text-sm font-bold">{role}</dt>
            <dd className="text-sm text-white/80">{detail}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

"use client";

import { FeedPreview } from "@/features/creative/feed-preview";
import Link from "next/link";
import { useState } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { FormField } from "@/components/app/form";
import { IconTile } from "@/components/app/sunny";
import { BackIcon, CheckIcon, ConnectionIcon, PublishIcon, TimingIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { adAccounts, copyVariants, publishSteps, visuals } from "@/features/preview/sample";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";

export type PublishState = "setup" | "submitting" | "review" | "partial" | "rejected" | "live";

/** The preview of a sample ad. This screen has no API yet. */
function SamplePreview() {
  const { primary, ...copy } = copyVariants[0];
  return <FeedPreview business="Zariya Official" src={visuals[0].src} copy={{ ...copy, primary_text: primary, language: "roman_urdu" }} />;
}

function Steps({ state }: { state: PublishState }) {
  const doneCount = state === "submitting" ? 2 : state === "partial" ? 3 : publishSteps.length;
  return (
    <ol className="grid gap-3" aria-label="Submission steps">
      {publishSteps.map((step, i) => {
        const done = i < doneCount;
        const failed = state === "partial" && i === doneCount;
        const running = state === "submitting" && i === doneCount;
        return (
          <li key={step.key} className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className={cn(
                "mt-0.5 grid size-7 shrink-0 place-items-center rounded-full",
                done ? "bg-foreground text-background" : failed ? "bg-danger text-white" : running ? "bg-sun" : "bg-muted",
              )}
            >
              {done ? <CheckIcon className="size-3.5" strokeWidth={2.6} /> : failed ? <WarningIcon className="size-3.5" /> : running ? <span className="size-2 animate-pulse rounded-full bg-foreground" /> : null}
            </span>
            <div className="min-w-0 text-sm">
              <p className="font-bold">
                {step.label}
                <span className="sr-only">{done ? " (done)" : failed ? " (failed)" : running ? " (in progress)" : " (waiting)"}</span>
              </p>
              <p className="text-muted-foreground">
                {failed ? "Meta did not confirm the image upload. Steps already done are kept and are not repeated." : done ? step.detail : running ? "Working…" : "Waiting"}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Publishing setup, approval G3 and submission progress (UI contract 09, 14; FR-086–100). Preview only. */
export function PublishScreen({ campaignId, canPublish, initial }: { campaignId: string; canPublish: boolean; initial: PublishState }) {
  const [state, setState] = useState<PublishState>(initial);
  const [account, setAccount] = useState(adAccounts[0].id);
  const [timing, setTiming] = useState<"now" | "scheduled">("scheduled");
  const [dates, setDates] = useState({ start: "2026-12-14", time: "09:00", end: "2026-12-31" });
  const days = 1 + (Date.parse(dates.end) - Date.parse(dates.start)) / 86400000;
  const invalidDates = timing === "scheduled" && (!dates.time || !Number.isFinite(days) || days < 1);
  const [approved, setApproved] = useState(false);
  const chosen = adAccounts.find((a) => a.id === account) ?? adAccounts[0];
  const expired = chosen.status === "expired";

  function submit() {
    setState("submitting");
    window.setTimeout(() => setState("review"), 2600);
  }

  const banner = {
    submitting: { tone: "info" as const, text: "Submitting to Meta. You can leave this page; progress is saved after every step." },
    review: { tone: "info" as const, text: "Sent to Meta. The ad is in Meta's review, which usually takes up to 24 hours. AdAura checks every 15 minutes." },
    live: { tone: "success" as const, text: "Meta approved the ad. Check the delivery schedule in the calendar." },
    partial: { tone: "error" as const, text: "Submission stopped at step 4 of 5. Nothing was duplicated. Retry continues from the failed step." },
    rejected: { tone: "error" as const, text: "Meta rejected the ad: “Text in image exceeds guidance.” Change the content, approve it again and resubmit." },
  };

  if (state !== "setup") {
    const b = banner[state];
    return (
      <div className="grid items-start gap-[22px] min-[1171px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <Card role="region" aria-labelledby="activity-title">
          <CardHeader className="flex items-start gap-3">
            <IconTile icon={PublishIcon} tone="live" />
            <div className="min-w-0 flex-1">
              <SectionTitle id="activity-title">Submission activity</SectionTitle>
              <p className="text-sm text-muted-foreground">
                To {chosen.name} · {chosen.externalId} · Facebook Feed only
              </p>
            </div>
            <Badge variant={state === "live" ? "success" : state === "partial" || state === "rejected" ? "danger" : "info"}>
              {{ submitting: "Submitting", review: "In platform review", live: "Scheduled", partial: "Needs attention", rejected: "Rejected" }[state]}
            </Badge>
          </CardHeader>
          <CardContent className="grid gap-5">
            <div aria-live="polite">
              <FormMessage tone={b.tone}>{b.text}</FormMessage>
            </div>
            <Steps state={state} />
            {canPublish && state === "partial" && (
              <div className="flex flex-wrap gap-2">
                <Button onClick={submit}>Retry from step 4</Button>
                <Button variant="outline" onClick={() => setState("setup")}>
                  Cancel the submission
                </Button>
              </div>
            )}
            {canPublish && state === "rejected" && (
              <div className="flex flex-wrap gap-2">
                <Button asChild>
                  <Link href={`/campaigns/${campaignId}/studio`}>Change the content</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/performance">See other campaigns</Link>
                </Button>
              </div>
            )}
            {(state === "review" || state === "live") && (
              <dl className="grid gap-2 rounded-2xl bg-muted/60 p-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-bold text-muted-foreground uppercase">Meta campaign</dt>
                  <dd className="font-mono text-xs">120210441902760133</dd>
                </div>
                <div>
                  <dt className="text-xs font-bold text-muted-foreground uppercase">Meta ad</dt>
                  <dd className="font-mono text-xs">120210441903110133</dd>
                </div>
                <div>
                  <dt className="text-xs font-bold text-muted-foreground uppercase">Last checked</dt>
                  <dd>{formatDay("2026-12-11T09:45:00Z")}, 14:45</dd>
                </div>
                <div>
                  <dt className="text-xs font-bold text-muted-foreground uppercase">Approved by</dt>
                  <dd>Saleh (Owner) · G3</dd>
                </div>
              </dl>
            )}
          </CardContent>
        </Card>
        <SamplePreview />
      </div>
    );
  }

  return (
    <>
      <div className="grid items-start gap-[22px] min-[1171px]:grid-cols-[minmax(0,1.85fr)_minmax(18rem,1fr)]">
        <div className="grid min-w-0 gap-6">
          <section className="campaign-panel grid gap-5">
            <h2><span className="campaign-number">01</span>Budget &amp; dates</h2>
            <div className="flex flex-wrap justify-between gap-4 text-sm">
              <span>Daily budget <strong>PKR 4,000</strong></span>
              {timing === "scheduled" && !invalidDates && <span>Planned spend <strong className="text-rusty-spice">PKR {(4000 * days).toLocaleString("en-US")}</strong></span>}
            </div>
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="sr-only">When should the ad start?</legend>
          {(
            [
              { id: "now", title: "Start after Meta approves", text: "Runs as soon as review passes." },
              { id: "scheduled", title: "Schedule a start", text: "Choose the start and end." },
            ] as const
          ).map((o) => (
            <label key={o.id} className={cn("flex cursor-pointer items-start gap-3 rounded-2xl border-[1.5px] p-4", timing === o.id ? "border-white/70 bg-card" : "border-input")}>
              <input type="radio" name="timing" checked={timing === o.id} onChange={() => { setTiming(o.id); setApproved(false); }} className="mt-1 size-4 accent-[var(--color-sun)]" />
              <span>
                <span className="block font-bold">{o.title}</span>
                <span className="text-sm text-muted-foreground">{o.text}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {timing === "scheduled" && (
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              { id: "start", label: "Start date", type: "date", value: "2026-12-14" },
              { id: "time", label: "Start time", type: "time", value: "09:00" },
              { id: "end", label: "End date", type: "date", value: "2026-12-31" },
            ].map((f) => (
              <label key={f.id} className="grid gap-1.5 text-sm font-bold">
                {f.label}
                <Input id={f.id} type={f.type} value={dates[f.id as keyof typeof dates]} onChange={e => { setDates({ ...dates, [f.id]: e.target.value }); setApproved(false); }} className="border-input bg-card text-foreground [color-scheme:light]" />
              </label>
            ))}
          </div>
        )}
            {invalidDates && <p role="alert">Choose a start time and an end date on or after the start date.</p>}
            <p className="text-[13px] text-muted-foreground">Dates and times use {chosen.timezone}. Budget changes require a new plan approval.</p>
          </section>
          <Card role="region" aria-labelledby="account-title">
            <CardHeader className="flex items-start gap-3">
              <IconTile icon={ConnectionIcon} tone="brief" />
              <div className="min-w-0 flex-1">
                <SectionTitle id="account-title">Publishing account</SectionTitle>
                <p className="text-sm text-muted-foreground">The Meta ad account and Facebook Page this campaign is sent to.</p>
              </div>
            </CardHeader>
            <CardContent className="grid gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Ad account" htmlFor="account">
                  <NativeSelect id="account" value={account} onChange={(e) => { setAccount(e.target.value); setApproved(false); }}>
                    {adAccounts.map((a) => (
                      <NativeSelectOption key={a.id} value={a.id}>
                        {a.name} ({a.status === "expired" ? "reconnect needed" : "connected"})
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </FormField>
                <FormField label="Facebook Page" htmlFor="page">
                  <Input id="page" value={chosen.page} readOnly />
                </FormField>
              </div>
              <ul className="grid gap-2 text-sm">
                {[
                  { ok: !expired, text: expired ? "Meta authorization expired" : "Meta authorization is current" },
                  { ok: true, text: `Currency ${chosen.currency} · time zone ${chosen.timezone}` },
                  { ok: true, text: "Placement: Facebook Feed only. No other placement is sent." },
                  { ok: true, text: "Content approval G2 matches visual 1 v2 and Text 1 v1" },
                ].map((check) => (
                  <li key={check.text} className="flex items-center gap-2.5">
                    <span className={cn("grid size-5 place-items-center rounded-full", check.ok ? "bg-stage-live text-stage-live-ink" : "bg-danger-soft text-danger")} aria-hidden="true">
                      {check.ok ? <CheckIcon className="size-3" strokeWidth={2.8} /> : <WarningIcon className="size-3" />}
                    </span>
                    <span className={cn(!check.ok && "font-bold text-danger")}>{check.text}</span>
                  </li>
                ))}
              </ul>
              {expired && (
                <FormMessage tone="error">
                  This account can&apos;t publish until it is reconnected.{" "}
                  <Link href="/accounts" className="font-bold underline">
                    Reconnect in Accounts &amp; team
                  </Link>
                </FormMessage>
              )}
            </CardContent>
          </Card>

          <Card role="region" aria-labelledby="budget-title">
            <CardHeader>
              <SectionTitle id="budget-title">Audience and budget</SectionTitle>
              <p className="text-sm text-muted-foreground">From approved plan version 2. Change them in the plan, which needs a new plan approval.</p>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3 text-sm sm:grid-cols-3">
                {[
                  ["Audience", "Women 22–45 · Lahore, Karachi, Islamabad"],
                  ["Daily budget", "PKR 4,000"],
                  ["Objective", "Traffic to website"],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl bg-muted/60 p-3">
                    <dt className="text-xs font-bold text-muted-foreground uppercase">{k}</dt>
                    <dd className="mt-0.5 font-semibold">{v}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
      <section aria-labelledby="g3-title" className="grid gap-5 rounded-[20px] bg-linear-to-br from-seashell to-card shadow-card p-6 text-foreground">
        <div className="flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-card text-rusty-spice" aria-hidden="true">
            <TimingIcon className="size-5" />
          </span>
          <div>
            <h2 id="g3-title" className="text-xl font-extrabold text-foreground">
              Final approval
            </h2>
            <p className="text-sm text-muted-foreground">Times are in the ad account&apos;s time zone, {chosen.timezone}.</p>
          </div>
        </div>
        {canPublish ? (
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} disabled={expired || invalidDates} className="mt-0.5 size-5 accent-[var(--color-sun)]" />
            <span>
              <strong className="font-bold">I approve this campaign for submission to Meta.</strong>{" "}
              <span className="text-muted-foreground">Meta may charge up to PKR 4,000 a day from the start date. This approval covers this exact content, account and schedule.</span>
            </span>
          </label>
        ) : (
          <p className="text-sm text-muted-foreground">Only an Owner or Editor can approve publishing.</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <Button asChild variant="secondary" className="bg-white text-foreground hover:bg-muted">
            <Link href={`/campaigns/${campaignId}/review`}>
              <BackIcon />
              Back to content review
            </Link>
          </Button>
          {canPublish && (
            <Button variant="default" disabled={!approved || expired || invalidDates} onClick={submit}>
              <PublishIcon />
              Submit approved campaign
            </Button>
          )}
        </div>
      </section>
        </div>
        <aside className="campaign-panel wash grid gap-4 xl:sticky xl:top-6">
          <div className="flex items-center justify-between"><h2>Ad preview</h2><Link className="text-sm font-medium text-rusty-spice" href={`/campaigns/${campaignId}/review`}>Review ad</Link></div>
          <span className="rounded-full bg-white py-2 text-center text-sm font-semibold text-rusty-spice">Facebook Feed</span>
          <SamplePreview />
        </aside>
      </div>
    </>
  );
}

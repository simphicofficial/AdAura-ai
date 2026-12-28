"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { FormMessage, SectionTitle } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { ApproveIcon, BackIcon, CheckIcon, FeedbackIcon, ShieldIcon, VisualsIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { CostTag, ScoreChip } from "@/features/preview/preview-notice";
import { copyVariants, precheck, visuals } from "@/features/preview/sample";
import { cn } from "@/lib/utils";

/**
 * Content review and approval G2 (UI contract 08, FR-066–070). The approval binds the exact visual and
 * text versions shown here. Preview only: decisions update local state.
 */
export function ContentReview({
  campaignId,
  canApprove,
  blocked,
  initialDecision,
}: {
  campaignId: string;
  canApprove: boolean;
  blocked?: boolean;
  initialDecision?: "approved";
}) {
  const visual = visuals[0];
  const copy = copyVariants[0];
  const [reviewed, setReviewed] = useState(false);
  const [suggestion, setSuggestion] = useState<"open" | "accepted" | "kept">("open");
  const [decision, setDecision] = useState<"none" | "approved" | "changes">(initialDecision ?? "none");
  const [asking, setAsking] = useState(false);
  const review = visual.review && visual.review !== "pending" ? visual.review : null;

  const blockers = blocked
    ? ["Visual 1 changed after this review. Wait for the new review to finish.", "Your plan has run out of credits for any change you accept here."]
    : [];

  return (
    <>
      <div className="grid min-w-0 items-start gap-[18px] [overflow-wrap:anywhere] min-[1240px]:grid-cols-[minmax(0,1fr)_minmax(0,1.68fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-[18px]">
          <Card className="[--card-spacing:18px]" role="region" aria-labelledby="copy-title">
            <CardHeader className="flex items-start gap-3">
              <IconTile icon={FeedbackIcon} tone="brief" />
              <div className="min-w-0 flex-1">
                <SectionTitle id="copy-title">Selected copy</SectionTitle>
                <p className="text-sm text-muted-foreground">
                  {copy.label} · version {copy.version} · {copy.language}
                </p>
              </div>
              {copy.review && <ScoreChip score={copy.review.score} />}
            </CardHeader>
            <CardContent>
              <dl className="grid gap-3 text-sm">
                {[
                  ["Headline", copy.headline],
                  ["Primary text", copy.primary],
                  ["Description", copy.description],
                  ["Hashtags", copy.hashtags.join(" ")],
                  ["Call to action", copy.cta],
                ].map(([label, value]) => (
                  <div key={label} className="grid gap-0.5">
                    <dt className="text-xs font-bold text-muted-foreground uppercase">{label}</dt>
                    <dd dir="auto">{value}</dd>
                  </div>
                ))}
              </dl>
              {copy.review && (
                <p className="mt-4 rounded-xl bg-muted/60 p-3 text-sm">
                  {copy.review.reason} <span className="text-muted-foreground">Suggestion: {copy.review.recommendation.text}</span>
                </p>
              )}
            </CardContent>
          </Card>

          <p className="flex items-start gap-3 rounded-2xl bg-stage-creative px-5 py-4 text-sm text-stage-creative-ink">
            <WarningIcon className="mt-0.5 size-5 shrink-0" />
            <span>
              <strong className="font-bold">Before you approve:</strong> Check product accuracy and claims. Scores support your review; they do not
              guarantee quality or platform approval.
            </span>
          </p>

        </div>
        <Card role="region" aria-labelledby="visual-title" className="row-start-1 bg-bright-snow [--card-spacing:16px] min-[1240px]:col-start-2">
          <CardHeader className="flex items-start gap-3">
            <IconTile icon={VisualsIcon} tone="creative" />
            <div className="min-w-0 flex-1">
              <SectionTitle id="visual-title">Selected visual</SectionTitle>
              <p className="text-sm text-muted-foreground">
                Visual {visual.slot} · version {visual.version} · 4:5 for Facebook Feed
              </p>
            </div>
            {review && <ScoreChip score={review.score} />}
          </CardHeader>
          <CardContent className="grid gap-4">
            <figure className="mx-auto w-full max-w-[480px] overflow-hidden rounded-2xl border bg-card">
              <div className="grid gap-2 p-4">
                <span className="text-xs text-muted-foreground">Facebook Feed &middot; Sponsored</span>
                <p dir="auto">{copy.primary}</p>
              </div>
              <div className="relative aspect-[4/5] w-full overflow-hidden bg-muted">
                {visual.src && <Image src={visual.src} alt={`Selected visual ${visual.slot}, version ${visual.version}`} fill sizes="380px" className="object-cover" />}
              </div>
              <figcaption className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <strong dir="auto">{copy.headline}</strong>
                  <p dir="auto" className="text-xs text-muted-foreground">{copy.description}</p>
                </div>
                <span className="rounded-lg border bg-bright-snow px-3 py-2 text-xs font-semibold">{copy.cta}</span>
              </figcaption>
            </figure>
            {review && (
              <>
                <p className="text-sm">
                  <strong className="font-bold">Visual quality {review.score}/10.</strong> {review.reason}
                </p>
                <div className="grid gap-3 rounded-2xl bg-sun-soft p-4">
                  <p className="text-sm">
                    <strong className="font-bold">One improvement:</strong> {review.recommendation.text}
                  </p>
                  <div aria-live="polite" className="text-sm empty:hidden">
                    {suggestion === "accepted" && "Accepted. A new version is being made; you will review it before approving."}
                    {suggestion === "kept" && "Kept the original."}
                  </div>
                  {suggestion === "open" && canApprove && decision === "none" && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" onClick={() => setSuggestion("accepted")}>
                        Accept suggestion
                      </Button>
                      <CostTag credits={review.recommendation.credits} />
                      <Button size="sm" variant="ghost" onClick={() => setSuggestion("kept")}>
                        Keep original
                      </Button>
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <div className="grid min-w-0 gap-[18px]">
          <section aria-labelledby="g2-title" className="grid min-w-0 gap-4 rounded-[20px] bg-linear-to-br from-seashell to-card shadow-card p-6 text-foreground">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-card text-rusty-spice" aria-hidden="true">
                <ApproveIcon className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="g2-title" className="text-xl font-extrabold text-foreground">
                  Approve content
                </h2>
                <p className="text-sm text-muted-foreground">This approves the content selection. Publishing is set up in the next step.</p>
              </div>
            </div>

            <div aria-live="polite" className="empty:hidden">
              {decision === "approved" && (
                <FormMessage tone="success">
                  Content approved: visual {visual.slot} v{visual.version} and {copy.label} v{copy.version}. Next, set up publishing.
                </FormMessage>
              )}
              {decision === "changes" && <FormMessage tone="info">Changes requested. The campaign goes back to the studio with your note.</FormMessage>}
            </div>

            {decision === "none" && canApprove && (
              <>
                {blockers.length > 0 ? (
                  <div role="alert" className="grid gap-2 rounded-xl bg-card p-4 text-sm">
                    <strong className="font-bold">You can&apos;t approve yet:</strong>
                    <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
                      {blockers.map((b) => (
                        <li key={b}>{b}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <label className="flex items-center gap-3 text-sm">
                    <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} className="size-5 accent-[var(--color-sun)]" />
                    I&apos;ve reviewed the visual and copy.
                  </label>
                )}
                {asking && (
                  <form
                    className="grid gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      setDecision("changes");
                      setAsking(false);
                    }}
                  >
                    <label htmlFor="changes-note" className="text-sm font-bold">
                      What should change?
                    </label>
                    <Textarea id="changes-note" required rows={2} maxLength={500} className="border-input bg-card text-foreground" />
                    <div>
                      <Button type="submit" size="sm" variant="default">
                        Send back to the studio
                      </Button>
                    </div>
                  </form>
                )}
              </>
            )}
            {!canApprove && decision === "none" && <p className="text-sm text-muted-foreground">Only an Owner or Editor can approve content.</p>}

            <div className="grid gap-3 border-t border-border pt-4">
              <Button asChild variant="secondary" className="bg-white text-foreground hover:bg-muted">
                <Link href={`/campaigns/${campaignId}/studio`}>
                  <BackIcon />
                  Back to studio
                </Link>
              </Button>
              <div className="grid gap-2">
                {decision === "approved" ? (
                  <Button asChild variant="default">
                    <Link href={`/campaigns/${campaignId}/publish`}>Set up publishing</Link>
                  </Button>
                ) : (
                  canApprove &&
                  decision === "none" && (
                    <>
                      <Button variant="secondary" className="bg-white text-foreground hover:bg-muted" onClick={() => setAsking(!asking)} aria-expanded={asking}>
                        Ask for changes
                      </Button>
                      <Button
                        variant="default"
                        disabled={!reviewed || blockers.length > 0 || suggestion === "accepted"}
                        onClick={() => setDecision("approved")}
                        className={cn(blockers.length > 0 && "hidden")}
                      >
                        <CheckIcon strokeWidth={2.4} />
                        Approve content
                      </Button>
                    </>
                  )
                )}
              </div>
            </div>
          </section>
          <Card className="[--card-spacing:18px]" role="region" aria-labelledby="precheck-title">
            <CardHeader className="flex items-start gap-3">
              <IconTile icon={ShieldIcon} tone="live" />
              <div className="min-w-0 flex-1">
                <SectionTitle id="precheck-title">Pre-check summary</SectionTitle>
                <p className="text-sm text-muted-foreground">Checked against your brand and Facebook Feed formats.</p>
              </div>
              <ScoreChip score={precheck.overall} />
            </CardHeader>
            <CardContent>
              <ul className="grid gap-3">
                {precheck.rows.map((row) => (
                  <li key={row.label} className="grid gap-1 rounded-xl bg-muted/50 p-3.5">
                    <span className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold">
                      {row.label}
                      <Badge variant={row.tone}>{row.status}</Badge>
                    </span>
                    <span className="text-sm text-muted-foreground">{row.text}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

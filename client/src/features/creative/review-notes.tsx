"use client";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { ItemOut, ReviewOut } from "@/features/shared/api-types";
import { decideAdvice, reviewAgain } from "./ad-actions";
import { itemName } from "./ad-words";
import type { ItemQuotes } from "./load-ads";
import { credits, PriceNote } from "./price";
import { StepFailure } from "./step-rail";
import { useCommand } from "./use-command";

const drops: Record<string, string> = { overlay: "added text", crop: "crop" };
/** What a paid new picture leaves behind, said before the member pays. */
export const dropNote = (item: ItemOut) => (item.will_drop.length > 0 ? `The new picture will not keep the ${item.will_drop.map((what) => drops[what] ?? what).join(" or the ")}. You can add it again for free.` : null);

/** AdAura's review of one picture or text (FR-073 to FR-076): what works, and the one thing to improve. */
export function ReviewNotes({ campaignId, item, review, quotes, canEdit }: { campaignId: string; item: ItemOut; review: ReviewOut | null; quotes: ItemQuotes; canEdit: boolean }) {
  const { run, running, error } = useCommand();
  const busy = item.operation?.status === "running" || running !== null;
  const advice = review?.recommendation;
  const quote = advice ? (quotes[advice.operation as keyof ItemQuotes] ?? null) : null;

  if (item.status !== "ready" || !item.version) return null;
  if (!review || review.status === "pending" || review.status === "skipped")
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner className="size-3.5" aria-hidden="true" />
        AdAura is reviewing {itemName(item).toLowerCase()}.
      </p>
    );
  if (review.status === "review_failed")
    return (
      <div className="grid justify-items-start gap-3 text-sm">
        <p className="text-muted-foreground">
          {review.failure_message ?? "The review did not finish."} {review.retry_at && "AdAura tries again by itself."}
        </p>
        {error && <StepFailure error={error} />}
        {canEdit && (
          <Button variant="outline" size="sm" disabled={busy} loading={running === "again"} loadingText="Starting…" onClick={() => run("again", { version: review.version_id }, (key) => reviewAgain(key, campaignId, review.version_id))}>
            Review again
          </Button>
        )}
      </div>
    );

  const decide = (decision: "accepted" | "rejected") =>
    run(decision, { review: review.id }, (key) => decideAdvice(key, campaignId, review.id, decision, decision === "accepted" ? (quote?.rate_version ?? null) : null));
  const dropped = advice?.kind === "rewrite" ? null : dropNote(item);
  return (
    <div className="grid content-start gap-4 text-sm">
      <p className="text-muted-foreground">
        AdAura&apos;s score: <strong className="font-semibold text-foreground">{review.score} out of 10</strong>
      </p>
      {review.explanation && (
        <div className="grid gap-1">
          <h3 className="font-semibold">What works</h3>
          <p className="text-muted-foreground">{review.explanation}</p>
        </div>
      )}
      {advice && (
        <div className="grid justify-items-start gap-2">
          <h3 className="font-semibold">One thing to improve</h3>
          <p className="text-muted-foreground">{advice.text}</p>
          {error && <StepFailure error={error} />}
          {advice.decision ? (
            <p className="text-[13px] text-muted-foreground">{advice.decision === "accepted" ? "You applied this." : "You kept it as it is."}</p>
          ) : (
            canEdit && (
              <>
                {dropped && <p className="text-[13px] text-muted-foreground">{dropped}</p>}
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" disabled={busy || !quote?.affordable} loading={running === "accepted"} loadingText="Starting…" onClick={() => decide("accepted")}>
                    {quote ? `Apply for ${credits(quote.credits)}` : "Apply"}
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busy} loading={running === "rejected"} loadingText="Saving…" onClick={() => decide("rejected")}>
                    Keep it as it is
                  </Button>
                </div>
                {!quote?.affordable && (
                  <p className="text-[13px] text-muted-foreground">
                    <PriceNote quote={quote} />
                  </p>
                )}
              </>
            )
          )}
        </div>
      )}
    </div>
  );
}

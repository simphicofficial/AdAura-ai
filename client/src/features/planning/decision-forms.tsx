"use client";

import { Send } from "lucide-react";
import { CheckIcon, FeedbackIcon } from "@/components/icons";
import Link from "next/link";
import { useActionState } from "react";
import { FormMessage } from "@/components/app/page";
import { FormField } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { decidePlan } from "./actions";

type Props = {
  campaignId: string;
  version: number;
  fingerprint: string;
  approveKey: string;
  rejectKey: string;
};

/** G1: approve or ask for changes to the exact version and fingerprint on screen. Sits on the charcoal decision bar. */
export function DecisionForms({ campaignId, version, fingerprint, approveKey, rejectKey }: Props) {
  const [approveState, approveAction, approving] = useActionState(decidePlan, { status: "idle" });
  const [rejectState, rejectAction, rejecting] = useActionState(decidePlan, { status: "idle" });
  const failure = approveState.status === "error" ? approveState : rejectState.status === "error" ? rejectState : null;
  const hidden = (
    <>
      <input type="hidden" name="campaign_id" value={campaignId} />
      <input type="hidden" name="target_version" value={version} />
      <input type="hidden" name="fingerprint" value={fingerprint} />
    </>
  );

  return (
    <div className="grid w-full justify-items-end gap-3 sm:w-auto">
      <div aria-live="polite" className="empty:hidden">
        {failure && (
          <FormMessage tone="error" role="alert">
            {failure.message}{" "}
            {(failure.code === "stale_version" || failure.code === "not_reviewable") && (
              <Link href={`/campaigns/${campaignId}/plan`}>Load the latest plan</Link>
            )}
          </FormMessage>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button asChild variant="secondary" className="bg-white/10 text-white hover:bg-white/15">
          <Link href={`/campaigns/${campaignId}`}>Back to editing</Link>
        </Button>
        <form action={approveAction}>
          {hidden}
          <input type="hidden" name="idempotency_key" value={approveState.nextKey ?? approveKey} />
          <input type="hidden" name="decision" value="approved" />
          <Button type="submit" variant="inverse" disabled={rejecting} loading={approving} loadingText="Approving…">
            <CheckIcon strokeWidth={2.2} />
            Approve plan
          </Button>
        </form>
      </div>
      <details className="group w-full sm:w-[28rem]">
        <summary className="flex cursor-pointer list-none items-center justify-end gap-1.5 text-sm font-bold text-panel-muted hover:text-white [&::-webkit-details-marker]:hidden">
          <FeedbackIcon className="size-4" />
          Ask for changes
        </summary>
        <form action={rejectAction} className="mt-3 grid gap-3 rounded-2xl bg-card p-4 text-foreground">
          {hidden}
          <input type="hidden" name="idempotency_key" value={rejectState.nextKey ?? rejectKey} />
          <input type="hidden" name="decision" value="rejected" />
          <FormField
            label="What should change?"
            htmlFor="feedback"
            hint="AdAura drafts a new version with your notes. The current version stays in the history."
          >
            <Textarea id="feedback" name="feedback" rows={3} maxLength={1000} defaultValue={rejectState.values?.feedback ?? ""} />
          </FormField>
          <div>
            <Button type="submit" variant="outline" disabled={approving} loading={rejecting} loadingText="Sending…">
              <Send />
              Ask for a new draft
            </Button>
          </div>
        </form>
      </details>
    </div>
  );
}

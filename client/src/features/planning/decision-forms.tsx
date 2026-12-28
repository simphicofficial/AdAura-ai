"use client";

import Link from "next/link";
import { useActionState, useRef } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialog";
import { FormField } from "@/components/app/form";
import { FormMessage } from "@/components/app/page";
import { CheckIcon, EditIcon, SparkleIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import type { PlanOut } from "@/features/shared/api-types";
import type { ActionState } from "@/server/actions";
import { decidePlan } from "./actions";
import { ProposalForm } from "./proposal-form";

type Props = {
  campaignId: string;
  plan: PlanOut;
  approveKey: string;
  rejectKey: string;
};

function Refusal({ state, campaignId }: { state: ActionState; campaignId: string }) {
  return (
    <div aria-live="polite" className="empty:hidden">
      {state.status === "error" && (
        <FormMessage tone="error" role="alert">
          {state.message}{" "}
          {(state.code === "stale_version" || state.code === "not_reviewable") && (
            <Link href={`/campaigns/${campaignId}/plan`}>Load the latest plan</Link>
          )}
        </FormMessage>
      )}
    </div>
  );
}

/** G1: approve the exact version and fingerprint on screen, edit it, or ask for another draft. */
export function DecisionForms({ campaignId, plan, approveKey, rejectKey }: Props) {
  const [approveState, approveAction, approving] = useActionState(decidePlan, { status: "idle" });
  const [rejectState, rejectAction, rejecting] = useActionState(decidePlan, { status: "idle" });
  const approveForm = useRef<HTMLFormElement>(null);
  const busy = approving || rejecting;
  const hidden = (
    <>
      <input type="hidden" name="campaign_id" value={campaignId} />
      <input type="hidden" name="target_version" value={plan.version} />
      <input type="hidden" name="fingerprint" value={plan.fingerprint} />
    </>
  );

  return (
    <div className="grid min-w-0 gap-2.5 [&>button]:w-full [&>button]:rounded-pill">
      <Refusal state={approveState} campaignId={campaignId} />
      <form ref={approveForm} action={approveAction} hidden>
        {hidden}
        <input type="hidden" name="idempotency_key" value={approveState.nextKey ?? approveKey} />
        <input type="hidden" name="decision" value="approved" />
      </form>
      <ConfirmDialog
        trigger={
          <Button disabled={rejecting} loading={approving} loadingText="Approving…">
            <CheckIcon strokeWidth={2.2} />
            Approve plan
          </Button>
        }
        title="Approve this plan?"
        description="You’ll add product photos next. Approving does not publish anything or spend your ad budget."
        confirmLabel="Approve plan"
        onConfirm={() => approveForm.current?.requestSubmit()}
      />

      <Dialog>
        <DialogTrigger asChild>
          <Button variant="outline" disabled={busy}>
            <EditIcon />
            Edit plan
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-[680px]">
          <DialogHeader>
            <DialogTitle>Edit plan</DialogTitle>
            <DialogDescription>Saving makes a new version. Version {plan.version} stays in the list.</DialogDescription>
          </DialogHeader>
          <ProposalForm
            campaignId={campaignId}
            plan={plan}
            submitLabel="Save plan"
            secondary={
              <DialogClose asChild>
                <Button type="button" variant="outline">Cancel</Button>
              </DialogClose>
            }
          />
        </DialogContent>
      </Dialog>

      <Dialog>
        <DialogTrigger asChild>
          <Button variant="ghost" disabled={approving} loading={rejecting} loadingText="Sending…">
            Ask for a new draft
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ask for a new draft</DialogTitle>
            <DialogDescription>AdAura drafts the plan again with your notes for 1 credit. Version {plan.version} stays in the list.</DialogDescription>
          </DialogHeader>
          <Refusal state={rejectState} campaignId={campaignId} />
          <form action={rejectAction} className="grid gap-4">
            {hidden}
            <input type="hidden" name="idempotency_key" value={rejectState.nextKey ?? rejectKey} />
            <input type="hidden" name="decision" value="rejected" />
            <FormField label="What should change?" htmlFor="feedback">
              <Textarea id="feedback" name="feedback" rows={4} maxLength={1000} defaultValue={rejectState.values?.feedback ?? ""} />
            </FormField>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">Cancel</Button>
              </DialogClose>
              <Button type="submit" loading={rejecting} loadingText="Sending…">
                <SparkleIcon />
                Draft again · 1 credit
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

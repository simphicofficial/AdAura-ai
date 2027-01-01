"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { AskDialog } from "@/components/app/ask-dialog";
import { openFresh } from "@/components/app/fresh-link";
import { toast } from "@/components/app/toast";
import { formatDay } from "@/features/shared/format";
import { useCampaignLocal } from "./campaign-local";
import { deleteCampaign, readDeletion, type DeletionRead } from "./manage-actions";

const blockedWords = {
  campaign_live: "This campaign is live. End it first, and then you can delete it.",
  work_in_progress: "AdAura is still working on this campaign. Try again when it is done.",
};
const offline = { problem: "AdAura could not be reached. Check your connection and try again." };

/** Deletes a campaign for the whole team, after saying what that does to the plan's limit (D66). */
export function DeleteDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const router = useRouter();
  const { change } = useCampaignLocal(id);
  const [read, setRead] = useState<DeletionRead>();
  const [problem, setProblem] = useState<string>();
  const [pending, start] = useTransition();

  useEffect(() => {
    let open = true;
    readDeletion(id).catch(() => offline).then((answer) => open && setRead(answer));
    return () => {
      open = false;
    };
  }, [id]);

  const known = read && "revision" in read ? read : undefined;
  const refusal = read && "problem" in read ? read.problem : known?.blocked_by && blockedWords[known.blocked_by];
  if (refusal) return <AskDialog title="This campaign cannot be deleted now" description={refusal} submit="OK" onSubmit={onClose} onClose={onClose} />;

  function remove() {
    if (!known) return;
    setProblem(undefined);
    start(async () => {
      const result = await deleteCampaign(id, known.revision).catch(() => offline);
      if ("problem" in result) return setProblem(result.problem);
      change(null);
      onClose();
      toast("Campaign deleted.", "success");
      openFresh(router, "/campaigns");
    });
  }

  return (
    <AskDialog
      title="Delete this campaign?"
      description={
        <>
          “{name}” and its draft versions will be removed for your whole team. You cannot undo this.
          <span className="mt-2 block" aria-live="polite">
            {!known
              ? "Checking your plan…"
              : known.counts_until
                ? `It used AI credits, so it still counts toward your plan’s campaign limit until ${formatDay(known.counts_until)}. Used credits are not returned.`
                : "It will no longer count toward your plan’s campaign limit."}
          </span>
        </>
      }
      submit="Delete campaign"
      destructive
      ready={known !== undefined}
      pending={pending}
      pendingText="Deleting…"
      error={problem}
      onSubmit={remove}
      onClose={onClose}
    />
  );
}

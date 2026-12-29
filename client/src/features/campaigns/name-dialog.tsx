"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { AskDialog } from "@/components/app/ask-dialog";
import { toast } from "@/components/app/toast";
import { duplicateCampaign, renameCampaign } from "./manage-actions";

type Props = { id: string; name: string; onClose: () => void };

/** Asks for a name, then renames the campaign or copies its brief into a new draft. */
export function NameDialog({ id, name, copy = false, onClose }: Props & { copy?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string>();
  // One key for this dialog, so that a repeat after a lost answer cannot make two copies.
  const key = useRef("");
  function send(next: string) {
    if (!next.trim()) return setProblem("Enter a campaign name.");
    setProblem(undefined);
    key.current ||= crypto.randomUUID();
    start(async () => {
      const result = await (copy ? duplicateCampaign(id, next, key.current) : renameCampaign(id, next)).catch(() => ({ problem: "AdAura could not be reached. Check your connection and try again." }));
      if ("problem" in result) return setProblem(result.problem);
      onClose();
      if (copy) router.push(`/campaigns/${result.id}`);
      else {
        toast("Campaign renamed.", "success");
        router.refresh();
      }
    });
  }
  return (
    <AskDialog
      title={copy ? "Duplicate campaign" : "Rename campaign"}
      description={copy ? "Copy the brief into a new draft. The new draft starts without approvals or scheduled posts." : undefined}
      fields={[{ name: "name", label: "Campaign name", value: copy ? `${name} copy` : name, maxLength: 120 }]}
      submit={copy ? "Create draft" : "Save"}
      pending={pending}
      pendingText={copy ? "Copying…" : "Saving…"}
      error={problem}
      onSubmit={(values) => send(values.name)}
      onClose={onClose}
    />
  );
}

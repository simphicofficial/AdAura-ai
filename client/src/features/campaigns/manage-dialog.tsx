"use client";

import Link from "next/link";
import { useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { Campaign } from "./campaign-list";
import { useCampaignLocal } from "./campaign-local";
import { DeliveryDialog } from "./delivery-dialog";
import { NameDialog } from "./name-dialog";
import type { CampaignState } from "./stages";

type Props = { campaign: Campaign; state: CampaignState; next: { label: string; href: string }; canEdit: boolean; onShowDetails: () => void; onClose: () => void };

/** The prototype's Manage dialog: every action of one campaign, one per line. */
export function ManageDialog({ campaign, state, next, canEdit, onShowDetails, onClose }: Props) {
  const [ask, setAsk] = useState<"rename" | "copy" | "Paused" | "Scheduled" | "Ended" | null>(null);
  const { local } = useCampaignLocal(campaign.id);
  const { id, name } = campaign;
  // Only a schedule made in this browser can be paused here: the API cannot pause or end a campaign yet.
  const planned = local.schedule && local.schedule.status !== "Draft" ? local.schedule : null;
  const draft = state === "draft" || state === "approval";
  const delivered = !draft && state !== "problem";

  if (ask === "rename" || ask === "copy") return <NameDialog id={id} name={name} copy={ask === "copy"} onClose={onClose} />;
  if (ask) return <DeliveryDialog id={id} name={name} to={ask} onClose={onClose} />;
  const button = (label: string, run: () => void) => (
    <button type="button" className="cm-option" onClick={run}>
      {label}
    </button>
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="cm-dialog sm:max-w-[460px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.querySelector<HTMLElement>(`[data-campaign-menu="${CSS.escape(id)}"]`)?.focus();
        }}
      >
        <div>
          <div className="cm-title flex justify-between gap-4">
            <DialogTitle>{name}</DialogTitle>
            <DialogClose className="cm-link">Close</DialogClose>
          </div>
          <DialogDescription className="mt-1.5">{campaign.product_name}</DialogDescription>
        </div>
        <div className="cm-options">
          <Link className="cm-option" href={next.href}>
            {next.label} →
          </Link>
          {draft && next.label !== "Edit brief" && (
            <Link className="cm-option" href={`/campaigns/${id}`}>
              Edit brief
            </Link>
          )}
          {canEdit && draft && button("Rename", () => setAsk("rename"))}
          {canEdit && button("Duplicate", () => setAsk("copy"))}
          {delivered && (
            <Link className="cm-option" href="/performance">
              View performance
            </Link>
          )}
          {canEdit && planned && planned.status !== "Ended" && (
            <>
              {planned.status === "Paused" ? button("Resume campaign", () => setAsk("Scheduled")) : button("Pause campaign", () => setAsk("Paused"))}
              {button("End campaign", () => setAsk("Ended"))}
            </>
          )}
          {button("Show details", () => {
            onClose();
            onShowDetails();
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { Check, Ellipsis } from "lucide-react";
import { useState } from "react";
import { AskDialog } from "@/components/app/ask-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { CampaignDetail } from "@/features/shared/api-types";
import { cn } from "@/lib/utils";
import { DeleteDialog } from "./delete-dialog";
import { NameDialog } from "./name-dialog";

const actions = ["Rename", "Duplicate", "Delete", "See every step"] as const;

/** The round "more" button of a campaign: what the member can do with it, and every step with what it needs (FR-031). */
export function CampaignOptions({ campaign }: { campaign: CampaignDetail }) {
  const [open, setOpen] = useState<"menu" | (typeof actions)[number] | null>(null);
  const close = () => setOpen(null);
  const shared = { id: campaign.id, name: campaign.name, onClose: close };
  // An ended campaign can no longer be edited, but it can still be deleted.
  const offered = actions.filter((action) => action === "See every step" || (action === "Delete" ? campaign.can_delete : campaign.can_edit));
  return (
    <>
      <button type="button" className="more-actions" aria-label="More actions" aria-haspopup="dialog" onClick={() => setOpen("menu")}>
        <Ellipsis aria-hidden="true" className="size-[17px] [stroke-width:2]" />
      </button>
      {open === "menu" && (
        <AskDialog title="Campaign options" description={campaign.name} fields={[{ name: "option", label: "Action", options: offered }]} submit="Continue" onSubmit={({ option }) => setOpen(option as (typeof actions)[number])} onClose={close} />
      )}
      {open === "Rename" && <NameDialog {...shared} />}
      {open === "Duplicate" && <NameDialog {...shared} copy />}
      {open === "Delete" && <DeleteDialog {...shared} />}
      {open === "See every step" && <Guide guide={campaign.guide} onClose={close} />}
    </>
  );
}

function Guide({ guide, onClose }: { guide: CampaignDetail["guide"]; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent showCloseButton={false} className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Campaign steps</DialogTitle>
          <DialogDescription>{guide.next_action}</DialogDescription>
        </DialogHeader>
        <ol aria-label="Campaign steps" className="grid gap-4">
          {guide.stages.map((stage, index) => (
            <li key={stage.key} aria-current={stage.state === "current" ? "step" : undefined} className="flex gap-3">
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold",
                  stage.state === "current" ? "bg-crimson-carrot text-white" : "bg-card text-rusty-spice shadow-[inset_0_0_0_1px_var(--accent-line)]",
                )}
              >
                {stage.state === "done" ? <Check className="size-3.5" strokeWidth={2.4} /> : index + 1}
              </span>
              <span className="min-w-0">
                <span className="font-semibold">{stage.title}</span>
                {stage.state === "done" && <span className="sr-only"> (done)</span>}
                <span className="mt-0.5 block text-[13px] text-muted-foreground">{stage.explanation}</span>
              </span>
            </li>
          ))}
        </ol>
        <DialogFooter>
          <DialogClose asChild>
            <Button>Close</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

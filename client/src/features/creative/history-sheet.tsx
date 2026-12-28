"use client";

import Image from "next/image";
import { type ReactNode, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import type { ItemOut } from "@/features/shared/api-types";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";
import { type HistoryVersion, readHistory, restoreVersion } from "./ad-actions";
import { itemName, script } from "./ad-words";
import { StepFailure } from "./step-rail";
import { useCommand } from "./use-command";

/** Every version of one picture or text, newest first (FR-065, FR-094). Restoring makes a new version; nothing is overwritten. */
export function HistorySheet({ campaignId, setId, item, canEdit, approvalNote, trigger }: { campaignId: string; setId: string; item: ItemOut; canEdit: boolean; approvalNote: string | null; trigger: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<HistoryVersion[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [reading, startReading] = useTransition();
  const { run, running, error, clear } = useCommand();
  const at = { campaignId, setId, itemId: item.id };

  function show(next: boolean) {
    setOpen(next);
    if (!next) return;
    clear();
    setVersions(null);
    setFailed(false);
    startReading(async () => {
      const found = await readHistory(at).catch(() => null);
      setVersions(found);
      setFailed(!found);
    });
  }

  return (
    <Sheet open={open} onOpenChange={show}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-md">
        <SheetHeader className="border-b">
          <SheetTitle className="text-lg font-semibold">History of {itemName(item)}</SheetTitle>
          <SheetDescription>Restoring an earlier version makes a new one, so nothing is lost. It is free. {approvalNote}</SheetDescription>
        </SheetHeader>
        <div className="grid content-start gap-3 overflow-y-auto p-4" aria-busy={reading}>
          {error && <StepFailure error={error} />}
          {reading && (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner className="size-4" aria-hidden="true" />
              Reading the history
            </p>
          )}
          {failed && <StepFailure error={{ text: "The history cannot be read right now. Close this and try again." }} />}
          <ol className="grid gap-3">
            {versions?.map((version) => (
              <li key={version.id} className="flex gap-4 rounded-2xl border p-3">
                {!version.copy && <span className={cn("relative w-[72px] shrink-0 self-start overflow-hidden rounded-lg bg-bright-snow", version.square ? "aspect-square" : "aspect-[4/5]")}>{version.src && <Image src={version.src} alt="" fill unoptimized className="object-cover" />}</span>}
                <div className="grid min-w-0 flex-1 content-start justify-items-start gap-1 text-sm">
                  <span className="flex w-full items-center justify-between gap-2">
                    <strong className="font-semibold">Version {version.number}</strong>
                    {version.shown && <Badge variant="success">In use</Badge>}
                  </span>
                  <span className="text-muted-foreground">
                    {version.what}, {formatDay(version.at)}
                  </span>
                  {version.copy && (
                    <span className="mt-1 grid w-full gap-0.5" {...script(version.copy.language)}>
                      <strong className="font-semibold">{version.copy.headline}</strong>
                      <span>{version.copy.primary_text}</span>
                    </span>
                  )}
                  {canEdit && !version.shown && item.version && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="mt-1"
                      disabled={running !== null}
                      loading={running === version.id}
                      loadingText="Restoring…"
                      onClick={() => run(version.id, { version: version.id, over: item.version!.number }, (key) => restoreVersion(key, { ...at, version: item.version!.number }, version.id), () => setOpen(false))}
                    >
                      Restore version {version.number}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </SheetContent>
    </Sheet>
  );
}

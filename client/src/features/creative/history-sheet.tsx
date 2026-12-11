"use client";

import { HistoryIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { HistoryEntry } from "@/features/preview/sample";
import { formatDay } from "@/features/shared/format";

/** Every version of one generated item, newest first (FR-065, FR-094). Restoring makes a new current version. */
export function HistorySheet({
  item,
  entries,
  onRestore,
  canEdit,
  triggerClassName,
}: {
  item: string;
  entries: HistoryEntry[];
  onRestore?: (version: number) => void;
  canEdit: boolean;
  triggerClassName?: string;
}) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="ghost" size="sm" className={triggerClassName}>
          <HistoryIcon />
          History
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-md">
        <SheetHeader className="border-b">
          <SheetTitle className="text-lg font-extrabold">History of {item}</SheetTitle>
          <SheetDescription>Nothing is overwritten. Restoring an earlier version makes a new current version.</SheetDescription>
        </SheetHeader>
        <ol className="grid gap-3 overflow-y-auto p-4">
          {entries.map((entry) => (
            <li key={entry.version} className="grid gap-1.5 rounded-2xl bg-muted/60 p-4">
              <div className="flex items-center justify-between gap-2">
                <strong className="font-bold">Version {entry.version}</strong>
                {entry.current ? <Badge variant="success">Current</Badge> : null}
              </div>
              <p className="text-sm">{entry.what}</p>
              <p className="text-xs text-muted-foreground">
                {entry.who} · {formatDay(entry.when)}
              </p>
              {canEdit && !entry.current && onRestore && (
                <div>
                  <Button size="sm" variant="outline" onClick={() => onRestore(entry.version)}>
                    Restore this version
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ol>
      </SheetContent>
    </Sheet>
  );
}

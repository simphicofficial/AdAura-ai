"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Switch } from "@/components/ui/switch";
import { saveOccasionEmails } from "./actions";

export function OccasionEmailSwitch({ on, disabled }: { on: boolean; disabled: boolean }) {
  // The switch moves at once and goes back by itself when the choice was not saved.
  const [shown, show] = useOptimistic(on);
  const [saving, startSaving] = useTransition();
  const [message, setMessage] = useState("");

  const choose = (next: boolean) =>
    startSaving(async () => {
      show(next);
      setMessage("");
      const result = await saveOccasionEmails(next);
      setMessage(result.status === "saved" ? "Saved." : (result.message ?? "Your choice could not be saved."));
    });

  return (
    <>
      <label htmlFor="email-occasions" className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/60 p-3.5 has-data-disabled:cursor-not-allowed">
        <span className="grid flex-1 gap-0.5">
          <span className="text-sm font-bold">Occasions coming up</span>
          <span id="email-occasions-hint" className="text-xs text-muted-foreground">
            When it is time to start a campaign. About once a month, never more than once a week.
          </span>
        </span>
        <Switch id="email-occasions" aria-describedby="email-occasions-hint" checked={shown} disabled={disabled || saving} onCheckedChange={choose} />
      </label>
      <p role="status" className="text-xs font-semibold empty:hidden">
        {message}
      </p>
    </>
  );
}

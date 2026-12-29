"use client";

import { useOptimistic, useState, useTransition } from "react";
import { saveOccasionEmails } from "./actions";

export function OccasionEmailSwitch({ on, disabled, note }: { on: boolean; disabled: boolean; note: string }) {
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
      <label className="bs-pref">
        <span className="bs-copy">
          <strong>Occasions coming up</strong>
          <span className="text-[13px] text-muted-foreground">When it is time to start a campaign. About once a month, never more than once a week.</span>
        </span>
        <input type="checkbox" role="switch" aria-label="Occasions coming up" checked={shown} disabled={disabled || saving} onChange={(event) => choose(event.target.checked)} />
      </label>
      <p>{note}</p>
      <p role="status" className="font-semibold empty:hidden">
        {message}
      </p>
    </>
  );
}

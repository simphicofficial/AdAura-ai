import type { ReactNode } from "react";
import { FormMessage } from "@/components/app/page";
import type { ItemOut } from "@/features/shared/api-types";
import { ctaLabels, script } from "./ad-words";

/** One text of the ad: what Facebook Feed shows of it, and AdAura's review. */
export function AdText({ item, notes }: { item: ItemOut; notes: ReactNode }) {
  const copy = item.version?.copy_text;
  if (!copy)
    return item.status === "pending" ? <p className="text-sm text-muted-foreground">The text is being written.</p> : <FormMessage tone="error">{item.failure_message ?? "This text was not made."}</FormMessage>;
  return (
    <div className="grid gap-5 md:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div className="grid min-w-0 content-start gap-4">
        <div className="grid gap-2 rounded-2xl border p-4" {...script(copy.language)}>
          <p className="text-[17px] font-semibold">{copy.headline}</p>
          <p className="text-sm whitespace-pre-line">{copy.primary_text}</p>
          <p className="text-sm text-muted-foreground">{copy.description}</p>
          {copy.hashtags.length > 0 && <p className="text-sm text-rusty-spice">{copy.hashtags.join(" ")}</p>}
          <p className="text-[13px] text-muted-foreground" dir="ltr" lang="en">
            Button: {ctaLabels[copy.cta] ?? copy.cta}
          </p>
        </div>
      </div>
      {notes}
    </div>
  );
}

import type { ReactNode } from "react";
import { FormMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { BillingHint } from "@/features/campaigns/billing-hint";

/** A refused action, as the panel and the forms show it. `stale` offers the newer version. */
export type StepError = { text: string; stale?: boolean; code?: string };

/**
 * The panel beside a photo or ad step: what comes next, its one main button and what stands in the
 * way. `children` are the smaller cards under it.
 */
export function StepRail({
  title,
  text,
  action,
  note,
  error,
  children,
}: {
  title: ReactNode;
  text?: ReactNode;
  action?: ReactNode;
  note?: ReactNode;
  error?: StepError | null;
  children?: ReactNode;
}) {
  return (
    <aside aria-label="Next step" className="grid min-w-0 gap-4 min-[1171px]:sticky min-[1171px]:top-6">
      <section className="campaign-panel wash grid gap-3">
        <h2>{title}</h2>
        {text && <p className="text-sm text-muted-foreground">{text}</p>}
        <div aria-live="polite" className="empty:hidden">
          {error && <StepFailure error={error} />}
        </div>
        {action}
        {note && <p className="text-[13px] text-muted-foreground">{note}</p>}
      </section>
      {children}
    </aside>
  );
}

export function StepFailure({ error }: { error: StepError }) {
  return (
    <FormMessage tone="error" role="alert">
      <p>{error.text}</p>
      <BillingHint code={error.code} />
      {error.stale && (
        <Button type="button" size="sm" variant="outline" onClick={() => window.location.reload()}>
          Load the latest
        </Button>
      )}
    </FormMessage>
  );
}

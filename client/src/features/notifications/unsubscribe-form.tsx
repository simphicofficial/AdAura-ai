"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormMessage, PageTitle } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { stopEmails } from "./actions";

const lead = "mt-3 text-muted-foreground";

export function UnsubscribeForm({ token }: { token: string }) {
  const [result, action, pending] = useActionState(stopEmails, null);

  if (result?.status === "done") {
    return (
      <div role="status">
        <PageTitle>Occasion emails are off</PageTitle>
        <p className={lead}>
          You will not get any more of these emails for <strong className="text-foreground">{result.businessName}</strong>. Upcoming occasions still appear
          inside AdAura.
        </p>
        <Button asChild variant="outline" className="mt-6">
          <Link href="/organization#emails">Change this in AdAura</Link>
        </Button>
      </div>
    );
  }
  if (!token || result?.status === "invalid") {
    return (
      <div role="status">
        <PageTitle>This link does not work</PageTitle>
        <p className={lead}>It may be incomplete. Sign in to AdAura and turn occasion emails off in Business settings.</p>
        <Button asChild className="mt-6">
          <Link href="/organization#emails">Open Business settings</Link>
        </Button>
      </div>
    );
  }
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <PageTitle>Stop occasion emails?</PageTitle>
      <p className={lead}>AdAura will no longer email you when a season or occasion is coming up. Upcoming occasions still appear inside AdAura.</p>
      {result?.status === "unavailable" && (
        <FormMessage tone="error" className="mt-6">
          We could not save this, so the emails are still on. Try again in a minute.
        </FormMessage>
      )}
      <Button type="submit" className="mt-6" disabled={pending}>
        {pending && <Spinner />}
        {pending ? "Stopping…" : "Stop these emails"}
      </Button>
      <p aria-live="polite" className="mt-3 min-h-5 text-sm text-muted-foreground">
        {pending && "This can take up to a minute."}
      </p>
    </form>
  );
}

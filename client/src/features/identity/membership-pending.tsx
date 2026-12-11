import { Loader2, Settings2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { WarningIcon } from "@/components/icons";

function Notice({
  id,
  icon,
  title,
  role,
  children,
  action,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  role: "status" | "alert";
  children: ReactNode;
  action?: string;
}) {
  return (
    <Card className="max-w-xl" role={role} aria-labelledby={id}>
      <CardContent className="flex gap-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground" aria-hidden="true">
          {icon}
        </span>
        <div className="min-w-0 space-y-2">
          <h2 id={id} className="text-base font-semibold">
            {title}
          </h2>
          <div className="text-sm text-muted-foreground">{children}</div>
          {action && (
            <form action="/desk" method="get" className="pt-2">
              <Button type="submit">{action}</Button>
            </form>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** Shown for 409 membership_pending: Clerk knows the member but AdAura has not mirrored them yet. */
export function MembershipPending() {
  return (
    <Notice id="pending-title" role="status" title="Finishing setup for this business" icon={<Loader2 className="size-5 animate-spin" />} action="Retry">
      <p>Your access is still being prepared. This usually takes a few seconds.</p>
    </Notice>
  );
}

/** Shown in place of Clerk's forms when the client has no Clerk keys. */
export function SignInUnavailable() {
  return (
    <Notice id="signin-off-title" role="status" title="Sign-in is not configured" icon={<Settings2 className="size-5" />}>
      <p>
        Set <code className="rounded bg-muted px-1 py-0.5 text-xs">NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY</code> and{" "}
        <code className="rounded bg-muted px-1 py-0.5 text-xs">CLERK_SECRET_KEY</code> in{" "}
        <code className="rounded bg-muted px-1 py-0.5 text-xs">client/.env.local</code>, then restart the app.
      </p>
    </Notice>
  );
}

const problems: Record<string, { title: string; detail: string }> = {
  role_unmapped: {
    title: "Your role has no AdAura access",
    detail: "Ask an Owner of this business to give you the Owner, Editor or Viewer role.",
  },
  membership_inactive: {
    title: "You are no longer a member of this business",
    detail: "Switch to another business, or ask an Owner to invite you again.",
  },
  session_rejected: {
    title: "The campaign API did not accept your session",
    detail: "Sign out and sign in again. If this keeps happening, the API may not trust this site's address.",
  },
  identity_unavailable: {
    title: "Sign-in is not configured for the API",
    detail: "Set the Clerk keys and database URL for the FastAPI service, then try again.",
  },
  api_unavailable: {
    title: "The campaign API is unavailable",
    detail: "Start the FastAPI service, then try again.",
  },
};

export function WorkspaceProblem({ code }: { code: string }) {
  const problem = problems[code] ?? {
    title: "Something went wrong",
    detail: "The workspace could not be loaded. Try again in a moment.",
  };
  return (
    <Notice id="problem-title" role="alert" title={problem.title} icon={<WarningIcon className="size-5 text-warning" />} action="Try again">
      <p>{problem.detail}</p>
    </Notice>
  );
}

/** Shown for 409 membership_pending: Clerk knows the member but AdAura has not mirrored them yet. */
export function MembershipPending() {
  return (
    <section className="card notice" aria-labelledby="pending-title" role="status">
      <h2 id="pending-title">Finishing setup for this business</h2>
      <p>Your access is still being prepared. This usually takes a few seconds.</p>
      <form action="/desk" method="get">
        <button type="submit">Retry</button>
      </form>
    </section>
  );
}

/** Shown in place of Clerk's forms when the client has no Clerk keys. */
export function SignInUnavailable() {
  return (
    <section className="card notice" aria-labelledby="signin-off-title" role="status">
      <h2 id="signin-off-title">Sign-in is not configured</h2>
      <p>
        Set <code>NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY</code> and <code>CLERK_SECRET_KEY</code> in{" "}
        <code>client/.env.local</code>, then restart the app.
      </p>
    </section>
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
    <section className="card notice" aria-labelledby="problem-title" role="alert">
      <h2 id="problem-title">{problem.title}</h2>
      <p>{problem.detail}</p>
      <form action="/desk" method="get">
        <button type="submit">Try again</button>
      </form>
    </section>
  );
}

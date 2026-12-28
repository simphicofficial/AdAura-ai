"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { createContext, useContext, type ReactNode } from "react";
import { Icon } from "./icons";

const SignedIn = createContext(false);

// Mounted only inside ClerkProvider. The unconfigured preview keeps guest links.
export function LandingSession({ children }: { children: ReactNode }) {
  const { isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  return <SignedIn.Provider value={Boolean(isSignedIn)}>{children}</SignedIn.Provider>;
}

export function AccountLinks({ footer = false }: { footer?: boolean }) {
  const signedIn = useContext(SignedIn);
  if (footer) return signedIn ? <Link href="/desk">Dashboard</Link> : <Link href="/sign-in">Sign in</Link>;
  return (
    <>
      {!signedIn && <Link href="/sign-in">Sign in</Link>}
      <Link className="btn" href={signedIn ? "/desk" : "/sign-up"}>
        {signedIn ? "Dashboard" : "Get started"} <Icon name="arrow" size={19} />
      </Link>
    </>
  );
}

export function StartLink({ children, className, ...props }: {
  children: ReactNode;
  className?: string;
  "aria-label"?: string;
}) {
  const signedIn = useContext(SignedIn);
  return <Link {...props} className={className} href={signedIn ? "/desk" : "/sign-up"}>{children}</Link>;
}

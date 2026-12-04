import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { clerkConfigured } from "./clerk-config";
import { SignInUnavailable } from "./membership-pending";

type AuthShellProps = {
  eyebrow: string;
  title: string;
  lead: string;
  aside?: { prompt: string; label: string; href: string };
  children: ReactNode;
};

/** Split authentication layout from screens/01-authentication.png: photo left, form right. */
export function AuthShell({ eyebrow, title, lead, aside, children }: AuthShellProps) {
  return (
    <div className="auth-page">
      <section className="auth-visual" aria-label="AdAura">
        <Image
          src="/brand/auth-editorial.png"
          alt=""
          fill
          priority
          sizes="(max-width: 900px) 0px, 52vw"
          className="auth-photo"
        />
        <Image
          src="/brand/adaura.svg"
          alt="AdAura"
          width={146}
          height={44}
          className="auth-wordmark"
        />
        <p className="auth-tagline">Campaign workspace</p>
      </section>
      <main className="auth-main">
        {aside && (
          <p className="auth-aside">
            {aside.prompt} <Link href={aside.href}>{aside.label} →</Link>
          </p>
        )}
        <div className="auth-column">
          <Image
            src="/brand/adaura-dark.svg"
            alt="AdAura"
            width={120}
            height={36}
            className="auth-wordmark-compact"
          />
          <p className="eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p className="auth-lead">{lead}</p>
          {clerkConfigured() ? children : <SignInUnavailable />}
          <p className="auth-privacy">Your workspace is private to your authorized team.</p>
        </div>
      </main>
    </div>
  );
}

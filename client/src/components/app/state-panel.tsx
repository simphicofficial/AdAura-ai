import type { ReactNode } from "react";
import { TwinLoader } from "@/components/brand/twin-loader";
import { type AppIcon, CreditsSign, DoneSign, EmptySign, LockedSign, ProblemSign } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * The centred panel from the prototype's `pages/states.html`, for when a page or card has nothing
 * else to show. Small outcomes beside a form use `FormMessage`; content still loading uses the
 * skeletons in `skeletons.tsx`.
 */
export type StateKind = "loading" | "success" | "empty" | "warning" | "error" | "offline" | "permission" | "session" | "read-only" | "credits";

const icons: Record<Exclude<StateKind, "loading">, AppIcon> = {
  success: DoneSign,
  empty: EmptySign,
  warning: ProblemSign,
  error: ProblemSign,
  offline: ProblemSign,
  permission: LockedSign,
  session: LockedSign,
  "read-only": LockedSign,
  credits: CreditsSign,
};

/** These interrupt what the person was doing, so screen readers announce them at once. */
const URGENT = new Set<StateKind>(["error", "offline", "session"]);

export function StatePanel({
  kind,
  title,
  description,
  actions,
  headingLevel: Heading = "h2",
  live = false,
  className,
  children,
}: {
  kind: StateKind;
  /** Wrap one or two words in `<em>` for the italic accent. */
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  headingLevel?: "h1" | "h2" | "h3";
  /** Set when the panel replaces content after the page has loaded, so it is announced. */
  live?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const Icon = kind === "loading" ? null : icons[kind];
  return (
    <div
      role={live ? (URGENT.has(kind) ? "alert" : "status") : undefined}
      className={cn("mx-auto flex w-full max-w-[470px] flex-col items-center px-4 py-8 text-center", className)}
    >
      {Icon ? (
        <span
          aria-hidden="true"
          className={cn(
            "mb-5 grid size-[60px] place-items-center",
            kind === "success" ? "rounded-full bg-onyx text-white shadow-[0_0_0_7px_var(--seashell)]" : "rounded-[19px] bg-seashell text-rusty-spice",
          )}
        >
          <Icon className="size-[30px]" />
        </span>
      ) : (
        // The heading below says what is loading, so the loader itself only draws.
        <span aria-hidden="true" className="mb-5">
          <TwinLoader />
        </span>
      )}
      <Heading className="text-[clamp(24px,2.3vw,34px)] leading-tight font-[550] tracking-[-0.045em] text-balance [&_em]:display-accent">{title}</Heading>
      {description && <p className="mt-3 max-w-[44ch] text-[15px] leading-relaxed text-pretty text-muted-foreground">{description}</p>}
      {children && <div className="mt-6 w-full text-left">{children}</div>}
      {actions && <div className="mt-6 flex flex-wrap items-center justify-center gap-2">{actions}</div>}
    </div>
  );
}

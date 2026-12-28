import Link from "next/link";
import { ChevronsUpDown, Zap } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Spinner } from "@/components/ui/spinner";
import type { AppIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * The prototype's sidebar pieces (`.nv`, `.sel`, `.crd`). Presentation only: the workspace shell
 * passes in real routes, Clerk organisation data and credit balances (frontend task 6.1).
 */

export function NavLabel({ children }: { children: ReactNode }) {
  return <p className="px-2.5 text-[11px] font-semibold tracking-[0.1em] text-muted-foreground uppercase">{children}</p>;
}

export function NavLink({ href, label, icon: Icon, current = false, count }: { href: string; label: string; icon: AppIcon; current?: boolean; count?: number }) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center gap-3 rounded-lg px-[13px] text-sm font-medium transition-colors",
        current ? "bg-seashell font-semibold text-rusty-spice shadow-[inset_0_0_0_1px_var(--accent-line)]" : "text-muted-foreground hover:bg-card hover:text-foreground",
      )}
    >
      <Icon className="size-[18px] shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!count && (
        <span className="grid h-5 min-w-5 place-items-center rounded-full bg-rusty-spice px-1.5 text-xs font-semibold text-white">
          {count}
          <span className="sr-only"> unread</span>
        </span>
      )}
    </Link>
  );
}

/** The look of the business switcher button; pass it to a menu with `asChild`. */
export function SwitcherButton({ name, imageUrl, busy, className, ...props }: ComponentProps<"button"> & { name: string; imageUrl?: string; busy?: boolean }) {
  return (
    <button type="button" className={cn("flex min-h-12 w-full items-center gap-2.5 rounded-[13px] border border-border bg-card px-2.5 text-left text-sm font-semibold text-foreground shadow-card hover:border-accent-line", className)} {...props}>
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="" className="size-7 shrink-0 rounded-lg object-cover" />
      ) : (
        <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-lg bg-onyx text-[13px] text-white">
          {name.trim().charAt(0).toUpperCase()}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {busy ? <Spinner className="text-muted-foreground" /> : <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
    </button>
  );
}

/** Credits left, with a ring for the share used. `left` is null while the balance is unknown. */
export function CreditsCard({ href, left, total, plan }: { href: string; left: number | null; total?: number; plan: string }) {
  const used = left === null || !total ? 0 : Math.round((1 - Math.min(left, total) / total) * 100);
  return (
    <Link href={href} aria-label={`Billing: ${left === null ? "credits unavailable" : `${left} credits left`}, ${plan}`} className="flex items-center gap-3 rounded-[14px] border border-border bg-[linear-gradient(110deg,var(--card),var(--seashell))] px-3 py-3.5 shadow-card hover:border-accent-line">
      <span aria-hidden="true" className="grid size-[38px] shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(var(--crimson-carrot) ${used}%, var(--border) 0)` }}>
        <span className="grid size-[30px] place-items-center rounded-full bg-card text-rusty-spice">
          <Zap className="size-4" />
        </span>
      </span>
      <span className="min-w-0 text-[13px] leading-[18px]">
        <strong className="block text-sm font-semibold">{left === null ? "Credits unavailable" : `${left} credits left`}</strong>
        <span className="text-muted-foreground">{plan}</span>
      </span>
    </Link>
  );
}

/** Who is signed in. `menu` is the account button (Clerk's `UserButton`): it lies unseen over the whole row, so the row opens it. */
export function UserRow({ name, role, menu }: { name: string; role: string; menu?: ReactNode }) {
  const initials = name.split(/\s+/).map((part) => part.charAt(0)).slice(0, 2).join("").toUpperCase();
  return (
    <div className="relative flex items-center gap-[11px] rounded-md border-t border-border px-2 pt-3 has-[button:focus-visible]:outline-2 has-[button:focus-visible]:outline-ring">
      <Avatar className="size-[34px]">
        <AvatarFallback className="bg-seashell text-[13px] font-semibold text-rusty-spice">{initials}</AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1 text-sm leading-[19px]">
        <span className="block truncate font-semibold text-foreground">{name}</span>
        <span className="block text-[13px] text-muted-foreground">{role}</span>
      </span>
      {menu && (
        <>
          <span aria-hidden="true" className="text-[11px] tracking-tight text-muted-foreground">
            •••
          </span>
          <span className="absolute inset-0 overflow-hidden opacity-0 [&_button]:!size-full [&_div]:!size-full">{menu}</span>
        </>
      )}
    </div>
  );
}

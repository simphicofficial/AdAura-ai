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
  return <p className="px-2.5 text-[10px] font-semibold tracking-[0.15em] text-muted-foreground uppercase">{children}</p>;
}

/** The number of unread things beside a page. Nothing at zero. */
export function CountBadge({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className="grid h-5 min-w-5 place-items-center rounded-full bg-rusty-spice px-1.5 text-xs font-semibold text-white">
      {count}
      <span className="sr-only"> unread</span>
    </span>
  );
}

export function NavLink({ href, label, icon: Icon, current = false, badge }: { href: string; label: string; icon: AppIcon; current?: boolean; badge?: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center gap-3 rounded-[12px] px-[13px] text-sm font-medium transition-colors",
        current ? "bg-seashell font-semibold text-rusty-spice shadow-[inset_0_0_0_1px_#f2500f33]" : "text-muted-foreground hover:bg-card hover:text-foreground",
      )}
    >
      {/* The open page's icon is filled and drawn a little heavier. */}
      <Icon className={cn("size-[19px] shrink-0", current && "fill-current [fill-opacity:0.16] [stroke-width:2]")} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge}
    </Link>
  );
}

/** The look of the business switcher button; pass it to a menu with `asChild`. */
export function SwitcherButton({ name, imageUrl, busy, className, ...props }: ComponentProps<"button"> & { name: string; imageUrl?: string; busy?: boolean }) {
  return (
    <button type="button" className={cn("flex min-h-[50px] w-full items-center gap-2.5 rounded-[15px] border border-border bg-card pr-[11px] pl-2.5 text-left text-sm font-semibold text-foreground shadow-elevation hover:border-accent-line", className)} {...props}>
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="" className="size-7 shrink-0 rounded-lg object-cover" />
      ) : (
        <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-lg bg-onyx text-[13px] text-white">
          {name.trim().charAt(0).toUpperCase()}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {busy ? <Spinner className="text-muted-foreground" /> : <ChevronsUpDown aria-hidden="true" strokeWidth={1.75} className="size-4 shrink-0 text-muted-foreground" />}
    </button>
  );
}

/** Credits left, with a ring for the share used. `left` is null while the balance is unknown. */
export function CreditsCard({ href, left, total, plan }: { href: string; left: number | null; total?: number; plan: string }) {
  const used = left === null || !total ? 0 : Math.round((1 - Math.min(left, total) / total) * 100);
  return (
    <Link href={href} aria-label={`Billing: ${left === null ? "credits unavailable" : `${left} credits left`}, ${plan}`} className="flex items-center gap-3 rounded-[16px] border border-rusty-spice/15 bg-[linear-gradient(118deg,var(--card),var(--seashell))] px-3 py-[15px] text-foreground shadow-[0_1px_2px_rgb(22_22_26/0.05),0_6px_20px_-12px_rgb(22_22_26/0.12)] hover:border-accent-line">
      <span aria-hidden="true" className="relative grid size-[38px] shrink-0 place-items-center text-rusty-spice">
        <svg viewBox="0 0 40 40" fill="none" strokeWidth={4} className="absolute inset-0 -rotate-90">
          <circle cx="20" cy="20" r="17" className="stroke-border" />
          {used > 0 && <circle cx="20" cy="20" r="17" pathLength={100} strokeLinecap="round" strokeDasharray={`${used} 100`} className="credits-ring stroke-crimson-carrot" />}
        </svg>
        <Zap className="size-[15px] [stroke-width:2]" />
      </span>
      <span className="min-w-0 text-[13px] leading-[18px]">
        <strong className="block text-sm leading-[18px] font-semibold">{left === null ? "Credits unavailable" : `${left} credits left`}</strong>
        <span className="text-muted-foreground">{plan}</span>
      </span>
    </Link>
  );
}

/** Who is signed in. `menu` is the account button (Clerk's `UserButton`): it lies unseen over the whole row, so the row opens it. */
export function UserRow({ name, role, menu }: { name: string; role: string; menu?: ReactNode }) {
  const initials = name.split(/\s+/).map((part) => part.charAt(0)).slice(0, 2).join("").toUpperCase();
  return (
    <div className="relative flex items-center gap-[11px] border-t border-border px-2 pt-[15px] pb-[3px] has-[button:focus-visible]:outline-2 has-[button:focus-visible]:outline-ring">
      <Avatar className="size-[34px] after:hidden">
        <AvatarFallback className="bg-seashell text-[13px] font-semibold text-rusty-spice">{initials}</AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1 text-sm leading-[19px]">
        <span className="block truncate font-semibold text-foreground">{name}</span>
        <span className="block text-[13px] text-muted-foreground">{role}</span>
      </span>
      {menu && (
        <>
          <span aria-hidden="true" className="text-[10px] tracking-[1px] text-muted-foreground">
            •••
          </span>
          <span className="absolute inset-0 overflow-hidden opacity-0 [&_button]:!size-full [&_div]:!size-full">{menu}</span>
        </>
      )}
    </div>
  );
}

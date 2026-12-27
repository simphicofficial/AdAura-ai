import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { ArrowIcon, SearchIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * The table kit from the AdAura Agent OS design system ("DataTable", "TableToolbar", "TableStates"):
 * a title bar with saved views, a toolbar with search and filter chips, a fixed-layout table whose cells
 * never wrap, quiet row actions, and a footer. Server components; interactive menus live beside their feature.
 */

export function TableCard({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("ds-surface @container/table relative flex min-w-0 flex-col overflow-hidden rounded-2xl", className)} {...props} />;
}

/** ao-tt: title, a quiet count, and the saved views on the right. */
export function TableTitleBar({ title, titleId, count, views }: { title: ReactNode; titleId: string; count?: ReactNode; views?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3 px-5 pt-[18px]">
      <div className="flex min-w-[8rem] flex-1 items-center gap-3">
        <h2 id={titleId} className="truncate text-base font-extrabold">
          {title}
        </h2>
        {count !== undefined && <span className="text-[12.5px] font-bold text-muted-foreground tabular-nums">{count}</span>}
      </div>
      {views}
    </div>
  );
}

/** Saved views as the small segmented control (ao-seg--sm) made of links. */
export function ViewTabs({ label, items }: { label: string; items: { key: string; label: string; href: string; current: boolean; count?: number }[] }) {
  return (
    <nav aria-label={label} className="flex shrink-0 gap-1 rounded-lg bg-surface-muted p-[3px]">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          scroll={false}
          aria-current={item.current ? "page" : undefined}
          className={cn(
            "inline-flex h-7 items-center gap-2 rounded-md px-2.5 text-[12.5px] font-bold whitespace-nowrap transition-colors",
            item.current ? "bg-card text-foreground shadow-[0_1px_3px_rgb(22_22_26/0.12),0_0_0_1px_var(--border)]" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
          {item.count ? <span className="inline-grid h-[18px] min-w-[18px] place-items-center rounded-full bg-surface-muted px-1.5 text-[10.5px] font-extrabold text-ink-2 tabular-nums">{item.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

/** ao-toolbar: search, filter chips and "Clear all" on one row; tools on the right. */
export function TableToolbar({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 px-5 py-3.5">
      {children}
      {end && <div className="ml-auto flex shrink-0 items-center gap-2">{end}</div>}
    </div>
  );
}

/** ao-tsearch as a GET form, so it works without JavaScript; hidden fields keep the other filters. */
export function ToolbarSearch({
  action,
  name = "q",
  id,
  label,
  placeholder,
  defaultValue,
  keep,
}: {
  action: string;
  name?: string;
  id: string;
  label: string;
  placeholder: string;
  defaultValue?: string;
  keep?: Record<string, string | undefined>;
}) {
  return (
    <form method="get" action={action} role="search" className="relative w-full min-w-0 @lg/table:w-62 @lg/table:flex-none">
      {Object.entries(keep ?? {}).map(([key, value]) => (value ? <input key={key} type="hidden" name={key} value={value} /> : null))}
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-[15px] -translate-y-1/2 text-muted-foreground" />
      <input
        id={id}
        type="search"
        name={name}
        defaultValue={defaultValue}
        placeholder={placeholder}
        className="h-8 w-full rounded-md bg-card pr-2.5 pl-[33px] text-[13px] shadow-[inset_0_0_0_1px_var(--control-border)] transition-shadow outline-none placeholder:text-muted-foreground focus-visible:shadow-[inset_0_0_0_1.5px_var(--crimson-carrot),0_0_0_4px_rgb(242_80_15/0.14)] focus-visible:outline-none"
      />
    </form>
  );
}

/** A filter that is not set yet (ao-chip): a dashed pill. Pass it as the trigger of a filter menu. */
export const chipClass =
  "inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border border-dashed border-[var(--input)] bg-transparent px-2.5 text-[12.5px] font-bold whitespace-nowrap text-ink-2 hover:border-solid hover:bg-surface-sunken data-[state=open]:border-solid data-[state=open]:bg-surface-sunken [&_svg]:text-muted-foreground";

/** An applied filter (ao-chip--on): violet pill with a round clear button. */
export function ActiveFilter({ label, value, removeHref }: { label: string; value: string; removeHref: string }) {
  return (
    <span className="inline-flex h-[30px] max-w-full min-w-0 shrink-0 items-center gap-1.5 rounded-full bg-violet-soft pr-1.5 pl-2.5 text-[12.5px] font-bold whitespace-nowrap text-violet-ink">
      <span className="truncate">
        {label}: <b className="font-extrabold">{value}</b>
      </span>
      <Link
        href={removeHref}
        scroll={false}
        aria-label={`Remove ${label.toLowerCase()} filter`}
        className="grid size-[18px] shrink-0 place-items-center rounded-full hover:bg-[var(--accent-line)]"
      >
        <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </Link>
    </span>
  );
}

/** ao-linkbtn: a quiet violet text action in a toolbar ("Clear all"). */
export const linkButtonClass = "px-1 text-[12.5px] font-bold whitespace-nowrap text-violet-ink hover:underline";

export const tableClass = "w-full table-fixed border-separate border-spacing-0 text-[13.5px]";
export const thClass =
  "h-10 border-y border-line-soft bg-surface-sunken px-4 text-left align-middle text-[11px] font-extrabold tracking-[0.06em] whitespace-nowrap text-muted-foreground uppercase first:pl-5 last:pr-5";
export const tdClass =
  "h-14 overflow-hidden border-b border-line-soft px-4 align-middle text-ellipsis whitespace-nowrap text-foreground first:pl-5 last:pr-5 group-last/row:border-b-0";
export const trClass =
  "group/row [&>td]:transition-colors hover:[&>td]:bg-surface-hover aria-[current=true]:[&>td]:bg-violet-tint aria-[current=true]:[&>td:first-child]:shadow-[inset_3px_0_0_var(--violet)]";
/** Quiet row controls (ao-act-quiet): hidden until the row is hovered, focused or selected. */
export const quietClass = "opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-aria-[current=true]/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100";

/** ao-act: the row's primary action, violet text that gains a soft violet fill on hover. */
export function RowAction({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex h-[30px] max-w-full items-center gap-[5px] rounded-sm px-2.5 text-[12.5px] font-extrabold whitespace-nowrap text-violet-ink hover:bg-violet-soft",
        className,
      )}
    >
      <span className="truncate">{children}</span>
      <ArrowIcon className="size-3.5 shrink-0" />
    </Link>
  );
}

/** ao-table-foot: 56 px, the count on the left and paging on the right. */
export function TableFoot({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="flex h-14 min-w-0 items-center gap-3 border-t border-line-soft px-5 text-[12.5px] whitespace-nowrap text-muted-foreground">
      <div className="min-w-0 truncate">{children}</div>
      {end && <div className="ml-auto flex shrink-0 items-center gap-2">{end}</div>}
    </div>
  );
}

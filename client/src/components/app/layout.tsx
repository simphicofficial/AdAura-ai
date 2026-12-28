import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { Fragment, type ComponentProps, type ReactNode } from "react";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { cn } from "@/lib/utils";

/**
 * Page structure from the prototype (`pages/design.css`). Columns react to the width of the
 * container, not the window, so they stay aligned whether the sidebar is open or not.
 * The page title block is `PageHeader` in `page.tsx`.
 */

export function PageContainer({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("@container/page mx-auto flex w-full max-w-page flex-col gap-8 px-[18px] py-6 md:px-gutter md:pt-9 md:pb-14", className)} {...props} />;
}

/** "‹ Campaigns / Winter wedding edit". The last item is the page you are on. */
export function Crumbs({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <Breadcrumb>
      <BreadcrumbList className="gap-2 text-sm">
        {items.map((item, index) => (
          <Fragment key={item.label}>
            {index > 0 && <BreadcrumbSeparator>/</BreadcrumbSeparator>}
            <BreadcrumbItem>
              {item.href ? (
                <BreadcrumbLink asChild className="inline-flex items-center gap-1">
                  <Link href={item.href}>
                    {index === 0 && <ChevronLeft aria-hidden="true" className="size-4" />}
                    {item.label}
                  </Link>
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage>{item.label}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/** A section title with an optional action on the right, for sections that sit outside a card. */
export function SectionHeading({ title, action, id }: { title: ReactNode; action?: ReactNode; id?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id={id} className="text-xl font-semibold tracking-[-0.04em]">
        {title}
      </h2>
      {action}
    </div>
  );
}

const columns = {
  /** A wide main column and a narrower side column. */
  "2:1": "@[52rem]/columns:grid-cols-[minmax(0,1.95fr)_minmax(0,1fr)]",
  "1:1": "@[44rem]/columns:grid-cols-2",
  "1:1:1": "@[44rem]/columns:grid-cols-2 @[60rem]/columns:grid-cols-3",
} as const;

export function Columns({ ratio = "2:1", className, children }: { ratio?: keyof typeof columns; className?: string; children: ReactNode }) {
  return (
    <div className="@container/columns min-w-0">
      <div className={cn("grid gap-5 *:min-w-0", columns[ratio], className)}>{children}</div>
    </div>
  );
}

/** A side panel that stays in view while the main column scrolls, such as an approval box. */
export function StickyPanel({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-5 self-start lg:sticky lg:top-6", className)} {...props} />;
}

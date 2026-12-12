"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

type Crumb = { label: string; href?: string };

const subPages: Record<string, string> = {
  plan: "Plan",
  products: "Product images",
  model: "Fashion model",
  fitting: "Product fitting",
  studio: "Creative studio",
  review: "Content review",
  publish: "Publish",
};

function crumbsFor(pathname: string): Crumb[] {
  if (pathname.startsWith("/occasions")) return [{ label: "Occasion calendar" }];
  if (pathname.startsWith("/brand")) return [{ label: "Brand profile" }];
  if (pathname.startsWith("/campaigns/new")) return [{ label: "Campaigns", href: "/desk" }, { label: "New campaign" }];
  for (const [prefix, label] of [
    ["/performance", "Performance"],
    ["/notifications", "Notifications"],
    ["/accounts", "Accounts & team"],
    ["/organization", "Business settings"],
    ["/billing", "Billing"],
  ] as const) {
    if (pathname.startsWith(prefix)) return [{ label }];
  }
  const campaign = pathname.match(/^\/campaigns\/([^/]+)(?:\/([a-z]+))?/);
  if (campaign) {
    const brief = `/campaigns/${campaign[1]}`;
    const sub = campaign[2] ? subPages[campaign[2]] : undefined;
    return sub
      ? [{ label: "Campaigns", href: "/desk" }, { label: "Brief", href: brief }, { label: sub }]
      : [{ label: "Campaigns", href: "/desk" }, { label: "Brief" }];
  }
  return [{ label: "Campaign desk" }];
}

/** Where the member is in the workspace, at the left of the top bar. */
export function TopBreadcrumb() {
  const crumbs = crumbsFor(usePathname());
  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem className="hidden sm:inline-flex">
          <BreadcrumbLink asChild>
            <Link href="/desk">Workspace</Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
        {crumbs.map((crumb, index) => (
          <Fragment key={crumb.label}>
            {/* Below 640 px only the current page shows, so the top bar stays on one line. */}
            <BreadcrumbSeparator className="hidden sm:inline-flex" />
            <BreadcrumbItem className={index === crumbs.length - 1 ? "truncate" : "hidden sm:inline-flex"}>
              {crumb.href ? (
                <BreadcrumbLink asChild>
                  <Link href={crumb.href}>{crumb.label}</Link>
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage className="font-medium">{crumb.label}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

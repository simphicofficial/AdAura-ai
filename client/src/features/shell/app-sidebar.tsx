"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { notices } from "@/features/preview/sample";
import { BellIcon, BudgetIcon, ChartIcon, BusinessIcon, ConnectionIcon, HangerIcon, OccasionIcon, PublishIcon, SwatchIcon, type AppIcon } from "@/components/icons";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";

type Item = { href: string; label: string; icon: AppIcon; count?: number; matches?: (path: string) => boolean };

const workspace: Item[] = [
  { href: "/desk", label: "Campaign desk", icon: HangerIcon, matches: (p) => p.startsWith("/desk") || p.startsWith("/campaigns") },
  { href: "/occasions", label: "Occasion calendar", icon: OccasionIcon },
  { href: "/brand", label: "Brand profile", icon: SwatchIcon },
];

const results: Item[] = [
  { href: "/performance", label: "Performance", icon: ChartIcon },
  // The unread count is sample data until notifications are wired.
  { href: "/notifications", label: "Notifications", icon: BellIcon, count: notices.filter((n) => n.unread).length },
];

const settings: Item[] = [
  { href: "/organization", label: "Business settings", icon: BusinessIcon },
  { href: "/accounts", label: "Accounts & team", icon: ConnectionIcon },
  { href: "/billing", label: "Billing", icon: BudgetIcon },
];

/** The workspace navigation: a frosted white rail (Agent OS theme, D50) that collapses to icons and opens as a sheet on phones. */
export function AppSidebar() {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();

  // Following a link closes the mobile sheet.
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);

  return (
    <Sidebar collapsible="icon" aria-label="Workspace navigation">
      {/* Design system "AppShell": conic mark tile beside the word AdAura. */}
      <SidebarHeader className="p-0">
        <Link href="/desk" className="flex h-9 items-center gap-2.5 rounded-md px-1.5 text-[17px] font-extrabold tracking-[-0.02em] text-foreground group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-[conic-gradient(from_200deg,var(--violet),var(--violet-2),var(--sun),var(--violet))]">
            <Image src="/brand/adaura-mark.svg" alt="" width={16} height={18} priority />
          </span>
          <span className="group-data-[collapsible=icon]:sr-only">AdAura</span>
        </Link>
      </SidebarHeader>
      <SidebarContent className="gap-0">
        <NavGroup label="Workspace" items={workspace} pathname={pathname} />
        <NavGroup label="Results" items={results} pathname={pathname} />
        <NavGroup label="Settings" items={settings} pathname={pathname} />
      </SidebarContent>
      <SidebarFooter className="p-0">
        <Link
          href="/accounts"
          className="flex min-w-0 items-center gap-2.5 rounded-xl bg-[linear-gradient(150deg,var(--violet-soft),var(--sun-soft))] p-3 text-foreground hover:brightness-[1.02] group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:bg-none group-data-[collapsible=icon]:p-0"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-white text-violet-ink shadow-card group-data-[collapsible=icon]:bg-violet-soft" aria-hidden="true">
            <PublishIcon className="size-[18px]" />
          </span>
          <span className="min-w-0 text-[13px] leading-[19px] group-data-[collapsible=icon]:sr-only">
            <b className="block truncate font-extrabold">Facebook publishing</b>
            <span className="block truncate text-xs text-muted-foreground">Manage ad accounts</span>
          </span>
        </Link>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function NavGroup({ label, items, pathname }: { label: string; items: Item[]; pathname: string }) {
  return (
    <SidebarGroup className="p-0">
      <SidebarGroupLabel className="h-auto rounded-none px-3 pt-2.5 pb-1.5 text-[11px] font-extrabold tracking-[0.07em] text-muted-foreground uppercase">{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <nav aria-label={label}>
          <SidebarMenu className="gap-0.5">
            {items.map((item) => {
              const active = item.matches ? item.matches(pathname) : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    asChild
                    isActive={active}
                    tooltip={item.label}
                    className="h-10 gap-[11px] rounded-lg px-3 text-[13.5px] font-semibold text-ink-2 hover:bg-surface-muted hover:text-foreground data-[active=true]:bg-violet-soft data-[active=true]:font-bold data-[active=true]:text-violet-ink [&>svg]:size-[18px]"
                  >
                    <Link href={item.href} aria-current={pathname === item.href ? "page" : undefined}>
                      <item.icon />
                      <span className="truncate">{item.label}</span>
                      {item.count ? (
                        <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-rose px-1.5 text-[11px] font-extrabold text-white group-data-[collapsible=icon]:hidden" aria-label={`${item.count} unread`}>
                          {item.count}
                        </span>
                      ) : null}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </nav>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

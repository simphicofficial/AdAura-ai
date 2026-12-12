"use client";

import Image from "next/image";
import Link from "next/link";
import { LinkPending } from "@/components/app/link-pending";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { ArrowIcon, BellIcon, BudgetIcon, ChartIcon, BusinessIcon, ConnectionIcon, HangerIcon, OccasionIcon, PublishIcon, SwatchIcon, type AppIcon } from "@/components/icons";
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

type Item = { href: string; label: string; icon: AppIcon; matches?: (path: string) => boolean };

const workspace: Item[] = [
  { href: "/desk", label: "Campaign desk", icon: HangerIcon, matches: (p) => p.startsWith("/desk") || p.startsWith("/campaigns") },
  { href: "/occasions", label: "Occasion calendar", icon: OccasionIcon },
  { href: "/brand", label: "Brand profile", icon: SwatchIcon },
];

const results: Item[] = [
  { href: "/performance", label: "Performance", icon: ChartIcon },
  { href: "/notifications", label: "Notifications", icon: BellIcon },
];

const settings: Item[] = [
  { href: "/organization", label: "Business settings", icon: BusinessIcon },
  { href: "/accounts", label: "Accounts & team", icon: ConnectionIcon },
  { href: "/billing", label: "Billing", icon: BudgetIcon },
];

/** The workspace navigation: a charcoal rail (Sunny studio) that collapses to icons and opens as a sheet on phones. */
export function AppSidebar() {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();

  // Following a link closes the mobile sheet.
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);

  return (
    <Sidebar collapsible="icon" aria-label="Workspace navigation">
      <SidebarHeader className="h-(--header-height) justify-center px-4 group-data-[collapsible=icon]:px-2">
        <Link href="/desk" className="flex items-center gap-2 rounded-md px-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <Image src="/brand/adaura.svg" alt="AdAura" width={96} height={29} className="group-data-[collapsible=icon]:hidden" priority />
          <Image src="/brand/adaura-mark.svg" alt="AdAura" width={26} height={28} className="hidden group-data-[collapsible=icon]:block" />
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <NavGroup label="Workspace" items={workspace} pathname={pathname} />
        <NavGroup label="Results" items={results} pathname={pathname} />
        <NavGroup label="Settings" items={settings} pathname={pathname} />
      </SidebarContent>
      <SidebarFooter className="p-3 group-data-[collapsible=icon]:p-2">
        <Link
          href="/accounts"
          className="flex items-start gap-3 rounded-2xl bg-sun p-3.5 text-foreground hover:bg-sun/90 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:bg-transparent group-data-[collapsible=icon]:p-1.5"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white text-foreground group-data-[collapsible=icon]:bg-sun" aria-hidden="true">
            <PublishIcon className="size-[1.1rem]" />
          </span>
          <span className="min-w-0 group-data-[collapsible=icon]:sr-only">
            <span className="block text-sm font-bold">Facebook publishing</span>
            <span className="mt-0.5 flex items-center gap-1 text-xs leading-snug text-foreground/75">
              Manage ad accounts
              <ArrowIcon className="size-3" />
            </span>
          </span>
        </Link>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function NavGroup({ label, items, pathname }: { label: string; items: Item[]; pathname: string }) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel className="text-[0.6875rem] font-bold tracking-[0.08em] text-sidebar-foreground/60 uppercase">{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <nav aria-label={label}>
          <SidebarMenu>
            {items.map((item) => {
              const active = item.matches ? item.matches(pathname) : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton
                    asChild
                    isActive={active}
                    tooltip={item.label}
                    className="h-11 rounded-xl px-3 font-semibold hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[active=true]:bg-white data-[active=true]:font-bold data-[active=true]:text-foreground [&>svg]:size-5"
                  >
                    <Link href={item.href} aria-current={pathname === item.href ? "page" : undefined}>
                      <item.icon />
                      <span>{item.label}</span>
                      <LinkPending className="ml-auto group-data-[collapsible=icon]:hidden" />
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

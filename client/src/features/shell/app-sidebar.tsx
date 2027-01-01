"use client";

import { UNSAFE_PortalProvider, UserButton, useOrganization, useUser } from "@clerk/nextjs";
import { Inbox, Megaphone, Settings2 } from "lucide-react";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef } from "react";
import { NavLabel, NavLink, UserRow } from "@/components/app/nav";
import { TwinLogo } from "@/components/brand/twin-logo";
import { type AppIcon, ChartIcon, MenuIcon, OccasionIcon, OverviewIcon, SwatchIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, useSidebar } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { BusinessSwitcher, roleName } from "@/features/organization/business-switcher";

type Item = { href: string; label: string; icon: AppIcon };

const main: Item[] = [
  { href: "/desk", label: "Overview", icon: ({ className, ...props }) => <OverviewIcon className={cn(className, "size-[18px] fill-none")} {...props} /> },
  { href: "/notifications", label: "Inbox", icon: props => <Inbox aria-hidden strokeWidth={1.75} {...props} /> },
  { href: "/campaigns", label: "Campaigns", icon: props => <Megaphone aria-hidden strokeWidth={1.75} {...props} /> },
  { href: "/performance", label: "Performance", icon: ChartIcon },
  { href: "/occasions", label: "Calendar", icon: OccasionIcon },
  { href: "/brand", label: "Brand", icon: SwatchIcon },
];

const account: Item[] = [
  { href: "/organization", label: "Settings", icon: props => <Settings2 aria-hidden strokeWidth={1.75} {...props} /> },
];

/** Opens the sidebar sheet on phones. */
export function MenuButton() {
  const { toggleSidebar } = useSidebar();
  return (
    <Button variant="ghost" size="icon" className="size-10 !rounded-xl border border-border bg-card" onClick={toggleSidebar} aria-label="Toggle navigation">
      <MenuIcon className="size-[21px] ![stroke-width:1.8]" />
    </Button>
  );
}

/**
 * Clerk's account button. On phones the sidebar is a modal drawer and nothing outside it can be used, so Clerk's
 * menu opens inside the drawer there, and in the page elsewhere.
 */
function AccountButton() {
  const place = useRef<HTMLDivElement>(null);
  return (
    <div ref={place}>
      <UNSAFE_PortalProvider getContainer={() => place.current?.closest<HTMLElement>("[data-mobile=true]") ?? document.body}>
        <UserButton />
      </UNSAFE_PortalProvider>
    </div>
  );
}

/** The prototype's sidebar: wordmark, business switcher, pages, then credits and who is signed in. A sheet on phones. */
export function AppSidebar({ credits, unread }: { credits: ReactNode; unread: ReactNode }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const { user } = useUser();
  const { membership } = useOrganization();

  // Following a link closes the mobile sheet.
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);

  const links = (items: Item[]) =>
    items.map((item) => <NavLink key={item.href} {...item} badge={item.href === "/notifications" && unread} current={pathname === item.href || pathname.startsWith(`${item.href}/`) || (item.href === "/organization" && (pathname === "/accounts" || pathname === "/billing"))} />);

  return (
    <Sidebar variant="inset" aria-label="Workspace navigation" className="px-0 pt-1.5 pb-0.5">
      <SidebarHeader className="gap-[30px] p-0 px-1 max-md:px-4 max-md:pt-6">
        <TwinLogo href="/desk" className="self-start px-[7px] text-foreground" />
        <div className="grid grid-cols-1 gap-3.5">
          <NavLabel>Workspace</NavLabel>
          <BusinessSwitcher />
        </div>
      </SidebarHeader>
      <SidebarContent className="max-md:mt-3.5 max-md:px-4 justify-between gap-6 px-1">
        <nav aria-label="Main" className="grid gap-[3px]">
          {links(main)}
        </nav>
        <div className="grid gap-[13px]">
          {credits}
          <nav aria-label="Account" className="grid gap-[3px]">
            {links(account)}
          </nav>
        </div>
      </SidebarContent>
      <SidebarFooter className="-mt-[3px] p-0 px-1 max-md:mt-2.5 max-md:px-4 max-md:pb-4">
        <UserRow
          name={user?.fullName || user?.primaryEmailAddress?.emailAddress || "Your account"}
          role={roleName(membership?.role)}
          menu={<AccountButton />}
        />
      </SidebarFooter>
    </Sidebar>
  );
}

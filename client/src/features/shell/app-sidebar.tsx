"use client";

import { UserButton, useOrganization, useUser } from "@clerk/nextjs";
import { Menu } from "lucide-react";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { NavLabel, NavLink, UserRow } from "@/components/app/nav";
import { TwinLogo } from "@/components/brand/twin-logo";
import { BellIcon, BusinessIcon, ChartIcon, ConnectionIcon, HangerIcon, OccasionIcon, SwatchIcon, type AppIcon } from "@/components/icons";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, useSidebar } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { BusinessSwitcher, roleName } from "@/features/organization/business-switcher";
import { notices } from "@/features/preview/sample";

type Item = { href: string; label: string; icon: AppIcon; count?: number; also?: string };

const main: Item[] = [
  // The unread count is sample data until notifications are wired.
  { href: "/notifications", label: "Notifications", icon: BellIcon, count: notices.filter((n) => n.unread).length },
  { href: "/desk", label: "Campaigns", icon: HangerIcon, also: "/campaigns" },
  { href: "/performance", label: "Performance", icon: ChartIcon },
  { href: "/occasions", label: "Calendar", icon: OccasionIcon },
  { href: "/brand", label: "Brand", icon: SwatchIcon },
];

const account: Item[] = [
  { href: "/organization", label: "Settings", icon: BusinessIcon },
  { href: "/accounts", label: "Accounts & team", icon: ConnectionIcon },
];

/** Opens the sidebar sheet on phones. */
export function MenuButton() {
  const { toggleSidebar } = useSidebar();
  return (
    <Button variant="ghost" size="icon" className="size-10" onClick={toggleSidebar} aria-label="Toggle navigation">
      <Menu className="size-5" />
    </Button>
  );
}

/** The prototype's sidebar: wordmark, business switcher, pages, then credits and who is signed in. A sheet on phones. */
export function AppSidebar({ credits }: { credits: ReactNode }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const { user } = useUser();
  const { membership } = useOrganization();

  // Following a link closes the mobile sheet.
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);

  const links = (items: Item[]) =>
    items.map(({ also, ...item }) => (
      <NavLink key={item.href} {...item} current={[item.href, also].some((base) => base && (pathname === base || pathname.startsWith(`${base}/`)))} />
    ));

  return (
    <Sidebar variant="inset" aria-label="Workspace navigation" className="px-2 py-4">
      <SidebarHeader className="gap-6 p-0 px-1">
        <TwinLogo href="/desk" className="self-start px-2" />
        <BusinessSwitcher />
      </SidebarHeader>
      <SidebarContent className="mt-6 justify-between gap-6 px-1">
        <div className="grid gap-1">
          <NavLabel>Workspace</NavLabel>
          <nav aria-label="Main" className="grid gap-[3px]">
            {links(main)}
          </nav>
        </div>
        <div className="grid gap-2">
          {credits}
          <nav aria-label="Account" className="grid gap-[3px]">
            {links(account)}
          </nav>
        </div>
      </SidebarContent>
      <SidebarFooter className="p-0 px-1 pt-2">
        <UserRow
          name={user?.fullName || user?.primaryEmailAddress?.emailAddress || "Your account"}
          role={roleName(membership?.role)}
          menu={<UserButton />}
        />
      </SidebarFooter>
    </Sidebar>
  );
}

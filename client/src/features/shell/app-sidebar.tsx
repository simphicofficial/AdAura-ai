"use client";

import { UserButton, useOrganization, useUser } from "@clerk/nextjs";
import { CalendarDays, Inbox, Megaphone, Menu, Settings2, SwatchBook } from "lucide-react";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { NavLabel, NavLink, UserRow } from "@/components/app/nav";
import { TwinLogo } from "@/components/brand/twin-logo";
import { OverviewIcon, ChartIcon, type AppIcon } from "@/components/icons";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, useSidebar } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { BusinessSwitcher, roleName } from "@/features/organization/business-switcher";
import { useDemoInbox } from "@/features/notifications/use-demo-inbox";

type Item = { href: string; label: string; icon: AppIcon; count?: number };

const main: Item[] = [
  { href: "/desk", label: "Overview", icon: OverviewIcon },
  // The unread count is sample data until notifications are wired.
  { href: "/notifications", label: "Inbox", icon: props => <Inbox aria-hidden strokeWidth={1.75} {...props} /> },
  { href: "/campaigns", label: "Campaigns", icon: props => <Megaphone aria-hidden strokeWidth={1.75} {...props} /> },
  { href: "/performance", label: "Performance", icon: ChartIcon },
  { href: "/occasions", label: "Calendar", icon: props => <CalendarDays aria-hidden strokeWidth={1.75} {...props} /> },
  { href: "/brand", label: "Brand", icon: props => <SwatchBook aria-hidden strokeWidth={1.75} {...props} /> },
];

const account: Item[] = [
  { href: "/organization", label: "Settings", icon: props => <Settings2 aria-hidden strokeWidth={1.75} {...props} /> },
];

/** Opens the sidebar sheet on phones. */
export function MenuButton() {
  const { toggleSidebar } = useSidebar();
  return (
    <Button variant="ghost" size="icon" className="size-10 !rounded-xl border border-border bg-card" onClick={toggleSidebar} aria-label="Toggle navigation">
      <Menu className="size-5" />
    </Button>
  );
}

/** The prototype's sidebar: wordmark, business switcher, pages, then credits and who is signed in. A sheet on phones. */
export function AppSidebar({ credits }: { credits: ReactNode }) {
  const pathname = usePathname();
  const { unread } = useDemoInbox();
  const { setOpenMobile } = useSidebar();
  const { user } = useUser();
  const { membership } = useOrganization();

  // Following a link closes the mobile sheet.
  useEffect(() => setOpenMobile(false), [pathname, setOpenMobile]);

  const links = (items: Item[]) =>
    items.map((item) => <NavLink key={item.href} {...item} count={item.href === "/notifications" ? unread.size : item.count} current={pathname === item.href || pathname.startsWith(`${item.href}/`) || (item.href === "/organization" && pathname === "/accounts")} />);

  return (
    <Sidebar variant="inset" aria-label="Workspace navigation" className="px-0 pt-1.5 pb-1">
      <SidebarHeader className="gap-[30px] p-0 px-1">
        <TwinLogo href="/desk" className="self-start px-2" />
        <div className="grid gap-2.5">
          <NavLabel>Workspace</NavLabel>
          <BusinessSwitcher />
        </div>
      </SidebarHeader>
      <SidebarContent className="mt-[3px] justify-between gap-6 px-1">
        <nav aria-label="Main" className="grid gap-[3px]">
          {links(main)}
        </nav>
        <div className="grid gap-[15px]">
          {credits}
          <nav aria-label="Account" className="grid gap-[3px]">
            {links(account)}
          </nav>
        </div>
      </SidebarContent>
      <SidebarFooter className="p-0 px-1">
        <UserRow
          name={user?.fullName || user?.primaryEmailAddress?.emailAddress || "Your account"}
          role={roleName(membership?.role)}
          menu={<UserButton />}
        />
      </SidebarFooter>
    </Sidebar>
  );
}

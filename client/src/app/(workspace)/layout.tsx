import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { CSSProperties, ReactNode } from "react";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { AppSidebar } from "@/features/shell/app-sidebar";
import { NotificationBell } from "@/features/shell/notification-bell";
import { TopBreadcrumb } from "@/features/shell/top-breadcrumb";

const switcherAppearance = {
  elements: { organizationSwitcherTrigger: "org-switcher-trigger" },
};

export default async function WorkspaceLayout({ children }: Readonly<{ children: ReactNode }>) {
  if (!clerkConfigured()) {
    redirect("/sign-in");
  }
  // Checked here as well as in the proxy: each protected resource verifies the session itself.
  const { userId, orgId, redirectToSignIn } = await auth({ treatPendingAsSignedOut: false });
  if (!userId) {
    return redirectToSignIn();
  }
  if (!orgId) {
    redirect("/select-business");
  }
  // The sidebar remembers whether it was collapsed to icons.
  const defaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";

  return (
    <SidebarProvider defaultOpen={defaultOpen} style={{ "--header-height": "4.5rem", "--sidebar-width": "16rem" } as CSSProperties}>
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-(--header-height) shrink-0 items-center gap-3 bg-background/90 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/75 md:px-8">
          <SidebarTrigger className="-ml-1.5 size-10 rounded-xl bg-card" aria-label="Toggle navigation" />
          <Separator orientation="vertical" className="hidden data-[orientation=vertical]:h-5 sm:block" />
          {/* Below 640 px the page title says where you are, so the bar keeps room for the bell and switcher. */}
          <div className="hidden min-w-0 flex-1 sm:block">
            <TopBreadcrumb />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <NotificationBell />
            <OrganizationSwitcher hidePersonal afterSelectOrganizationUrl="/desk" appearance={switcherAppearance} />
            <Separator orientation="vertical" className="hidden data-[orientation=vertical]:h-5 sm:block" />
            <UserButton />
          </div>
        </header>
        <main className="mx-auto w-full max-w-[90rem] flex-1 px-4 pt-2 pb-10 md:px-8">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}

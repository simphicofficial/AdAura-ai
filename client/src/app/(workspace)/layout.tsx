import { UserButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { type CSSProperties, type ReactNode, Suspense } from "react";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { ReadOnlyBanner } from "@/features/billing/read-only-banner";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { AppSidebar } from "@/features/shell/app-sidebar";
import { BusinessSwitcher } from "@/features/organization/business-switcher";
import { NotificationBell } from "@/features/shell/notification-bell";
import { TopBreadcrumb } from "@/features/shell/top-breadcrumb";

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
    <SidebarProvider defaultOpen={defaultOpen} style={{ "--header-height": "4rem", "--sidebar-width": "16rem" } as CSSProperties}>
      <AppSidebar />
      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-20 flex h-(--header-height) shrink-0 items-center gap-3 border-b border-border bg-white/60 px-4 text-[13.5px] backdrop-blur-[10px] md:px-7">
          <SidebarTrigger className="-ml-1 size-[38px] rounded-lg bg-transparent text-muted-foreground hover:bg-surface-muted hover:text-foreground" aria-label="Toggle navigation" />
          {/* Below 640 px the page title says where you are, so the bar keeps room for the bell and switcher. */}
          <div className="hidden min-w-0 flex-1 sm:block">
            <TopBreadcrumb />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <NotificationBell />
            <BusinessSwitcher />
            <UserButton />
          </div>
        </header>
        <main className="mx-auto w-full max-w-[90rem] flex-1 px-4 pt-6 pb-10 md:px-7">
          <Suspense fallback={null}>
            <ReadOnlyBanner />
          </Suspense>
          {children}
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

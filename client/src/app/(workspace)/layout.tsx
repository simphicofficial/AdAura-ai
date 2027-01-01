import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { type CSSProperties, type ReactNode, Suspense } from "react";
import { TwinLogo } from "@/components/brand/twin-logo";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { ReadOnlyBanner } from "@/features/billing/read-only-banner";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { SessionMissing } from "@/features/identity/session-missing";
import { AppSidebar, MenuButton } from "@/features/shell/app-sidebar";
import { SidebarCredits } from "@/features/shell/sidebar-credits";
import { UnreadCount } from "@/features/shell/unread-count";

export default async function WorkspaceLayout({ children }: Readonly<{ children: ReactNode }>) {
  if (!clerkConfigured()) {
    redirect("/sign-in");
  }
  // The proxy only attaches the session, and a change of tabs keeps this layout: each page verifies the session too.
  const { userId, orgId } = await auth({ treatPendingAsSignedOut: false });
  if (!userId || !orgId) {
    return <SessionMissing />;
  }
  return (
    <SidebarProvider
      // Always open on desktop, as in the prototype: the Ctrl+B shortcut would hide it with no button to return.
      open
      // On desktop there is no top bar; on phones a slim one holds the wordmark and the menu button.
      className="[--header-height:4rem] md:[--header-height:0px]"
      style={{ "--sidebar-width": "clamp(220px, 18vw, 262px)", "--sidebar": "transparent", backgroundImage: "linear-gradient(130deg, #fff8f4, var(--bright-snow) 28%)" } as CSSProperties}
    >
      <AppSidebar
        credits={
          <Suspense fallback={<span className="h-[68px] animate-pulse rounded-[14px] bg-card" aria-hidden="true" />}>
            <SidebarCredits />
          </Suspense>
        }
        unread={
          <Suspense fallback={null}>
            <UnreadCount />
          </Suspense>
        }
      />
      <SidebarInset className="min-w-0 md:border md:border-onyx/[0.09] md:bg-card md:peer-data-[variant=inset]:m-3.5 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-[24px] md:shadow-elevation">
        <header className="sticky top-0 z-20 flex h-(--header-height) shrink-0 items-center justify-between bg-bright-snow px-5 md:hidden">
          <TwinLogo href="/desk" />
          <MenuButton />
        </header>
        <div className="mx-auto w-full max-w-[1230px] flex-1 px-4 pt-6 pb-10 max-md:mb-2 max-md:w-[calc(100%-16px)] max-md:rounded-[17px] max-md:bg-card max-md:shadow-card md:px-[clamp(24px,3vw,44px)] md:pt-9 md:pb-14 md:has-[.campaign-heading]:pt-[30px]">
          <Suspense fallback={null}>
            <ReadOnlyBanner />
          </Suspense>
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

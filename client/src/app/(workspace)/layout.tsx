import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { NavDrawer } from "@/features/identity/nav-drawer";

const upcoming = ["Brand profile", "Campaigns", "Creative Studio", "Performance", "Billing"];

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

  return (
    <div className="shell">
      <NavDrawer>
        <Image src="/brand/adaura.svg" alt="AdAura" width={112} height={34} className="sidebar-mark" />
        <nav aria-label="Workspace">
          <ul className="nav-list">
            <li>
              <Link href="/desk" className="nav-item current" aria-current="page">
                Campaign desk
              </Link>
            </li>
            {upcoming.map((item) => (
              <li key={item}>
                <span className="nav-item disabled" aria-disabled="true">
                  {item} <span className="soon">Soon</span>
                </span>
              </li>
            ))}
          </ul>
        </nav>
        <section className="sidebar-accounts" aria-labelledby="accounts-title">
          <h2 id="accounts-title">Ad accounts</h2>
          <p>No Facebook Page connected yet.</p>
        </section>
      </NavDrawer>
      <div className="shell-main">
        <header className="topbar">
          <OrganizationSwitcher hidePersonal afterSelectOrganizationUrl="/desk" />
          <UserButton />
        </header>
        <main className="workspace-body">{children}</main>
      </div>
    </div>
  );
}

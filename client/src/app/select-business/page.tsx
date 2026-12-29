import { TaskChooseOrganization } from "@clerk/nextjs";
import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountShell } from "@/features/identity/account-shell";
import { BusinessShowcase } from "@/features/identity/business-showcase";
import { clerkFormAppearance } from "@/features/identity/clerk-appearance";
import { clerkConfigured } from "@/features/identity/clerk-config";
import { isNewcomer } from "@/server/newcomer";

export const metadata: Metadata = { title: "Choose a business" };

/**
 * Clerk's choose-organization session task, for people who have a business or an invitation. Somebody new
 * goes to the three-step setup, which creates their business (D75).
 */
export default async function SelectBusinessPage() {
  if (clerkConfigured()) {
    const { userId } = await auth({ treatPendingAsSignedOut: false });
    if (userId && (await isNewcomer(userId))) redirect("/onboarding");
  }
  return (
    <AccountShell
      title="Choose your business"
      lead="Create a business, or open one you have been invited to. You can switch between businesses at any time."
      aside={<BusinessShowcase />}
    >
      <TaskChooseOrganization appearance={clerkFormAppearance} redirectUrlComplete="/onboarding" />
    </AccountShell>
  );
}

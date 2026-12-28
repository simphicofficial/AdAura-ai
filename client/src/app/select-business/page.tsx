import { TaskChooseOrganization } from "@clerk/nextjs";
import type { Metadata } from "next";
import { AccountShell } from "@/features/identity/account-shell";
import { BusinessShowcase } from "@/features/identity/business-showcase";
import { clerkFormAppearance } from "@/features/identity/clerk-appearance";

export const metadata: Metadata = { title: "Choose a business" };

/** Clerk's choose-organization session task: a new user creates or picks a business here. */
export default function SelectBusinessPage() {
  return (
    <AccountShell
      title="Choose your business"
      lead="Create a business, or open one you have been invited to. You can switch between businesses at any time."
      step="business"
      aside={<BusinessShowcase />}
    >
      <TaskChooseOrganization appearance={clerkFormAppearance} redirectUrlComplete="/desk" />
    </AccountShell>
  );
}

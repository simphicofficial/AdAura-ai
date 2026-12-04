import { TaskChooseOrganization } from "@clerk/nextjs";
import type { Metadata } from "next";
import { AuthShell } from "@/features/identity/auth-shell";
import { clerkFormAppearance } from "@/features/identity/clerk-appearance";

export const metadata: Metadata = { title: "Choose a business" };

/** Clerk's choose-organization session task: a new user creates or picks a business here. */
export default function SelectBusinessPage() {
  return (
    <AuthShell
      eyebrow="One more step"
      title="Choose your business."
      lead="Each business has its own team, brand and campaigns. You can switch later."
    >
      <TaskChooseOrganization appearance={clerkFormAppearance} redirectUrlComplete="/desk" />
    </AuthShell>
  );
}

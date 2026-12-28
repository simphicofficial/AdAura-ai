import { auth } from "@clerk/nextjs/server";
import type { ReactNode } from "react";
import { Toaster } from "@/components/app/toast";
import { CampaignMemberProvider } from "@/features/campaigns/campaign-member";
import "./campaigns.css";
import "./header.css";
import "./brief.css";
import "./plan.css";
import "./studio.css";
import "./review.css";
import "./publish.css";
import "./list.css";

export default async function CampaignLayout({ children }: { children: ReactNode }) {
  const { userId, orgId } = await auth();
  return (
    <div className="campaign-workspace">
      <CampaignMemberProvider userId={userId} orgId={orgId}>
        {children}
      </CampaignMemberProvider>
      <Toaster />
    </div>
  );
}

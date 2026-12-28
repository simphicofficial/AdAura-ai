"use client";

import { type ReactNode, useMemo } from "react";
import { CampaignMember } from "./campaign-local";

/** Gives the campaign screens the signed-in member and business from the server. */
export function CampaignMemberProvider({ userId, orgId, children }: { userId?: string | null; orgId?: string | null; children: ReactNode }) {
  const member = useMemo(() => ({ userId, orgId }), [userId, orgId]);
  return <CampaignMember.Provider value={member}>{children}</CampaignMember.Provider>;
}

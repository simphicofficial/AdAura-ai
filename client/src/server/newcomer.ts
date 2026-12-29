import "server-only";

import { clerkClient } from "@clerk/nextjs/server";
import { cache } from "react";

/**
 * Nobody to join yet: no business and no invitation. Such a person sets up their own business; everyone
 * else chooses one. When Clerk cannot say, they choose too, because that screen can also create a business.
 */
export const isNewcomer = cache(async (userId: string): Promise<boolean> => {
  try {
    const { users } = await clerkClient();
    const [memberships, invitations] = await Promise.all([
      users.getOrganizationMembershipList({ userId, limit: 1 }),
      users.getOrganizationInvitationList({ userId, status: "pending", limit: 1 }),
    ]);
    return memberships.totalCount === 0 && invitations.totalCount === 0;
  } catch {
    return false;
  }
});

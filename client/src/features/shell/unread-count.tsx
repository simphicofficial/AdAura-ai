import { CountBadge } from "@/components/app/nav";
import { getWorkspace } from "./workspace";

/** The member's unread notifications, beside Inbox in the sidebar. */
export async function UnreadCount() {
  return <CountBadge count={(await getWorkspace())?.unread_notifications ?? 0} />;
}

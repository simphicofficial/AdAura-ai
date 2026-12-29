import type { Metadata } from "next";
import { PageTitle } from "@/components/app/page";
import { WorkspaceProblem } from "@/features/identity/membership-pending";
import { routeFailure } from "@/features/identity/route-failure";
import { NotificationList } from "@/features/notifications/notification-list";
import { INBOX_SIZE, toNotices } from "@/features/notifications/notices";
import { getAuthorizedApiClient, toFailure } from "@/server/api";
import "./inbox.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inbox" };

const title = <PageTitle className="mb-6">Inbox</PageTitle>;

export default async function NotificationsPage() {
  let found, business;
  try {
    const client = await getAuthorizedApiClient();
    [found, business] = await Promise.all([
      client.GET("/v1/notifications", { params: { query: { limit: INBOX_SIZE } } }),
      client.GET("/v1/business"),
    ]);
  } catch {
    return (
      <>
        {title}
        <WorkspaceProblem code="api_unavailable" />
      </>
    );
  }
  if (!found.data) {
    return (
      <>
        {title}
        {routeFailure(toFailure(found.response.status, found.error))}
      </>
    );
  }
  return <NotificationList notices={toNotices(found.data.notifications, business.data?.timezone ?? "Asia/Karachi")} />;
}

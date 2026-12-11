import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page";
import { NotificationList } from "@/features/notifications/notification-list";
import { PreviewNotice } from "@/features/preview/preview-notice";
import { notices } from "@/features/preview/sample";

export const metadata: Metadata = { title: "Notifications" };

export default function NotificationsPage() {
  return (
    <>
      <PageHeader title="Notifications" description="Approvals waiting for you, finished work, and changes in results, accounts and billing." />
      <PreviewNotice />
      <NotificationList initial={notices} />
    </>
  );
}

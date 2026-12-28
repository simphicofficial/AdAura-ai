import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page";
import { NotificationList } from "@/features/notifications/notification-list";
import { PreviewNotice } from "@/features/preview/preview-notice";
import { notices } from "@/features/preview/sample";

export const metadata: Metadata = { title: "Notifications" };

export default function NotificationsPage() {
  return (
    <>
      <PageHeader eyebrow="Marketing workspace" title={<>Your <em>inbox.</em></>} actions={<PreviewNotice className="mb-0" />} />
      <NotificationList initial={notices} />
    </>
  );
}

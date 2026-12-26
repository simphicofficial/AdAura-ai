import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHeader } from "@/components/app/page";
import { EmailChoices } from "@/features/notifications/email-choices";
import { NotificationList } from "@/features/notifications/notification-list";
import { PreviewNotice } from "@/features/preview/preview-notice";
import { notices } from "@/features/preview/sample";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Notifications" };

export default function NotificationsPage() {
  return (
    <>
      <PageHeader title="Notifications" actions={<PreviewNotice className="mb-0" />} />
      <NotificationList
        initial={notices}
        emailChoices={
          <Suspense fallback={null}>
            <EmailChoices />
          </Suspense>
        }
      />
    </>
  );
}

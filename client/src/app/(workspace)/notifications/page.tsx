import type { Metadata } from "next";
import { Suspense } from "react";
import { EmailChoices } from "@/features/notifications/email-choices";
import { NotificationList } from "@/features/notifications/notification-list";
import "./inbox.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inbox" };

export default function NotificationsPage() {
  return (
    <>
      <NotificationList />
      <Suspense fallback={null}>
        <EmailChoices />
      </Suspense>
    </>
  );
}

import type { Metadata } from "next";
import { NotificationList } from "@/features/notifications/notification-list";
import "./inbox.css";

export const metadata: Metadata = { title: "Inbox" };

export default function NotificationsPage() {
  return <NotificationList />;
}

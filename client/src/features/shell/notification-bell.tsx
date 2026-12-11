import Link from "next/link";
import { BellIcon } from "@/components/icons";
import { notices } from "@/features/preview/sample";

/** The top-bar link to notifications with the unread count. The count is sample data until notifications are wired. */
export function NotificationBell() {
  const unread = notices.filter((n) => n.unread).length;
  return (
    <Link
      href="/notifications"
      aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      className="relative grid size-10 place-items-center rounded-xl bg-card hover:bg-white"
    >
      <BellIcon className="size-5" />
      {unread > 0 && (
        <span aria-hidden="true" className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-sun px-1 text-[0.6875rem] font-bold ring-2 ring-background">
          {unread}
        </span>
      )}
    </Link>
  );
}

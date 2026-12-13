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
      className="relative grid size-[38px] shrink-0 place-items-center rounded-lg bg-card text-foreground shadow-[inset_0_0_0_1px_var(--border)] hover:bg-surface-sunken"
    >
      <BellIcon className="size-[18px]" />
      {/* Design system icon button: a small rose dot marks unread; the count is in the label and the sidebar. */}
      {unread > 0 && <span aria-hidden="true" className="absolute top-[7px] right-2 size-2 rounded-full bg-rose shadow-[0_0_0_2px_var(--card)]" />}
    </Link>
  );
}

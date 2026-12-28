import type { JSX, SVGProps } from "react";

/**
 * AdAura's own line icons (D48; kept in the Agent OS theme, D50): 24 px grid, 1.75 stroke, round ends.
 * They take the same props as Lucide icons, so either can be used in a component slot.
 * Decorative by default; pass `aria-label` and `aria-hidden={false}` when an icon stands alone.
 */
export type IconProps = SVGProps<SVGSVGElement> & { size?: number | string };
export type AppIcon = (props: IconProps) => JSX.Element;

function make(path: string, name: string): AppIcon {
  const Icon = ({ size = 24, strokeWidth = 1.75, ...props }: IconProps) => (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-icon={name}
      {...props}
    >
      <path d={path} />
    </svg>
  );
  Icon.displayName = name;
  return Icon;
}

export const HangerIcon = make("M12 7a2 2 0 1 1 2-2M12 7v2l8.6 6.3a1.4 1.4 0 0 1-.8 2.5H4.2a1.4 1.4 0 0 1-.8-2.5L12 9", "hanger");
export const OccasionIcon = make("M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M14.6 13.2a2.6 2.6 0 1 0 1.9 4.4 3 3 0 0 1-1.9-4.4z", "calendar");
export const SwatchIcon = make("M4 4h6v16H4zM10 8.5l4.6-2.7 3.1 5.3L10 15.5M10 17h10v3H10M7 17h.01", "swatch");
export const TeamIcon = make("M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.8c1.8.7 3 2.4 3.5 5.2", "team");
export const SparkleIcon = make("M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8zM18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z", "sparkle");
export const BriefIcon = make("M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5", "brief");
export const PlanIcon = make("M6 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 17V9a3 3 0 0 1 3-3h7M18 7v8a3 3 0 0 1-3 3H8", "plan");
export const CameraIcon = make("M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "camera");
export const VisualsIcon = make("M8 8h12v12H8zM4 4h12M4 4v12M8 17l3.5-3.5 2.5 2.5 2-2 4 4", "images");
export const ApproveIcon = make("M12 3l2.2 1.6 2.7-.1.8 2.6 2.2 1.6-.9 2.6.9 2.6-2.2 1.6-.8 2.6-2.7-.1L12 21l-2.2-1.6-2.7.1-.8-2.6-2.2-1.6.9-2.6-.9-2.6 2.2-1.6.8-2.6 2.7.1zM8.6 12.2l2.3 2.3 4.6-4.7", "seal");
export const PublishIcon = make("M3 10v4h3l7 4V6l-7 4zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11", "megaphone");
export const BudgetIcon = make("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM14.8 9.3A3 3 0 0 0 12 8c-1.7 0-3 .9-3 2s1.3 1.6 3 2 3 .9 3 2-1.3 2-3 2a3 3 0 0 1-2.8-1.3M12 6v2M12 16v2", "coin");
export const BellIcon = make("M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0", "bell");
export const SearchIcon = make("M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.6-3.6", "search");
export const PlusIcon = make("M12 5v14M5 12h14", "plus");
export const ArrowIcon = make("M5 12h14M13 6l6 6-6 6", "arrow");
export const BackIcon = make("M19 12H5M11 6l-6 6 6 6", "back");
export const CheckIcon = make("M5 12.5l4.5 4.5L19 7", "check");
export const TimingIcon = make("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2", "clock");
export const RegionIcon = make("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.4 2.7 3.5 5.7 3.5 9s-1.1 6.3-3.5 9c-2.4-2.7-3.5-5.7-3.5-9s1.1-6.3 3.5-9z", "globe");
export const WebsiteIcon = make("M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1", "link");
export const HashtagIcon = make("M5 9h15M4 15h15M10 3L8 21M16 3l-2 18", "hash");
export const ObjectiveIcon = make("M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01", "target");
export const LockIcon = make("M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3", "lock");
export const FeedbackIcon = make("M4 5h16v11H9l-5 4z", "chat");
export const HistoryIcon = make("M3.5 12a8.5 8.5 0 1 0 2.5-6M3 4v4h4M12 8v4l3 2", "history");
export const ShieldIcon = make("M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6zM8.6 12l2.4 2.4 4.4-4.6", "shield");
export const BusinessIcon = make("M4 9l1.5-5h13L20 9M4 9h16v11H4zM4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M10 20v-5h4v5", "store");
export const ChevronIcon = make("M6 9l6 6 6-6", "chevron");
export const UploadIcon = make("M12 16V4M7 9l5-5 5 5M4 16v4h16v-4", "upload");
export const EditIcon = make("M4 20l4-1 11-11-3-3L5 16zM14 6l3 3", "edit");
export const ConnectionIcon = make("M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01", "signal");
export const BoardIcon = make("M3 4h5v16H3zM10 4h5v10h-5zM17 4h4v13h-4z", "board");
export const ListIcon = make("M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01", "list");
export const SignOutIcon = make("M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10", "logout");
export const WarningIcon = make("M12 4l9 16H3zM12 10v4M12 17h.01", "warning");
export const ChartIcon = make("M4 20V11M10 20V5M16 20v-7M21 20H3", "chart");

export const OverviewIcon = make("M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z", "overview");

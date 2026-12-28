import {
  ArrowLeft, ArrowRight, Bell, CalendarDays, Camera, ChartNoAxesColumn, Check, ChevronDown, CircleCheck, Clock, Crop, FileText, Globe, Hash,
  History, Images, Kanban, Link2, List, Lock, LogOut, type LucideIcon, type LucideProps, Mail, MessageSquare, Pencil, Plus, Rocket, Search, Shirt, ShieldCheck,
  Store, SwatchBook, Target, Upload, Users, Wallet, WandSparkles, Wifi,
} from "lucide-react";
import type { JSX, ReactNode, SVGProps } from "react";

/**
 * The prototype's icons in one place: 24 px grid, 1.75 stroke (2 inside buttons), round ends.
 * `pages/theme.html` names Lucide as the set, so the shared ones are Lucide under AdAura's own names.
 * The settings and billing screens, the overview tile and the warning sign are drawn by the prototype itself.
 * Decorative by default; pass `aria-label` and `aria-hidden={false}` when an icon stands alone.
 */
export type IconProps = SVGProps<SVGSVGElement> & { size?: number | string };
export type AppIcon = (props: IconProps) => JSX.Element;

function named(Lucide: LucideIcon, name: string): AppIcon {
  const Icon = ({ strokeWidth = 1.75, ...props }: IconProps) => <Lucide strokeWidth={strokeWidth} aria-hidden="true" data-icon={name} {...(props as LucideProps)} />;
  Icon.displayName = name;
  return Icon;
}

function make(shape: ReactNode, name: string, weight = 1.7, grid = 24): AppIcon {
  const Icon = ({ size = 24, strokeWidth = weight, ...props }: IconProps) => (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox={`0 0 ${grid} ${grid}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-icon={name}
      {...props}
    >
      {typeof shape === "string" ? <path d={shape} /> : shape}
    </svg>
  );
  Icon.displayName = name;
  return Icon;
}

// Steps of a campaign and the things in it.
export const BriefIcon = named(FileText, "brief");
export const PlanIcon = named(Target, "plan");
export const ObjectiveIcon = named(Target, "target");
export const VisualsIcon = named(Images, "images");
export const HangerIcon = named(Shirt, "product");
export const SparkleIcon = named(WandSparkles, "create");
export const ApproveIcon = named(CircleCheck, "review");
export const PublishIcon = named(Rocket, "publish");
export const CameraIcon = named(Camera, "camera");
export const BudgetIcon = named(Wallet, "budget");
export const TimingIcon = named(Clock, "clock");
export const HashtagIcon = named(Hash, "hash");
export const FeedbackIcon = named(MessageSquare, "chat");

// The business and its workspace.
export const OccasionIcon = named(CalendarDays, "calendar");
export const ChartIcon = named(ChartNoAxesColumn, "chart");
export const SwatchIcon = named(SwatchBook, "swatch");
export const BusinessIcon = named(Store, "store");
export const TeamIcon = named(Users, "team");
export const RegionIcon = named(Globe, "globe");
export const WebsiteIcon = named(Link2, "link");
export const ConnectionIcon = named(Wifi, "signal");
export const BellIcon = named(Bell, "bell");
export const MailIcon = named(Mail, "mail");
export const LockIcon = named(Lock, "lock");
export const ShieldIcon = named(ShieldCheck, "shield");
export const BoardIcon = named(Kanban, "board");
export const ListIcon = named(List, "list");

// Actions.
export const SearchIcon = named(Search, "search");
export const PlusIcon = named(Plus, "plus");
export const ArrowIcon = named(ArrowRight, "arrow");
export const BackIcon = named(ArrowLeft, "back");
export const CheckIcon = named(Check, "check");
export const ChevronIcon = named(ChevronDown, "chevron");
export const UploadIcon = named(Upload, "upload");
export const EditIcon = named(Pencil, "edit");
export const CropIcon = named(Crop, "crop");
export const HistoryIcon = named(History, "history");
export const SignOutIcon = named(LogOut, "logout");

// Drawn by the prototype: `demo.js`, `workspace` pages, `business.js`, `ad-accounts.js`, `billing.js` and `team.js`.
export const OverviewIcon = make("M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z", "overview");
export const MenuIcon = make("M3 6h18M3 12h18M3 18h18", "menu", 1.8);
export const OpenIcon = make("m9 6 6 6-6 6", "open", 1.8);
export const WarningIcon = make("M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v6m0 3v.2", "warning", 1.8);
export const ContactIcon = make("M3 5h18v14H3zM3 6l9 7 9-7", "contact");
export const RegionalIcon = make("M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3c-5 4-5 14 0 18 5-4 5-14 0-18", "regional");
export const AlertsIcon = make("M5 10a7 7 0 0 1 14 0c0 5 2 5 2 7H3c0-2 2-2 2-7M10 20q2 3 4 0", "alerts");
export const AccessIcon = make("M12 2 3 6v5c0 6 5 9 9 11 4-2 9-5 9-11V6zM8 12l3 3 5-6", "access");
export const FacebookIcon = make(
  <path fill="currentColor" stroke="none" d="M14.2 22v-9h3l.5-3.5h-3.5V7.3c0-1 .3-1.8 1.9-1.8H18V2.3a24 24 0 0 0-2.8-.2c-2.9 0-4.9 1.8-4.9 5v2.4H7V13h3.3v9z" />,
  "facebook",
  1.8,
);
export const InstagramIcon = make(
  <>
    <rect x="3" y="3" width="18" height="18" rx="5" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="17.4" cy="6.7" r=".75" fill="currentColor" />
  </>,
  "instagram",
  1.8,
);
export const SubscriptionIcon = make(
  <>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="M3 9h18M7 15h4" />
  </>,
  "subscription",
);
export const CreditsIcon = make("m14 2-11 12h8l-1 8 11-12h-8z", "credits");
export const PaymentsIcon = make("M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21zM9 8h6M9 12h4", "payments");
export const PlansIcon = make("m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5", "plans");
const eye = "M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0";
export const EyeIcon = make(eye, "eye");
export const EyeOffIcon = make(`${eye}M3 3L21 21`, "eye-off");
/** The three lines of a plan card, and its arrow. */
export const PlanCreditsIcon = make("m13 2-9 12h7l-1 8 10-13h-8z", "plan-credits");
export const PlanCampaignsIcon = make("M3 10v4l16 5V5zM6 15l2 6h4l-2-5M22 10v4", "plan-campaigns");
export const PlanAccountsIcon = make(
  <>
    <rect x="2" y="4" width="20" height="16" rx="3" />
    <circle cx="9" cy="10" r="2" />
    <path d="M5 16q4-5 8 0m2-7h3m-3 4h3" />
  </>,
  "plan-accounts",
);
export const ChooseIcon = make("M4 12h16m-6-6 6 6-6 6", "choose");

// The large signs of `pages/states.html`, on a 32 px grid.
export const DoneSign = make("M6 16l7 7L27 8", "sign-done", 2.2, 32);
export const ProblemSign = make("M16 8v10m0 5v1M16 2a14 14 0 1 0 .01 0", "sign-problem", 2.2, 32);
export const EmptySign = make("M3 8h26v18H3zM3 8l13 10L29 8", "sign-empty", 2.2, 32);
export const LockedSign = make("M6 14h20v15H6zM10 14V9a6 6 0 0 1 12 0v5M16 20v3", "sign-locked", 2.2, 32);
export const CreditsSign = make("M18 2 5 18h9l-1 12 14-17H17z", "sign-credits", 2.2, 32);

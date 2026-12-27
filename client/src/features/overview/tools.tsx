import { Camera, Link2 } from "lucide-react";
import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import { ArrowIcon, OccasionIcon } from "@/components/icons";
import { daysLabel } from "@/features/shared/format";
import { cn } from "@/lib/utils";

type Occasion = { name: string; days_remaining: number };

/** Three shortcuts. The planner one names the next occasion when it is close (FR-038). */
export function OverviewTools({ studioHref, upcoming }: { /** Left out for a Viewer, who cannot add photos. */ studioHref?: string; upcoming?: Occasion }) {
  return (
    <div className={cn("grid gap-4", studioHref ? "@3xl:grid-cols-3" : "@3xl:grid-cols-2")}>
      {studioHref && <Tool href={studioHref} icon={Camera} title="Creative studio" detail="Add a product photo" />}
      {upcoming ? (
        <section aria-labelledby="occasion-title" className="grid">
          <Tool
            href="/occasions"
            icon={OccasionIcon}
            title="Upcoming occasion"
            titleId="occasion-title"
            detail={
              <>
                <span>{upcoming.name}</span> · <span className="font-semibold text-foreground">{daysLabel(upcoming.days_remaining)}</span>
              </>
            }
            label="View calendar"
          />
        </section>
      ) : (
        <Tool href="/occasions" icon={OccasionIcon} title="Campaign planner" detail="Plan your next launch" />
      )}
      <Tool href="/accounts" icon={Link2} title="Ad accounts" detail="Manage connections" />
    </div>
  );
}

function Tool({ href, icon: Icon, title, titleId, detail, label }: {
  href: string;
  icon: ComponentType<{ className?: string }>;
  title: string;
  titleId?: string;
  detail: ReactNode;
  /** The link's accessible name, where the card's text is not it. */
  label?: string;
}) {
  return (
    <div className="relative flex items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-card transition-[border-color,translate] hover:-translate-y-0.5 hover:border-accent-line">
      <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-[13px] bg-seashell text-rusty-spice">
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 id={titleId} className="text-[0.9375rem] font-semibold">
          {title}
        </h2>
        <p className="text-[0.8125rem] text-muted-foreground">{detail}</p>
      </div>
      {/* The link stretches over the whole card. */}
      <Link href={href} aria-label={label ?? title} className="rounded-md text-muted-foreground after:absolute after:inset-0 after:rounded-2xl">
        <ArrowIcon className="size-4 -rotate-45" />
      </Link>
    </div>
  );
}

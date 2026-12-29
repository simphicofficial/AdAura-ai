import { RESUME_SETUP } from "@/features/brand/setup";
import Link from "next/link";
import type { ReactNode } from "react";
import { CheckIcon } from "@/components/icons";
import { Progress } from "@/components/ui/progress";
import { stageFamily } from "@/components/app/sunny";
import { cn } from "@/lib/utils";

type Campaign = { id: string; stage: string };

const afterPlan = ["creative_input", "generating", "content_review", "content_approved"];
const afterImages = ["generating", "content_review", "content_approved"];

function Row({ href, children }: { href?: string; children: ReactNode }) {
  const className = "flex min-h-11 items-center gap-3 text-sm";
  return href ? (
    <Link href={href} className={cn(className, "hover:text-rusty-spice")}>
      {children}
    </Link>
  ) : (
    <div className={className}>{children}</div>
  );
}

/** The setup checklist. Every tick comes from what the business has saved. */
export function GettingStarted({ brandComplete, campaigns, canCreate }: { brandComplete: boolean; campaigns: Campaign[]; canCreate: boolean }) {
  const reached = (stages: string[]) => campaigns.some((c) => stages.includes(c.stage) || stageFamily(c.stage) === "live");
  const newest = campaigns[0] ? `/campaigns/${campaigns[0].id}` : "/campaigns/new";
  const tasks = [
    { name: "Set up your brand", done: brandComplete, href: brandComplete ? "/brand" : RESUME_SETUP },
    { name: "Create a campaign", done: campaigns.length > 0, href: "/campaigns/new" },
    { name: "Approve a campaign plan", done: reached(afterPlan), href: newest },
    { name: "Add product photos", done: reached(afterImages), href: newest },
    { name: "Launch a campaign", done: reached([]), href: newest },
  ];
  const done = tasks.filter((task) => task.done).length;
  // A Viewer follows the progress; only places that already exist are links.
  const open = (href: string) => canCreate || (href !== "/campaigns/new" && href !== RESUME_SETUP);
  return (
    <section aria-labelledby="started-title" className="rounded-[22px] border border-border bg-card p-5 shadow-card">
      <div className="flex items-center justify-between gap-3">
        <h2 id="started-title" className="text-xl font-semibold tracking-tight">
          Getting started
        </h2>
        <span className="text-[0.8125rem] font-medium text-rusty-spice">
          {done} of {tasks.length}
        </span>
      </div>
      <Progress value={(done / tasks.length) * 100} aria-label="Setup progress" className="mt-5 mb-3 h-[5px] bg-bright-snow [&>*]:bg-crimson-carrot" />
      <ul className="divide-y divide-border">
        {tasks.map((task) => (
          <li key={task.name}>
            <Row href={open(task.href) ? task.href : undefined}>
              <span
                aria-hidden="true"
                className={cn("grid size-[18px] place-items-center rounded-full border", task.done ? "border-accent-line bg-seashell text-rusty-spice" : "border-input")}
              >
                {task.done && <CheckIcon className="size-3" />}
              </span>
              <span className="flex-1">{task.name}</span>
              <span className="text-xs text-muted-foreground">{task.done ? "Done" : open(task.href) ? "→" : "To do"}</span>
            </Row>
          </li>
        ))}
      </ul>
    </section>
  );
}

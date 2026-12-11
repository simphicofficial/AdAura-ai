import Link from "next/link";
import { DecisionPanel, Eyebrow, Facts, SectionTitle, StatusBadge } from "@/components/app/page";
import { IconTile } from "@/components/app/sunny";
import { BudgetIcon, HashtagIcon, HistoryIcon, ObjectiveIcon, SparkleIcon, SwatchIcon, TimingIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type { ApprovalOut, CampaignDetail, PlanList, PlanOut } from "@/features/shared/api-types";
import { formatDay, formatMoney, objectiveLabels, PLACEMENT } from "@/features/shared/format";

/** Phase cards cycle through the stage pastels so each phase reads as its own block. */
const phaseTints = ["bg-stage-brief", "bg-stage-approval", "bg-stage-live", "bg-stage-creative"];

/** The expanded plan (FR-025–028): idea, audience and placement, timing, budget, brand context. */
export function PlanView({ campaign, plan }: { campaign: CampaignDetail; plan: PlanOut }) {
  const brief = plan.brief;
  const money = (minor: number) => formatMoney(minor, brief.budget.currency);
  const total = brief.budget.amount_minor || 1;
  return (
    <>
      <Card role="region" aria-labelledby="idea-title" className="overflow-hidden rounded-[1.75rem] bg-panel text-panel-foreground">
        <CardContent className="flex flex-col gap-4 md:flex-row md:items-start md:px-8 md:py-3">
          <div className="min-w-0 flex-1 space-y-3">
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-sun px-3 text-xs font-bold text-foreground">
              <SparkleIcon className="size-3.5" />
              The campaign idea
            </span>
            <h2 id="idea-title" className="text-2xl font-extrabold tracking-tight text-panel-foreground md:text-[2rem]">
              {campaign.name}
            </h2>
            <p className="text-lg leading-snug font-semibold">{brief.key_message}</p>
            <p className="max-w-3xl text-[0.95rem] leading-relaxed text-panel-muted">{brief.rationale}</p>
          </div>
          <Badge variant="secondary" className="self-start bg-white/10 text-white">
            Version {plan.version}
          </Badge>
        </CardContent>
      </Card>

      <div className="grid items-stretch gap-6 lg:grid-cols-3">
        <Card role="region" aria-labelledby="audience-title">
          <CardHeader className="flex items-center gap-3">
            <IconTile icon={ObjectiveIcon} tone="brief" />
            <SectionTitle id="audience-title">Audience and placement</SectionTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Eyebrow>Campaign objective</Eyebrow>
              <p className="mt-1 text-[1.375rem] font-extrabold">{objectiveLabels[brief.objective] ?? brief.objective}</p>
            </div>
            <Facts
              items={[
                { label: "Audience", value: brief.audience },
                { label: "Tone", value: brief.tone },
                { label: "Placement", value: PLACEMENT },
              ]}
            />
            <p className="text-xs text-muted-foreground">Only Facebook Feed single-image ads are planned in this release.</p>
          </CardContent>
        </Card>

        <Card role="region" aria-labelledby="timing-title">
          <CardHeader className="flex items-center gap-3">
            <IconTile icon={TimingIcon} tone="creative" />
            <SectionTitle id="timing-title">Timing and narrative</SectionTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Eyebrow>
              {formatDay(brief.starts_on)} – {formatDay(brief.ends_on)} · {brief.days} days
            </Eyebrow>
            {brief.occasion && (
              <p className="text-sm">
                Built around <strong className="font-semibold">{brief.occasion.name}</strong> on {formatDay(brief.occasion.date)}.
              </p>
            )}
            <ol className="grid gap-2.5">
              {brief.phases.map((phase, index) => (
                <li key={`${phase.name}-${phase.starts_on}`} className={`rounded-2xl p-3.5 text-sm ${phaseTints[index % phaseTints.length]}`}>
                  <p className="font-bold">
                    {formatDay(phase.starts_on)} · {phase.name}
                  </p>
                  <p className="mt-0.5 text-foreground/75">
                    Until {formatDay(phase.ends_on)}. {phase.ads_per_week} ads per week. {phase.focus}
                  </p>
                </li>
              ))}
            </ol>
            {brief.hashtags.length > 0 && (
              <ul className="flex flex-wrap items-center gap-1.5" aria-label="Hashtags">
                <li aria-hidden="true">
                  <HashtagIcon className="size-4 text-muted-foreground" />
                </li>
                {brief.hashtags.map((tag) => (
                  <li key={tag}>
                    <Badge variant="muted">{tag}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <DecisionPanel aria-labelledby="budget-title">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-sun text-foreground" aria-hidden="true">
              <BudgetIcon className="size-[1.15rem]" />
            </span>
            <h2 id="budget-title" className="text-[1.0625rem] font-extrabold">
              Budget
            </h2>
          </div>
          <div>
            <Eyebrow className="text-panel-muted">
              Total planned spend · {brief.budget.kind === "daily" ? "daily budget" : "lifetime budget"}
            </Eyebrow>
            <p className="mt-1 font-heading text-4xl font-extrabold tracking-tight tabular-nums">{money(brief.budget.amount_minor)}</p>
          </div>
          <ul className="grid gap-3">
            {brief.phases.map((phase) => (
              <li key={`${phase.name}-budget`} className="grid gap-1.5 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-panel-muted">{phase.name}</span>
                  <span className="font-medium tabular-nums">{money(phase.allocation_minor)}</span>
                </div>
                <span className="h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
                  <span className="block h-full rounded-full bg-sun" style={{ width: `${Math.min(100, (phase.allocation_minor / total) * 100)}%` }} />
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-auto border-t border-panel-border pt-3 text-xs text-panel-muted">
            A proposal for the planned Meta campaign. Nothing is spent until you publish.
          </p>
        </DecisionPanel>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <section aria-label="Brand context" className="flex items-start gap-3 rounded-2xl bg-stage-brief px-5 py-4 text-sm text-foreground/80">
          <SwatchIcon className="mt-0.5 size-5 shrink-0 text-stage-brief-ink" />
          <p>
            <strong className="font-semibold text-foreground">Brand context attached.</strong> Brand version v{campaign.brand_version} informed
            this plan.
          </p>
        </section>
        <section aria-label="Your next step" className="flex items-start gap-3 rounded-2xl bg-sun-soft px-5 py-4 text-sm text-foreground/80">
          <SparkleIcon className="mt-0.5 size-5 shrink-0" />
          <p>
            <strong className="font-semibold text-foreground">Your next step.</strong> Approve this plan, then add product images
            {campaign.presentation_mode === "on_model" ? " and choose a model and fitting" : ""}. Publishing needs a separate approval.
          </p>
        </section>
      </div>
    </>
  );
}

const decisionLabel = (d: ApprovalOut) =>
  d.decision === "approved" ? (d.standing ? "Approved" : "Approval withdrawn") : "Changes requested";

/** Every version and every G1 decision, newest first (FR-030). */
export function PlanHistory({ campaignId, plans, shown }: { campaignId: string; plans: PlanList; shown: number }) {
  const decisions = plans.decisions.filter((d) => d.gate === "g1");
  return (
    <Card role="region" aria-labelledby="history-title">
      <CardHeader className="flex items-center gap-3">
        <IconTile icon={HistoryIcon} />
        <SectionTitle id="history-title">Plan history</SectionTitle>
      </CardHeader>
      <CardContent>
        <ol className="divide-y">
          {plans.versions.map((version) => (
            <li key={version.id} className="grid gap-2 py-3 text-sm first:pt-0 last:pb-0">
              <div>
                {version.version === shown ? (
                  <strong className="font-semibold">Version {version.version} (shown)</strong>
                ) : (
                  <Link className="font-bold text-foreground underline underline-offset-2" href={`/campaigns/${campaignId}/plan?version=${version.version}`}>
                    Version {version.version}
                  </Link>
                )}
                <span className="text-muted-foreground">
                  {" "}
                  · {version.source === "edit" ? "edited" : "drafted"} {formatDay(version.created_at)}
                </span>
              </div>
              <ul className="grid gap-1.5">
                {decisions
                  .filter((d) => d.target_version === version.version)
                  .map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-2 text-muted-foreground">
                      <StatusBadge status={d.decision}>{decisionLabel(d)}</StatusBadge>
                      <span>
                        by {d.role_at_decision} on {formatDay(d.decided_at)}
                        {d.feedback && <span> · “{d.feedback}”</span>}
                      </span>
                    </li>
                  ))}
              </ul>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

import { TimingIcon } from "@/components/icons";
import { FormMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/features/shared/format";
import { coversEveryDay, dayCount, fitPhases, type PhaseSpan } from "./split";

/** What the edited dates and budget come to, whether the phases match them, and one button to make them match. */
export function PlanTotals({
  startsOn,
  endsOn,
  amountMinor,
  daily,
  currency,
  phases,
  onFit,
}: {
  startsOn: string;
  endsOn: string;
  /** The budget as typed: for the whole campaign, or per day. */
  amountMinor: number;
  daily: boolean;
  currency: string;
  phases: PhaseSpan[];
  onFit: (totalMinor: number) => void;
}) {
  const days = dayCount(startsOn, endsOn);
  const total = amountMinor * (daily ? days : 1);
  const left = total - phases.reduce((sum, phase) => sum + phase.allocation_minor, 0);
  const money = (minor: number) => formatMoney(minor, currency);

  const problems: string[] = [];
  if (!days) problems.push("Choose an end date on or after the start date.");
  else if (days < phases.length) problems.push(`${phases.length} phases need at least ${phases.length} campaign days.`);
  else if (!coversEveryDay(phases, startsOn, endsOn)) problems.push("The phases do not cover every campaign day.");
  if (!amountMinor) problems.push("Enter a budget.");
  else if (days && left > 0) problems.push(`${money(left)} is not in a phase yet.`);
  else if (days && left < 0) problems.push(`The phases hold ${money(-left)} too much.`);

  return (
    <div className="grid gap-3 rounded-2xl bg-seashell/60 p-4">
      <div role="status" className="grid gap-3">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
          <div>
            <p className="text-[13px] text-muted-foreground">Planned spend</p>
            <p className="text-2xl font-semibold tracking-tight tabular-nums">{money(total)}</p>
          </div>
          <p className="text-[13px] text-muted-foreground">
            {days} {days === 1 ? "day" : "days"} · {phases.length} {phases.length === 1 ? "phase" : "phases"}
          </p>
        </div>
        <FormMessage tone={problems.length ? "warning" : "success"} className="py-2.5">
          {problems.length ? problems.map((problem) => <p key={problem}>{problem}</p>) : "Every day and the whole budget are covered."}
        </FormMessage>
      </div>
      {problems.length > 0 && (
        <Button
          type="button"
          variant="outline"
          className="justify-self-start max-sm:w-full"
          disabled={!fitPhases(phases, startsOn, endsOn, total)}
          onClick={() => onFit(total)}
        >
          <TimingIcon />
          Fit phases to dates and budget
        </Button>
      )}
    </div>
  );
}

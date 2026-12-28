import { CheckIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

export type OnboardingStep = "account" | "business" | "brand";

const steps: { id: OnboardingStep; label: string; detail: string }[] = [
  { id: "account", label: "Your account", detail: "Email and password" },
  { id: "business", label: "Your business", detail: "Team workspace" },
  { id: "brand", label: "Brand profile", detail: "Inside the workspace" },
];

/** Where a new merchant is in setting up: account, business, brand profile. */
export function OnboardingProgress({ current, urdu = false }: { current: OnboardingStep; urdu?: boolean }) {
  const labels = urdu ? [
    { id: "account", label: "Aap ka account", detail: "Email aur password" },
    { id: "business", label: "Aap ka business", detail: "Team ka workspace" },
    { id: "brand", label: "Brand profile", detail: "Workspace mein" },
  ] : steps;
  const currentIndex = steps.findIndex((item) => item.id === current);
  return (
    <nav className="mb-8" aria-label="Setup progress">
      <ol className="grid grid-cols-3 gap-2">
        {labels.map((item, index) => {
          const state = index < currentIndex ? "done" : index === currentIndex ? "current" : "next";
          return (
            <li
              key={item.id}
              aria-current={state === "current" ? "step" : undefined}
              className={cn(
                "flex flex-col gap-2 border-t-[3px] pt-3",
                state === "done" && "border-foreground",
                state === "current" && "border-violet",
                state === "next" && "border-border",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-6 place-items-center rounded-full text-xs font-semibold",
                  state === "done" && "bg-violet text-white",
                  state === "current" && "bg-sun text-foreground ring-4 ring-violet/15",
                  state === "next" && "bg-card text-muted-foreground ring-1 ring-border",
                )}
              >
                {state === "done" ? <CheckIcon className="size-3.5" /> : index + 1}
              </span>
              <span className="grid gap-0.5">
                <span className={cn("text-sm font-bold", state === "next" && "text-muted-foreground")}>{item.label}</span>
                <span className="hidden text-xs text-muted-foreground sm:block">{state === "done" ? "Done" : item.detail}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

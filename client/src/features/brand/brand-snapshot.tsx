import Link from "next/link";
import { WarningIcon } from "@/components/icons";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { components } from "@/server/api-schema";
import { labelOf, type BrandStep } from "./fields";

type Brand = components["schemas"]["BrandResponse"];

const languages: Record<string, string> = { english: "English", urdu: "Urdu", roman_urdu: "Roman Urdu" };
const treatments: Record<string, string> = { lifestyle: "Lifestyle", studio: "Studio", promotional: "Promotional" };

/** The brand at a glance: identity, completeness, the creative defaults and a section index. */
export function BrandSnapshot({ profile, steps }: { profile: Brand; steps: BrandStep[] }) {
  const f = profile.fields;
  const accent = f.accent_color && /^#[0-9a-f]{6}$/i.test(f.accent_color) ? f.accent_color : null;
  const total = steps.flatMap((s) => s.fields).filter((field) => field.name !== "accent_color").length;
  const done = total - profile.missing_fields.length;
  const name = f.brand_name || "Your brand";

  const facts = [
    { label: "Voice", value: f.brand_voice },
    { label: "Copy language", value: f.copy_language ? languages[f.copy_language] ?? f.copy_language : null },
    { label: "Visual treatment", value: f.visual_treatment ? treatments[f.visual_treatment] ?? f.visual_treatment : null },
    { label: "Monthly budget", value: f.monthly_budget ? Number(f.monthly_budget).toLocaleString("en") : null },
  ];

  return (
    <aside aria-labelledby="summary-title" className="grid gap-4 xl:sticky xl:top-24">
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
        <div
          className="relative h-28 bg-panel"
          style={accent ? { background: `linear-gradient(135deg, ${accent}, color-mix(in srgb, ${accent} 55%, #1d1b1f))` } : undefined}
          aria-hidden="true"
        >
          <span className="absolute top-4 right-4 flex gap-1.5">
            {["bg-sun", "bg-stage-approval", "bg-stage-brief", "bg-stage-live"].map((tint) => (
              <span key={tint} className={cn("size-4 rounded-full ring-2 ring-white/40", tint)} />
            ))}
          </span>
        </div>
        <div className="-mt-9 grid gap-4 px-5 pb-5">
          <span
            className="relative z-[1] grid size-16 place-items-center rounded-2xl border-4 border-card bg-sun text-2xl font-extrabold text-foreground shadow-card"
            aria-hidden="true"
          >
            {name.slice(0, 1).toUpperCase()}
          </span>
          <div className="space-y-1.5">
            <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">Brand snapshot</p>
            <h2 id="summary-title" className="text-xl leading-tight font-extrabold">
              {name}
            </h2>
            <div className="flex flex-wrap gap-1.5">
              <Chip>{f.fashion_category || "Category not set"}</Chip>
              {f.primary_market && <Chip tone="brief">{f.primary_market}</Chip>}
            </div>
          </div>
          {f.target_audience && <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">{f.target_audience}</p>}

          <div className="grid gap-2 rounded-2xl border border-border bg-muted/70 p-3.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-bold">Profile completeness</span>
              <span className="font-extrabold tabular-nums">
                {done}/{total}
              </span>
            </div>
            <Progress value={(done / total) * 100} className="h-2.5 bg-card [&>*]:bg-foreground" aria-label={`${done} of ${total} details filled in`} />
          </div>

          <dl className="grid grid-cols-2 gap-2">
            {facts.map((fact) => (
              <div key={fact.label} className="min-w-0 rounded-xl border border-border px-3 py-2.5">
                <dt className="truncate text-[0.7rem] font-bold tracking-wide text-muted-foreground uppercase">{fact.label}</dt>
                <dd className={cn("mt-0.5 truncate text-sm font-bold", !fact.value && "font-medium text-muted-foreground")}>{fact.value ?? "Not set"}</dd>
              </div>
            ))}
          </dl>

          <div className="flex items-center gap-3 rounded-xl border border-border px-3 py-2.5">
            <span className="size-8 shrink-0 rounded-lg shadow-xs ring-1 ring-black/10" style={{ background: accent ?? "var(--muted)" }} aria-hidden="true" />
            <div className="min-w-0 text-sm">
              <p className="text-[0.7rem] font-bold tracking-wide text-muted-foreground uppercase">Accent colour</p>
              <p className="font-mono font-bold">{accent ? accent.toUpperCase() : "Default"}</p>
            </div>
            <span className="ml-auto rounded-full bg-muted px-2.5 py-1 text-xs font-bold text-muted-foreground">
              {profile.version === 0 ? "Not saved" : `v${profile.version}`}
            </span>
          </div>

          {profile.missing_fields.length > 0 && (
            <p className="flex items-start gap-2 rounded-xl bg-warning-soft px-3.5 py-3 text-sm font-medium text-warning">
              <WarningIcon className="mt-0.5 size-4 shrink-0" />
              Still needed: {profile.missing_fields.map(labelOf).join(", ")}.
            </p>
          )}
        </div>
      </section>

      <nav aria-label="Brand profile sections" className="hidden rounded-2xl border border-border bg-card p-2 shadow-card xl:block">
        {steps.map((step) => (
          <Link
            key={step.id}
            href={`#section-${step.id}`}
            className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted-foreground transition-colors hover:bg-sun-soft hover:text-foreground"
          >
            <span className="grid size-6 place-items-center rounded-full bg-muted text-xs font-extrabold text-foreground">{step.id}</span>
            {step.title}
          </Link>
        ))}
      </nav>
      <p className="px-1 text-xs text-muted-foreground">
        Changes apply to campaigns created afterwards. Earlier campaigns keep the brand details they started with.
      </p>
    </aside>
  );
}

function Chip({ children, tone }: { children: React.ReactNode; tone?: "brief" }) {
  return (
    <span
      className={cn(
        "inline-flex h-7 max-w-full items-center truncate rounded-full px-3 text-xs font-bold",
        tone === "brief" ? "bg-stage-brief text-stage-brief-ink" : "bg-muted text-foreground",
      )}
    >
      {children}
    </span>
  );
}

// Development-only design showcase (frontend TODO 1.4). It answers 404 in a production build.
// All text here is sample content; nothing calls the API.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Layouts } from "./layouts";
import { Primitives } from "./primitives";
import { States } from "./states";
import { Tasks } from "./tasks";

export const metadata: Metadata = { title: "Design system", robots: { index: false } };

const colors = [
  ["Onyx", "#16161A", "bg-onyx", "Text and primary buttons"],
  ["Rusty Spice", "#B83D12", "bg-rusty-spice", "Links and alerts"],
  ["Crimson Carrot", "#F2500F", "bg-crimson-carrot", "Selection, focus and charts"],
  ["Seashell", "#FFF2EB", "bg-seashell", "Selected surfaces"],
  ["Bright Snow", "#F6F6F7", "bg-bright-snow", "Page background"],
  ["White", "#FFFFFF", "bg-card", "Cards and fields"],
] as const;

const radii = [
  ["rounded-xs", "6"],
  ["rounded-sm", "9"],
  ["rounded-md", "11"],
  ["rounded-lg", "12"],
  ["rounded-xl", "16"],
  ["rounded-2xl", "22"],
  ["rounded-pill", "40"],
] as const;

const spacing = [
  ["w-2", "8"],
  ["w-3", "12"],
  ["w-4", "16"],
  ["w-6", "24"],
  ["w-8", "32"],
  ["w-14", "56"],
] as const;

function Section({ title, children }: Readonly<{ title: string; children: React.ReactNode }>) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-[19px] leading-[26px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export default function DesignSystemPage() {
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <main className="mx-auto flex max-w-[1500px] flex-col gap-10 px-4 py-9 sm:px-gutter">
      <header className="flex flex-col gap-2">
        <h1 className="text-[32px] leading-[1.15] font-semibold sm:text-[40px]">
          The AdAura <em className="display-accent">design system</em>
        </h1>
        <p className="text-sm text-muted-foreground">Development preview. Sample content only.</p>
      </header>

      <Section title="Colour">
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {colors.map(([name, hex, className, use]) => (
            <li key={name} className="flex flex-col gap-1 text-sm">
              <span className={`${className} h-24 rounded-xl shadow-[inset_0_0_0_1px_var(--border)]`} />
              <span className="pt-1 font-semibold">{name}</span>
              <span className="text-muted-foreground tabular-nums">{hex}</span>
              <span className="text-muted-foreground">{use}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Type">
        <Card className="gap-4 px-6">
          <p className="text-[33px] leading-10 font-semibold tracking-tight">Hero, 33</p>
          <p className="text-[30px] leading-9 font-semibold tracking-tight">Page title, 30</p>
          <p className="text-[28px] leading-8 font-semibold tabular-nums">PKR 27,804</p>
          <p className="text-[19px] leading-[26px] font-semibold">Section title, 19</p>
          <p className="text-sm leading-[21px]">Body text is 14 on a 21 line. Labels never go below 12.</p>
          <p className="text-sm text-muted-foreground">Supporting text uses the same size in grey.</p>
          <p className="text-sm">
            <a href="#top" className="font-semibold text-rusty-spice underline-offset-4 hover:underline">
              A link in rusty spice
            </a>
          </p>
          <h3 className="text-2xl font-semibold">
            Eid ul-Adha unstitched lawn collection with an unusually long campaign name that has to wrap
          </h3>
          <p lang="ur" dir="rtl" className="text-xl">
            ہر لمحہ، کچھ خاص
          </p>
        </Card>
      </Section>

      <Section title="Radius and elevation">
        <ul className="flex flex-wrap gap-4">
          {radii.map(([className, px]) => (
            <li key={className} className={`${className} grid size-24 place-items-center bg-card text-sm shadow-card`}>
              {px} px
            </li>
          ))}
          <li className="grid size-24 place-items-center rounded-2xl bg-card text-sm shadow-pop">pop</li>
        </ul>
      </Section>

      <Section title="Spacing">
        <ul className="flex flex-col gap-2">
          {spacing.map(([width, px]) => (
            <li key={width} className="flex items-center gap-3 text-sm tabular-nums">
              <span className={`${width} h-3 rounded-xs bg-crimson-carrot`} />
              {px} px
            </li>
          ))}
        </ul>
      </Section>

      <Primitives />

      <Section title="Layout and data">
        <Layouts />
      </Section>

      <Section title="Feedback states">
        <States />
      </Section>

      <Section title="Task progress">
        <Tasks />
      </Section>

      <Section title="Dark panels">
        <div className="bg-aura aura-glow rounded-2xl p-6">
          <p className="text-lg font-semibold">A hero panel</p>
          <p className="text-sm text-panel-muted">Onyx into rusty spice, with a soft crimson glow.</p>
        </div>
        <div className="rounded-2xl bg-onyx bg-panel p-6 text-panel-foreground">
          <p className="text-lg font-semibold">A decision panel</p>
          <p className="pb-4 text-sm text-panel-muted">Onyx with a crimson corner.</p>
          <div className="flex flex-wrap gap-3">
            <Button variant="inverse">Approve</Button>
            <Button variant="panel-outline">Ask for changes</Button>
          </div>
        </div>
      </Section>
    </main>
  );
}

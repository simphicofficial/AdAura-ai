// Sample content for the Phase 3 layout and data components. Nothing here calls the API.
import { ChartCard } from "@/components/app/chart-card";
import { MetricStrip, Pagination } from "@/components/app/data";
import { Columns, Crumbs, PageContainer, SectionHeading, StickyPanel } from "@/components/app/layout";
import { CountBadge, CreditsCard, NavLabel, NavLink, SwitcherButton, UserRow } from "@/components/app/nav";
import { Eyebrow, Facts, PageTitle } from "@/components/app/page";
import { StepThread } from "@/components/app/sunny";
import { SectionCard } from "@/components/app/surface";
import { RowAction, TableCard, TableFoot, TableTitleBar, ToolbarSearch, TableToolbar, tableClass, tdClass, thClass, trClass } from "@/components/ds/table";
import { BellIcon, BudgetIcon, ChartIcon, HangerIcon, OccasionIcon, SwatchIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const steps = [
  { key: "brief", title: "Campaign brief", state: "done" },
  { key: "planning", title: "Plan", state: "done" },
  { key: "plan_review", title: "Approve the plan", state: "current" },
  { key: "creative_input", title: "Creative inputs", state: "upcoming" },
  { key: "content_review", title: "Approve the content", state: "upcoming" },
  { key: "publish", title: "Publish", state: "upcoming" },
];

const rows = [
  { name: "Winter wedding edit", product: "Embroidered chiffon suits", status: "Needs approval", variant: "secondary", dot: "crimson", budget: "$720" },
  { name: "Autumn edit, Emerald with an unusually long campaign name", product: "Embroidered chiffon", status: "Live", variant: "default", dot: "crimson", budget: "$240" },
  { name: "Everyday elegance", product: "Lawn suits", status: "Draft", variant: "muted", dot: "onyx", budget: "Not set" },
] as const;

export function Layouts() {
  return (
    <section aria-label="Layout and data samples" className="pill-buttons grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="flex flex-col gap-4 rounded-2xl p-3">
        <NavLabel>Workspace</NavLabel>
        <SwitcherButton name="Noor Threads" />
        <nav aria-label="Sample" className="flex flex-col gap-1">
          <NavLink href="#top" label="Campaign desk" icon={HangerIcon} current />
          <NavLink href="#top" label="Notifications" icon={BellIcon} badge={<CountBadge count={3} />} />
          <NavLink href="#top" label="Performance" icon={ChartIcon} />
          <NavLink href="#top" label="Occasion calendar" icon={OccasionIcon} />
          <NavLink href="#top" label="Brand profile" icon={SwatchIcon} />
        </nav>
        <CreditsCard href="#top" left={166} total={400} plan="Growth plan" />
        <CreditsCard href="#top" left={null} plan="Billing did not load" />
        <UserRow name="Amna Khan" role="Owner" />
      </aside>

      <div className="min-w-0 rounded-2xl bg-card shadow-card">
        <PageContainer>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-col gap-2">
              <Crumbs items={[{ label: "Campaigns", href: "#top" }, { label: "Winter wedding edit" }]} />
              <Eyebrow>Demo workspace</Eyebrow>
              <PageTitle>
                Campaign <em>plan.</em>
              </PageTitle>
            </div>
            <Button>New campaign</Button>
          </div>
          <StepThread steps={steps} label="Sample steps" />
          <MetricStrip
            label="Sample figures"
            items={[
              { label: "Drafts", figure: { value: 0 }, icon: HangerIcon },
              { label: "Planned spend", figure: { value: "$720" }, note: "Daily budget", icon: BudgetIcon },
              { label: "Reach", figure: { value: "18,400", estimated: true }, icon: ChartIcon },
              { label: "Clicks", figure: { value: null, reason: "Not available" }, note: "Nothing published yet" },
            ]}
          />
          <Columns>
            <ChartCard title="Spend by day" titleId="sample-chart" empty>
              {null}
            </ChartCard>
            <StickyPanel>
              <SectionCard title="Audience" titleId="sample-facts">
                <Facts items={[{ label: "Location", value: "Lahore, Karachi" }, { label: "Language", value: "Roman Urdu" }]} />
              </SectionCard>
            </StickyPanel>
          </Columns>
          <Columns ratio="1:1:1">
            {["Brief", "Photos", "Publishing"].map((title) => (
              <SectionCard key={title} title={title} titleId={`sample-${title}`}>
                <p className="text-sm text-muted-foreground">One of three equal columns.</p>
              </SectionCard>
            ))}
          </Columns>
          <SectionHeading title="Campaign library" action={<Button variant="link">View all</Button>} />
          <TableCard aria-labelledby="sample-table">
            <TableTitleBar title="All campaigns" titleId="sample-table" count={3} />
            <TableToolbar>
              <ToolbarSearch action="#top" id="sample-search" label="Search campaigns" placeholder="Search campaigns or products" />
            </TableToolbar>
            <div className="overflow-x-auto">
              <table className={`${tableClass} min-w-[36rem]`}>
                <thead>
                  <tr>
                    <th scope="col" className={thClass}>Campaign</th>
                    <th scope="col" className={`${thClass} w-44`}>Status</th>
                    <th scope="col" className={`${thClass} w-32`}>Budget</th>
                    <th scope="col" className={`${thClass} w-32 text-right`}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.name} className={trClass}>
                      <td className={tdClass}>
                        <span className="block truncate font-semibold">{row.name}</span>
                        <span className="block truncate text-muted-foreground">{row.product}</span>
                      </td>
                      <td className={tdClass}>
                        <Badge variant={row.variant} dot={row.dot}>{row.status}</Badge>
                      </td>
                      <td className={`${tdClass} tabular-nums`}>{row.budget}</td>
                      <td className={`${tdClass} text-right`}>
                        <RowAction href="#top">Open</RowAction>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TableFoot end={<Pagination page={1} pages={3} hrefFor={(page) => `?page=${page}`} />}>3 of 9 campaigns</TableFoot>
          </TableCard>
        </PageContainer>
      </div>
    </section>
  );
}

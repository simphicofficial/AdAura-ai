// Sample content for the Phase 4 feedback states. Nothing here calls the API.
import { OfflineNotice } from "@/components/app/offline-notice";
import { Facts, FormMessage } from "@/components/app/page";
import { CardSkeleton, LoadingRegion, TableSkeleton } from "@/components/app/skeletons";
import { StatePanel, type StateKind } from "@/components/app/state-panel";
import { Button } from "@/components/ui/button";

const panels: { kind: StateKind; title: React.ReactNode; description: string; action?: string; second?: string }[] = [
  { kind: "loading", title: <>Preparing your <em>workspace.</em></>, description: "Setting up your brand profile." },
  { kind: "success", title: <>Plan <em>approved.</em></>, description: "You can now style your products and create ads.", action: "Add photos" },
  { kind: "empty", title: <>No campaigns <em>yet.</em></>, description: "Choose a product and tell us what you want to achieve.", action: "Create campaign" },
  { kind: "warning", title: <>Image quality <em>is low.</em></>, description: "Use a sharper photo with the whole product in frame.", action: "Replace photo" },
  { kind: "error", title: <>Couldn’t draft <em>the plan.</em></>, description: "Check your brief and try again. Nothing was charged.", action: "Retry plan", second: "Open the brief" },
  { kind: "offline", title: <>You’re <em>offline.</em></>, description: "Check your connection before retrying.", action: "Retry connection" },
  { kind: "permission", title: <>You can’t <em>do this.</em></>, description: "Only the Owner can publish. Ask them to confirm it." },
  { kind: "session", title: <>Session <em>expired.</em></>, description: "Sign in again to return to your workspace.", action: "Sign in" },
  { kind: "read-only", title: <>This workspace <em>is read-only.</em></>, description: "A billing problem stops generating, approving and publishing until it is fixed.", action: "Fix billing" },
  { kind: "credits", title: <>Not enough <em>credits.</em></>, description: "Making this picture needs more credits than you have left.", action: "View plans", second: "Go back" },
];

export function States() {
  return (
    <section aria-label="Feedback state samples" className="pill-buttons flex flex-col gap-4">
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {panels.map((panel) => (
          <li key={panel.kind} className="ds-surface grid place-items-center rounded-2xl">
            <StatePanel
              kind={panel.kind}
              headingLevel="h3"
              title={panel.title}
              description={panel.description}
              actions={
                panel.action && (
                  <>
                    <Button>{panel.action}</Button>
                    {panel.second && <Button variant="outline">{panel.second}</Button>}
                  </>
                )
              }
            >
              {panel.kind === "credits" ? <Facts items={[{ label: "Needed", value: "4 credits" }, { label: "Left", value: "1 credit" }]} /> : undefined}
            </StatePanel>
          </li>
        ))}
      </ul>
      <div className="grid gap-3 lg:grid-cols-2">
        <FormMessage tone="success">Brand profile saved.</FormMessage>
        <FormMessage tone="info">Your plan is used as it is until you change it.</FormMessage>
        <FormMessage tone="warning">This date is less than a week away.</FormMessage>
        <FormMessage tone="error" role="alert">We couldn’t save your changes. Try again.</FormMessage>
      </div>
      <p className="text-sm text-muted-foreground">The offline banner appears below only when the browser loses its connection.</p>
      <OfflineNotice />
      <LoadingRegion label="Loading sample content" className="lg:grid-cols-2">
        <CardSkeleton lines={3} />
        <TableSkeleton rows={2} columns={3} />
      </LoadingRegion>
    </section>
  );
}

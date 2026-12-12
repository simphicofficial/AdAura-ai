"use client";

import { Link2Off, RefreshCw, RotateCcw, Save, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { FormMessage } from "@/components/app/page";
import { AutoGrid, SectionCard, StatCard } from "@/components/app/surface";
import { BusinessIcon, ConnectionIcon, LockIcon, PlusIcon, ShieldIcon, TeamIcon, WarningIcon } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { adAccounts, billing } from "@/features/preview/sample";
import { formatDay } from "@/features/shared/format";
import { cn } from "@/lib/utils";

type Account = Omit<(typeof adAccounts)[number], "status"> & { status: "connected" | "expired" | "disconnected" };

type Role = "editor" | "viewer";
type Permission = { id: string; label: string; detail: string; defaults: Record<Role, boolean>; /** Always on for everyone. */ fixed?: boolean };

const permissionGroups: { title: string; items: Permission[] }[] = [
  {
    title: "Workspace",
    items: [
      { id: "view", label: "View campaigns, content and results", detail: "Everyone in the business can see its work.", defaults: { editor: true, viewer: true }, fixed: true },
      { id: "notifications", label: "Receive approval notifications", detail: "Emails and in-app notices for decisions.", defaults: { editor: true, viewer: false } },
    ],
  },
  {
    title: "Campaign work",
    items: [
      { id: "brand", label: "Edit the brand profile", detail: "Voice, audience, colours and budget.", defaults: { editor: true, viewer: false } },
      { id: "drafts", label: "Create briefs and drafts", detail: "Start campaigns and edit their details.", defaults: { editor: true, viewer: false } },
      { id: "generate", label: "Generate content (uses credits)", detail: "Models, fittings, visuals and copy.", defaults: { editor: true, viewer: false } },
    ],
  },
  {
    title: "Approvals and spend",
    items: [
      { id: "approve_plan", label: "Approve plans and content", detail: "Approvals G1 and G2.", defaults: { editor: true, viewer: false } },
      { id: "publish", label: "Approve publishing to Facebook", detail: "Approval G3: starts real ad spend.", defaults: { editor: true, viewer: false } },
      { id: "optimize", label: "Approve replacements and budget changes", detail: "Approvals G4 and G5 on live ads.", defaults: { editor: true, viewer: false } },
    ],
  },
  {
    title: "Administration",
    items: [
      { id: "team", label: "Invite members and change roles", detail: "Business settings › Members.", defaults: { editor: false, viewer: false } },
      { id: "accounts", label: "Connect and disconnect ad accounts", detail: "Meta authorization for this business.", defaults: { editor: false, viewer: false } },
      { id: "billing", label: "Manage the plan and payments", detail: "Checkout, top-ups and the billing portal.", defaults: { editor: false, viewer: false } },
    ],
  },
];

const allPermissions = permissionGroups.flatMap((g) => g.items);
const defaults = Object.fromEntries(allPermissions.map((p) => [p.id, { ...p.defaults }])) as Record<string, Record<Role, boolean>>;

/** Ad accounts, roles and permissions (UI contract 10; FR-008–014, FR-080–085). Preview only: Meta OAuth is not connected. */
export function AccountsScreen({ canManage, limitReached }: { canManage: boolean; limitReached?: boolean }) {
  const [accounts, setAccounts] = useState<Account[]>(adAccounts);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const connected = accounts.filter((a) => a.status === "connected").length;
  const limit = limitReached ? connected : billing.accounts.total;
  const expired = accounts.find((a) => a.status === "expired");

  return (
    <Tabs defaultValue="accounts" className="gap-6">
      <TabsList aria-label="Accounts and team sections">
        <TabsTrigger value="accounts">
          <ConnectionIcon /> Ad accounts
        </TabsTrigger>
        <TabsTrigger value="roles">
          <ShieldIcon /> Roles & permissions
        </TabsTrigger>
      </TabsList>

      <TabsContent value="accounts" className="grid gap-6 [&>*]:min-w-0">
        {expired && (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-stage-approval-ink/20 bg-stage-approval px-5 py-4 text-sm text-stage-approval-ink">
            <WarningIcon className="size-5 shrink-0" />
            <p className="min-w-[14rem] flex-1">
              <strong className="font-bold">{expired.name} needs reconnecting.</strong> Its Meta authorization expired, so it can&apos;t publish or
              change budgets. Live ads keep running.
            </p>
            {canManage && (
              <Button
                size="sm"
                loading={reconnecting}
                loadingText="Reconnecting…"
                onClick={() => {
                  setReconnecting(true);
                  window.setTimeout(() => {
                    setAccounts((list) => list.map((a) => (a.id === expired.id ? { ...a, status: "connected", checked: new Date().toISOString() } : a)));
                    setNotice(`${expired.name} reconnected. Publishing is available again.`);
                    setReconnecting(false);
                  }, 900);
                }}
              >
                <RefreshCw />
                Reconnect with Meta
              </Button>
            )}
          </div>
        )}

        <AutoGrid min="13rem" fit>
          <StatCard icon={ConnectionIcon} tone="live" label="Connected" value={`${connected} of ${limit}`} hint={`Allowed on the ${billing.plan.name} plan`} />
          <StatCard icon={WarningIcon} tone="approval" label="Need attention" value={accounts.filter((a) => a.status === "expired").length} hint="Expired authorizations" />
          <StatCard
            icon={BusinessIcon}
            tone="brief"
            label="Facebook Pages"
            value={new Set(accounts.filter((a) => a.status !== "disconnected").map((a) => a.page)).size}
            hint="One Page per account, Feed only"
          />
        </AutoGrid>

        <div aria-live="polite" className="empty:hidden">
          {notice && <FormMessage tone="success">{notice}</FormMessage>}
        </div>

        <SectionCard
          icon={ConnectionIcon}
          tone="brief"
          title="Meta ad accounts"
          titleId="accounts-title"
          description={`${connected} of ${limit} connected on your ${billing.plan.name} plan. Each account publishes to one Facebook Page, Feed only.`}
          flush
          action={
            canManage &&
            (connected >= limit ? (
              <Button asChild variant="outline">
                <Link href="/billing">
                  <LockIcon />
                  Upgrade to connect more
                </Link>
              </Button>
            ) : (
              <Button onClick={() => setNotice("This opens Meta's sign-in to choose an ad account and Page. Not connected in this preview.")}>
                <PlusIcon />
                Connect an ad account
              </Button>
            ))
          }
          footer={
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <ShieldIcon className="size-4 shrink-0" />
              AdAura asks Meta only for ads management and Page access. Tokens are stored encrypted on the server and never shown in the browser.
            </p>
          }
        >
          <Table className="min-w-[48rem]">
            <caption className="sr-only">Connected Meta ad accounts</caption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Account</TableHead>
                <TableHead>Connection</TableHead>
                <TableHead>Currency · time zone</TableHead>
                <TableHead>Facebook Page</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((a) => (
                <TableRow key={a.id} className={cn(a.status === "disconnected" && "opacity-60")}>
                  <TableCell>
                    <span className="flex items-center gap-3">
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-chart-1/12 text-base font-extrabold text-chart-1" aria-hidden="true">
                        f
                      </span>
                      <span className="grid">
                        <span className="font-bold">{a.name}</span>
                        <span className="font-mono text-xs text-muted-foreground">{a.externalId}</span>
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="grid justify-items-start gap-1">
                      <Badge variant={a.status === "connected" ? "success" : a.status === "expired" ? "danger" : "muted"}>
                        {a.status === "connected" ? "Connected" : a.status === "expired" ? "Expired" : "Disconnected"}
                      </Badge>
                      <span className="text-xs text-muted-foreground">Checked {formatDay(a.checked)}</span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="font-semibold">{a.currency}</span> <span className="text-muted-foreground">· {a.timezone}</span>
                  </TableCell>
                  <TableCell className="font-semibold">{a.page}</TableCell>
                  <TableCell className="text-right">
                    {canManage &&
                      a.status !== "disconnected" &&
                      (confirming === a.id ? (
                        <span className="inline-flex flex-wrap items-center justify-end gap-2">
                          <span className="text-xs whitespace-normal">Live ads keep running; AdAura stops managing them.</span>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => {
                              setAccounts(accounts.map((x) => (x.id === a.id ? { ...x, status: "disconnected" } : x)));
                              setConfirming(null);
                              setNotice(`${a.name} disconnected.`);
                            }}
                          >
                            <Link2Off />
                            Disconnect
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                            <X />
                            Cancel
                          </Button>
                        </span>
                      ) : (
                        <Button size="sm" variant="ghost" onClick={() => setConfirming(a.id)}>
                          <Link2Off />
                          Disconnect…
                        </Button>
                      ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      </TabsContent>

      <TabsContent value="roles" className="grid gap-6 [&>*]:min-w-0">
        <Permissions canManage={canManage} />
      </TabsContent>
    </Tabs>
  );
}

const roleCards = [
  { id: "owner", name: "Owner", text: "Every permission, always. A business needs at least one.", tint: "bg-panel text-panel-foreground border-panel-border" },
  { id: "editor", name: "Editor", text: "Builds campaigns and, by default, approves them.", tint: "bg-stage-brief text-stage-brief-ink" },
  { id: "viewer", name: "Viewer", text: "Sees the work; by default changes nothing.", tint: "bg-card text-foreground" },
] as const;

/** The permission grid: Owner is fixed; Editor and Viewer can be tuned. Preview only: nothing is saved yet. */
function Permissions({ canManage }: { canManage: boolean }) {
  const [grid, setGrid] = useState(defaults);
  const [saved, setSaved] = useState(defaults);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const dirty = JSON.stringify(grid) !== JSON.stringify(saved);
  const count = (role: Role) => allPermissions.filter((p) => grid[p.id][role]).length;

  return (
    <>
      <AutoGrid min="15rem" fit>
        {roleCards.map((role) => (
          <div key={role.id} className={cn("grid content-start gap-1.5 rounded-2xl border border-border p-5 shadow-card", role.tint)}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-lg font-extrabold">{role.name}</p>
              <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-xs font-extrabold text-foreground tabular-nums">
                {role.id === "owner" ? allPermissions.length : count(role.id)}/{allPermissions.length}
              </span>
            </div>
            <p className={cn("text-sm", role.id === "owner" ? "text-panel-muted" : "opacity-80")}>{role.text}</p>
          </div>
        ))}
      </AutoGrid>

      <SectionCard
        icon={TeamIcon}
        tone="approval"
        title="What each role can do"
        titleId="roles-title"
        description="Tick a box to give that role the permission. Approvals are always recorded with the member's name and role."
        flush
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/organization?tab=members">
              <TeamIcon />
              Manage members
            </Link>
          </Button>
        }
        footer={
          canManage ? (
            <>
              <span className="text-sm text-muted-foreground" aria-live="polite">
                {message ?? (dirty ? "You have unsaved changes." : "Preview: changes are not saved to the API yet.")}
              </span>
              <span className="ml-auto flex flex-wrap gap-2">
                <Button variant="ghost" size="sm" disabled={JSON.stringify(grid) === JSON.stringify(defaults)} onClick={() => setGrid(defaults)}>
                  <RotateCcw />
                  Restore defaults
                </Button>
                <Button
                  size="sm"
                  disabled={!dirty}
                  loading={saving}
                  loadingText="Saving…"
                  onClick={() => {
                    setSaving(true);
                    window.setTimeout(() => {
                      setSaved(grid);
                      setSaving(false);
                      setMessage("Permissions saved for this preview.");
                    }, 700);
                  }}
                >
                  <Save />
                  Save permissions
                </Button>
              </span>
            </>
          ) : (
            <span className="text-sm text-muted-foreground">Only an Owner can change permissions.</span>
          )
        }
      >
        <Table className="min-w-[40rem]">
          <caption className="sr-only">Permissions by role</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-full">Permission</TableHead>
              <TableHead className="text-center">Owner</TableHead>
              <TableHead className="text-center">Editor</TableHead>
              <TableHead className="text-center">Viewer</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {permissionGroups.map((group) => (
              <PermissionGroup key={group.title} title={group.title}>
                {group.items.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="whitespace-normal">
                      <span className="grid">
                        <span className="font-bold">{p.label}</span>
                        <span className="text-xs text-muted-foreground">{p.detail}</span>
                      </span>
                    </TableCell>
                    <TableCell className="text-center">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            tabIndex={0}
                            className="inline-grid size-5 place-items-center rounded-md bg-foreground text-background"
                            aria-label={`Owner: ${p.label}, always allowed`}
                            role="img"
                          >
                            <LockIcon className="size-3" />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>Owners always have every permission</TooltipContent>
                      </Tooltip>
                    </TableCell>
                    {(["editor", "viewer"] as const).map((role) => (
                      <TableCell key={role} className="text-center">
                        <Checkbox
                          checked={grid[p.id][role]}
                          disabled={!canManage || p.fixed}
                          aria-label={`${role === "editor" ? "Editor" : "Viewer"}: ${p.label}`}
                          onCheckedChange={(checked) => {
                            setMessage(null);
                            setGrid((g) => ({ ...g, [p.id]: { ...g[p.id], [role]: checked === true } }));
                          }}
                          className="mx-auto"
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </PermissionGroup>
            ))}
          </TableBody>
        </Table>
      </SectionCard>
    </>
  );
}

function PermissionGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <TableRow className="bg-muted/50 hover:bg-muted/50">
        <TableCell colSpan={4} className="py-2 text-[0.72rem] font-bold tracking-[0.06em] text-muted-foreground uppercase">
          {title}
        </TableCell>
      </TableRow>
      {children}
    </>
  );
}

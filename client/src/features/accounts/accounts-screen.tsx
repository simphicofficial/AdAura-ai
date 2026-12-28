"use client";

import { CircleAlert, Plus, RotateCcw, Save } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { FormMessage } from "@/components/app/page";
import { AutoGrid, SectionCard } from "@/components/app/surface";
import { LockIcon, TeamIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { adAccounts, billing } from "@/features/preview/sample";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SettingsLinks } from "../organization/settings-links";
import "./accounts.css";
import { cn } from "@/lib/utils";

// The presentation follows the reference. The existing local demo is still the only source.
type Account = Omit<(typeof adAccounts)[number], "status"> & {
  status: "connected" | "expired" | "disconnected";
  instagram: string;
};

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
export function AccountsScreen({ canManage, limitReached, preview }: {
  canManage: boolean;
  limitReached?: boolean;
  preview: ReactNode;
}) {
  const [accounts, setAccounts] = useState<Account[]>(() => adAccounts.map((item, i) => ({
    ...item,
    name: i === 0 ? "Noor Threads, Main" : "Noor Bridal",
    page: i === 0 ? "Noor Threads" : "Noor Bridal",
    instagram: i === 0 ? "@noorthreads" : "@noorbridal",
  })));
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState("");
  const [panel, setPanel] = useState<"manage" | "page" | "instagram" | "disconnect" | "connect" | "roles" | null>(null);
  const [busy, setBusy] = useState(false);
  const used = accounts.filter(a => a.status !== "disconnected").length;
  const limit = limitReached ? billing.accounts.used : billing.accounts.total;
  const expired = accounts.find(a => a.status === "expired");
  const current = accounts.find(a => a.id === selected);
  const primary = accounts.find(a => a.status === "connected");

  function open(account: Account, view: "manage" | "page" | "instagram") {
    setSelected(account.id);
    setPanel(view);
  }

  function update(account: Account, changes: Partial<Account>, message: string) {
    if (!canManage) return;
    setAccounts(list => list.map(item => item.id === account.id ? { ...item, ...changes } : item));
    setNotice(message);
    setPanel(null);
  }

  function reconnect(account: Account) {
    if (!canManage || busy) return;
    setBusy(true);
    setPanel(null);
    window.setTimeout(() => {
      update(account, { status: "connected" }, account.name + " reconnected in this preview.");
      setBusy(false);
    }, 900);
  }

  return (
    <div className="workspace-settings biz-settings ac ac-b">
      <header>
        <div><small>Workspace settings</small><h1>Ad <em>accounts.</em></h1></div>
        <div className="ac-controls">
          <div className="ac-usage">
            <div className="ac-slots" aria-hidden>{Array.from({ length: limit }, (_, i) =>
              <div key={i} className={i < used ? "ac-filled" : ""} />)}</div>
            <p>{used} of {limit} slots used</p>
          </div>
          {canManage && <button className="cm-primary gap-2" onClick={() => setPanel("connect")}>
            <Plus size={16} />Connect account
          </button>}
        </div>
      </header>
      <SettingsLinks active="/accounts" />
      <div className="ac-content">
        {!canManage && <p>Only the workspace owner can manage connections.</p>}
        {expired && <div role="alert" className="ac-alert">
          <span className="ac-icon ac-warning"><CircleAlert size={19} /></span>
          <div className="ac-copy">
            <strong>{expired.name} needs reconnecting</strong>
            <p>Meta access expired. Reconnect to publish new ads from this account.</p>
          </div>
          {canManage && <button className="bs-btn" disabled={busy} onClick={() => reconnect(expired)}>
            {busy ? "Reconnecting..." : "Reconnect"}
          </button>}
        </div>}
        {notice && <div role="status"><FormMessage tone="success">{notice}</FormMessage></div>}
        {accounts.map(account => (
          <section className="ac-stack ac-group" aria-label={account.name} key={account.id}>
            <div className="ac-row">
              <div className="ac-copy">
                <div className="ac-name"><h2>{account.name}</h2>
                  {primary === account && <span className="ac-default">Default</span>}
                </div>
                <p>{account.externalId} · {account.currency} · 0 active campaigns</p>
              </div>
              <button className="bs-btn" onClick={() => open(account, "manage")}>
                {canManage ? "Manage account" : "View account"}
              </button>
            </div>
            <div className="ac-pair">
              {(["page", "instagram"] as const).map(field => {
                const fb = field === "page";
                const connected = account.status === "connected";
                const status = connected ? "Connected" : account.status === "expired" ? "Expired" : "Disconnected";
                return <article key={field} className="ac-card ac-platform">
                  <div className="ac-row">
                    <div className="ac-inline">
                      <span aria-hidden className={fb ? "ac-icon ac-Facebook" : "ac-icon"}>
                        {fb ? <b className="text-2xl">f</b> :
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                            <rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17" cy="7" r=".65" />
                          </svg>}
                      </span>
                      <h2>{fb ? "Facebook" : "Instagram"}</h2>
                    </div>
                    <span className={"ac-status ac-" + status}>{status}</span>
                  </div>
                  <div className="ac-copy">
                    <small>{fb ? "Facebook Page" : "Instagram profile"}</small>
                    <strong>{account[field]}</strong>
                  </div>
                  <div className="ac-row">
                    <p>{connected ? "Not synced yet" : "Publishing unavailable"}</p>
                    {canManage ? <button className="cm-link" disabled={busy}
                      onClick={() => connected ? open(account, field) : reconnect(account)}>
                      {connected ? fb ? "Edit page" : "Edit profile" : "Reconnect"}
                    </button> : <p>View only</p>}
                  </div>
                </article>;
              })}
            </div>
          </section>
        ))}
      </div>
      <p>Demo workspace · Connections and permissions are simulated in this browser. No Meta login or live data is used.</p>
      <Dialog open={!!panel} onOpenChange={value => { if (!value) setPanel(null); }}>
        <DialogContent className={panel === "roles" ? "max-h-[85vh] overflow-y-auto sm:max-w-4xl" : "rounded-[20px]"}>
          <DialogTitle>{panel === "roles" ? "Roles & permissions" :
            panel === "connect" ? used >= limit ? "Account limit reached" : "Connect account" :
            panel === "disconnect" ? "Disconnect account?" :
            panel === "page" ? "Edit Facebook Page" : panel === "instagram" ? "Edit Instagram profile" : current?.name}
          </DialogTitle>
          <DialogDescription>Preview only. Changes reset when you reload. No Meta login or live data is used.</DialogDescription>
          {panel === "connect" && (used >= limit ?
            <Button asChild><Link href="/billing">Upgrade to connect more</Link></Button> :
            <p className="text-sm">Meta sign-in is unavailable in this preview. Use the sample accounts to review the layout.</p>)}
          {panel === "roles" && <Permissions canManage={canManage} />}
          {current && panel === "manage" && <>
            <p className="text-sm">{current.externalId} · {current.currency} · {current.timezone}</p>
            <div className="flex flex-wrap gap-2">
              {canManage && (current.status === "connected" ?
                <Button variant="outline" onClick={() => setPanel("disconnect")}>Disconnect</Button> :
                <Button disabled={busy} onClick={() => reconnect(current)}>Reconnect</Button>)}
              <Button variant="outline" onClick={() => setPanel("roles")}>Roles &amp; permissions</Button>
            </div>
            {preview}
          </>}
          {current && panel === "disconnect" && <Button variant="destructive"
            onClick={() => update(current, { status:"disconnected" }, current.name + " disconnected in this preview.")}>
            Disconnect {current.name}
          </Button>}
          {current && (panel === "page" || panel === "instagram") && (
            <form className="grid gap-5" onSubmit={event => {
              event.preventDefault();
              const value = String(new FormData(event.currentTarget).get("label")).trim();
              if (value) update(current, { [panel]: value }, "Preview updated.");
            }}>
              <label className="bs-field">{panel === "page" ? "Facebook Page" : "Instagram profile"}
                <input name="label" required pattern=".*\S.*" maxLength={80} defaultValue={current[panel]} />
              </label>
              <Button type="submit">Save changes</Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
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
